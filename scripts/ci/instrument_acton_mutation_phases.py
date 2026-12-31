#!/usr/bin/env python3
"""Add temporary phase timing to the pinned QUASAR Acton mutation runner."""
from __future__ import annotations

import re
import sys
from pathlib import Path


def sub_exact(pattern: str, replacement: str, source: str, expected: int, label: str) -> str:
    updated, count = re.subn(pattern, replacement, source, flags=re.MULTILINE)
    if count != expected:
        raise SystemExit(f"{label}: expected {expected} anchor(s), found {count}")
    return updated


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: instrument_acton_mutation_phases.py <acton-repo>", file=sys.stderr)
        return 2

    path = Path(sys.argv[1]) / "src/commands/test/mutation/mod.rs"
    source = path.read_text(encoding="utf-8")
    if "operation=mutation_phase" in source:
        raise SystemExit("phase instrumentation is already present")

    start = source.index("fn run_single_mutation(")
    end = source.index("\nfn mutation_worker_loop(", start)
    section = source[start:end]
    child_start = section.index("        let output = match run_command_output_interruptible(")
    compile_section = section[:child_start]
    child_section = section[child_start:]

    compile_section = sub_exact(
        r"^        fs::write\(&dest_path, &mutated_content\)\?;$",
        "        fs::write(&dest_path, &mutated_content)?;\n"
        "        let compile_phase_started_at = Instant::now();",
        section,
        1,
        "compile phase start",
    )

    section = sub_exact(
        r"^([ \t]*)InterruptibleOutput::TimedOut => \{\n"
        r"\1    let record = mutation_record\(mutation, source, MutationStatus::TimedOut\);\n"
        r"\1    return Ok\(MutationExecution::Completed \{ record \}\);\n"
        r"\1\}",
        r"\1InterruptibleOutput::TimedOut => {\n"
        r"\1    log::info!(\n"
        r'\1        "operation=mutation_phase target={} mutant={} phase=compile_and_dependencies duration_ms={} outcome=timed_out",\n'
        r"\1        context.mutate_contract, mutation.id, compile_phase_started_at.elapsed().as_millis()\n"
        r"\1    );\n"
        r"\1    let record = mutation_record(mutation, source, MutationStatus::TimedOut);\n"
        r"\1    return Ok(MutationExecution::Completed { record });\n"
        r"\1}",
        compile_section,
        2,
        "compile timeout",
    )

    section = sub_exact(
        r"^([ \t]*)if code_b64\.is_empty\(\) \{\n"
        r"\1    let record = mutation_record\(mutation, source, MutationStatus::CompileError\);\n"
        r"\1    return Ok\(MutationExecution::Completed \{ record \}\);\n"
        r"\1\}",
        r"\1if code_b64.is_empty() {\n"
        r"\1    log::info!(\n"
        r'\1        "operation=mutation_phase target={} mutant={} phase=compile_and_dependencies duration_ms={} outcome=compile_error",\n'
        r"\1        context.mutate_contract, mutation.id, compile_phase_started_at.elapsed().as_millis()\n"
        r"\1    );\n"
        r"\1    let record = mutation_record(mutation, source, MutationStatus::CompileError);\n"
        r"\1    return Ok(MutationExecution::Completed { record });\n"
        r"\1}",
        compile_section,
        2,
        "compile error",
    )
    section = compile_section + child_section

    section = sub_exact(
    )

    section = sub_exact(
        r"^        // Keep potentially large dependent-contract BOCs out of argv\.",
        "        log::info!(\n"
        '            "operation=mutation_phase target={} mutant={} phase=compile_and_dependencies duration_ms={} outcome=completed",\n'
        "            context.mutate_contract, mutation.id, compile_phase_started_at.elapsed().as_millis()\n"
        "        );\n\n"
        "        // Keep potentially large dependent-contract BOCs out of argv.",
        section,
        1,
        "compile phase completion",
    )

    child_pattern = (
        r"^        let output = match run_command_output_interruptible\(\n"
        r"            &mut cmd,\n"
        r"            started_at,\n"
        r"            context\.config\.mutation_timeout,\n"
        r"        \)\? \{\n"
        r"            InterruptibleOutput::Completed\(output\) => output,\n"
        r"            InterruptibleOutput::Interrupted => return Ok\(MutationExecution::Interrupted\),\n"
        r"            InterruptibleOutput::TimedOut => \{\n"
        r"                let record = mutation_record\(mutation, source, MutationStatus::TimedOut\);\n"
        r"                return Ok\(MutationExecution::Completed \{ record \}\);\n"
        r"            \}\n"
        r"        \};"
    )
    child_replacement = (
        "        let test_phase_started_at = Instant::now();\n"
        "        let output = match run_command_output_interruptible(\n"
        "            &mut cmd,\n"
        "            started_at,\n"
        "            context.config.mutation_timeout,\n"
        "        )? {\n"
        "            InterruptibleOutput::Completed(output) => output,\n"
        "            InterruptibleOutput::Interrupted => return Ok(MutationExecution::Interrupted),\n"
        "            InterruptibleOutput::TimedOut => {\n"
        "                log::info!(\n"
        '                    "operation=mutation_phase target={} mutant={} phase=child_tests duration_ms={} outcome=timed_out",\n'
        "                    context.mutate_contract, mutation.id, test_phase_started_at.elapsed().as_millis()\n"
        "                );\n"
        "                let record = mutation_record(mutation, source, MutationStatus::TimedOut);\n"
        "                return Ok(MutationExecution::Completed { record });\n"
        "            }\n"
        "        };\n"
        "        log::info!(\n"
        '            "operation=mutation_phase target={} mutant={} phase=child_tests duration_ms={} outcome=completed",\n'
        "            context.mutate_contract, mutation.id, test_phase_started_at.elapsed().as_millis()\n"
        "        );"
    )
    section = sub_exact(child_pattern, child_replacement, section, 1, "child test phase")

    path.write_text(source[:start] + section + source[end:], encoding="utf-8")
    print(f"Instrumented {path}: compile/dependency and child-test phase timings enabled.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
