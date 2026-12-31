from __future__ import annotations

import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "ci" / "instrument_acton_mutation_phases.py"

MUTATION_RUNNER_FIXTURE = """
fn run_single_mutation() {
    let result = (|| -> anyhow::Result<()> {
        fs::write(&dest_path, &mutated_content)?;

        let code_b64 = match compile_workspace_contract(contract)? {
            InterruptibleOutput::Completed(code) => code,
            InterruptibleOutput::Interrupted => return Ok(MutationExecution::Interrupted),
            InterruptibleOutput::TimedOut => {
                let record = mutation_record(mutation, source, MutationStatus::TimedOut);
                return Ok(MutationExecution::Completed { record });
            }
        };
        if code_b64.is_empty() {
            let record = mutation_record(mutation, source, MutationStatus::CompileError);
            return Ok(MutationExecution::Completed { record });
        }

        for dependent_contract in context.dependent_override_order {
            let code_b64 = match compile_workspace_contract(contract_config)? {
                InterruptibleOutput::Completed(code) => code,
                InterruptibleOutput::Interrupted => return Ok(MutationExecution::Interrupted),
                InterruptibleOutput::TimedOut => {
                    let record = mutation_record(mutation, source, MutationStatus::TimedOut);
                    return Ok(MutationExecution::Completed { record });
                }
            };
            if code_b64.is_empty() {
                let record = mutation_record(mutation, source, MutationStatus::CompileError);
                return Ok(MutationExecution::Completed { record });
            }
        }

        // Keep potentially large dependent-contract BOCs out of argv.
        let output = match run_command_output_interruptible(
            &mut cmd,
            started_at,
            context.config.mutation_timeout,
        )? {
            InterruptibleOutput::Completed(output) => output,
            InterruptibleOutput::Interrupted => return Ok(MutationExecution::Interrupted),
            InterruptibleOutput::TimedOut => {
                let record = mutation_record(mutation, source, MutationStatus::TimedOut);
                return Ok(MutationExecution::Completed { record });
            }
        };
        let survived = output.status.success();
        Ok(())
    })();
}

fn mutation_worker_loop() {}
"""


def test_instrumenter_adds_separate_compile_and_test_timings(tmp_path: Path) -> None:
    acton = tmp_path / "acton"
    source_path = acton / "src/commands/test/mutation/mod.rs"
    source_path.parent.mkdir(parents=True)
    source_path.write_text(
        "fn run_single_mutation() {}\\nfn mutation_worker_loop() {}\\n", encoding="utf-8"
    )

    result = subprocess.run(
        [sys.executable, str(SCRIPT), str(acton)],
        check=False,
        capture_output=True,
        text=True,
    )

    assert result.returncode == 0, result.stderr
    instrumented = source_path.read_text(encoding="utf-8")
    assert instrumented.count("phase=compile_and_dependencies") == 5
    assert instrumented.count("phase=child_tests") == 2
    assert "let compile_phase_started_at = Instant::now();" in instrumented
    assert "let test_phase_started_at = Instant::now();" in instrumented
    assert "outcome=timed_out" in instrumented
    assert "outcome=completed" in instrumented


def test_instrumenter_fails_closed_when_acton_source_layout_changes(tmp_path: Path) -> None:
    acton = tmp_path / "acton"
    source_path = acton / "src/commands/test/mutation/mod.rs"
    source_path.parent.mkdir(parents=True)
    source_path.write_text("fn run_single_mutation() {}\nfn mutation_worker_loop() {}\n", encoding="utf-8")

    result = subprocess.run(
        [sys.executable, str(SCRIPT), str(acton)],
        check=False,
        capture_output=True,
        text=True,
    )

    assert result.returncode != 0
    assert "not found" in result.stderr or "substring not found" in result.stderr
