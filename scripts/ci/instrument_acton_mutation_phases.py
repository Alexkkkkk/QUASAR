#!/usr/bin/env python3
"""Add temporary phase timing to the pinned QUASAR Acton mutation runner.

This edits only the checked-out Acton source in the diagnostic Actions runner.
It does not modify the Acton fork or the QUASAR contract/toolchain sources.
"""
from __future__ import annotations

import sys
from pathlib import Path


def replace_exact(source: str, old: str, new: str, expected: int, label: str) -> str:
    count = source.count(old)
    if count != expected:
        raise SystemExit(f"{label}: expected {expected} anchor(s), found {count}")
    return source.replace(old, new)


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: instrument_acton_mutation_phases.py <acton-repo>", file=sys.stderr)
        return 2

    path = Path(sys.argv[1]) / "src/commands/test/mutation/mod.rs"
    source = path.read_text(encoding="utf-8")
    if "operation=mutation_phase" in source:
        raise SystemExit("phase instrumentation is already present")

    source = replace_exact(
        source,
        "        fs::write(&dest_path, &mutated_content)?;\n",
        "        fs::write(&dest_path, &mutated_content)?;\n"
        "        let compile_phase_started_at = Instant::now();\n",
        1,
        "compile phase start",
    )

    compile_timeout = (
        "                InterruptibleOutput::TimedOut => {\n"
        "                    let record = mutation_record(mutation, source, MutationStatus::TimedOut);\n"
        "                    return Ok(MutationExecution::Completed { record });\n"
        "                }"
    )
    compile_timeout_timed = (
        "                InterruptibleOutput::TimedOut => {\n"
        "                    log::info!(\n"
        "                        \"operation=mutation_phase target={} mutant={} phase=compile_and_dependencies duration_ms={} outcome=timed_out\",\n"
        "                        context.mutate_contract, mutation.id, compile_phase_started_at.elapsed().as_millis()\n"
        "                    );\n"
        "                    let record = mutation_record(mutation, source, MutationStatus::TimedOut);\n"
        "                    return Ok(MutationExecution::Completed { record });\n"
        "                }"
    )
    source = replace_exact(source, compile_timeout, compile_timeout_timed, 2, "compile timeout")

    compile_error = (
        "        if code_b64.is_empty() {\n"
        "            let record = mutation_record(mutation, source, MutationStatus::CompileError);\n"
        "            return Ok(MutationExecution::Completed { record });\n"
        "        }"
    )
    compile_error_timed = (
        "        if code_b64.is_empty() {\n"
        "            log::info!(\n"
        "                \"operation=mutation_phase target={} mutant={} phase=compile_and_dependencies duration_ms={} outcome=compile_error\",\n"
        "                context.mutate_contract, mutation.id, compile_phase_started_at.elapsed().as_millis()\n"
        "            );\n"
        "            let record = mutation_record(mutation, source, MutationStatus::CompileError);\n"
        "            return Ok(MutationExecution::Completed { record });\n"
        "        }"
    )
    source = replace_exact(source, compile_error, compile_error_timed, 2, "compile error")

    source = replace_exact(
        source,
        "        // Keep potentially large dependent-contract BOCs out of argv. The named\n",
        "        log::info!(\n"
        "            \"operation=mutation_phase target={} mutant={} phase=compile_and_dependencies duration_ms={} outcome=completed\",\n"
        "            context.mutate_contract, mutation.id, compile_phase_started_at.elapsed().as_millis()\n"
        "        );\n"
        "\n"
        "        // Keep potentially large dependent-contract BOCs out of argv. The named\n",
        1,
        "compile phase completion",
    )

    child_match = (
        "        let output = match run_command_output_interruptible(\n"
        "            &mut cmd,\n"
        "            started_at,\n"
        "            context.config.mutation_timeout,\n"
        "        )? {\n"
        "            InterruptibleOutput::Completed(output) => output,\n"
        "            InterruptibleOutput::Interrupted => return Ok(MutationExecution::Interrupted),\n"
        "            InterruptibleOutput::TimedOut => {\n"
        "                let record = mutation_record(mutation, source, MutationStatus::TimedOut);\n"
        "                return Ok(MutationExecution::Completed { record });\n"
        "            }\n"
        "        };"
    )
    child_match_timed = (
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
        "                    \"operation=mutation_phase target={} mutant={} phase=child_tests duration_ms={} outcome=timed_out\",\n"
        "                    context.mutate_contract, mutation.id, test_phase_started_at.elapsed().as_millis()\n"
        "                );\n"
        "                let record = mutation_record(mutation, source, MutationStatus::TimedOut);\n"
        "                return Ok(MutationExecution::Completed { record });\n"
        "            }\n"
        "        };\n"
        "        log::info!(\n"
        "            \"operation=mutation_phase target={} mutant={} phase=child_tests duration_ms={} outcome=completed\",\n"
        "            context.mutate_contract, mutation.id, test_phase_started_at.elapsed().as_millis()\n"
        "        );"
    )
    source = replace_exact(source, child_match, child_match_timed, 1, "child test phase")

    path.write_text(source, encoding="utf-8")
    print(f"Instrumented {path}: compile/dependency and child-test phase timings enabled.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
