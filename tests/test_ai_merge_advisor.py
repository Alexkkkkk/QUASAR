"""Unit tests for the AI merge layer that fronts the auto-merge sweep."""

from __future__ import annotations

import unittest

from scripts.ai import merge_advisor as advisor

APPROVE = {"decision": "SWEEP", "risk": "low", "confidence": 0.93, "reasons": ["mechanical bump"]}


def dependabot_payload(**overrides):
    payload = {
        "number": 601,
        "title": "chore(deps-dapp): bump vite from 8.4.2 to 8.4.5 in /integrations/minter-tasks",
        "author": "app/dependabot",
        "labels": ["dapp", "dependencies", "automerge"],
        "changed_files": [
            "integrations/minter-tasks/package.json",
            "integrations/minter-tasks/package-lock.json",
        ],
        "additions": 12,
        "deletions": 9,
        "patch": "diff --git a/x b/x\n",
        "patch_truncated": False,
        "owner": "Alexkkkkk",
    }
    payload.update(overrides)
    return payload


class DeterministicPrefilterTests(unittest.TestCase):
    def test_protected_path_holds_without_asking_the_model(self):
        calls = []
        result = advisor.decide(
            dependabot_payload(changed_files=[".github/workflows/auto-merge.yml"]),
            ask=lambda *a, **k: calls.append(1) or dict(APPROVE),
        )
        self.assertEqual(result["decision"], "HOLD")
        self.assertEqual(result["engine"], "deterministic")
        self.assertEqual(calls, [], "the model must never be consulted for a protected path")

    def test_major_version_bump_is_held_even_if_the_model_approves(self):
        result = advisor.decide(
            dependabot_payload(title="chore(deps-dapp): bump react from 18.3.1 to 19.0.0"),
            ask=lambda *a, **k: dict(APPROVE),
        )
        self.assertEqual(result["decision"], "HOLD")
        self.assertIn("major", " ".join(result["reasons"]).lower())

    def test_untrusted_author_is_held(self):
        result = advisor.decide(
            dependabot_payload(author="mallory"), ask=lambda *a, **k: dict(APPROVE)
        )
        self.assertEqual(result["decision"], "HOLD")
        self.assertIn("not trusted", " ".join(result["reasons"]))

    def test_classic_dependabot_login_is_also_accepted(self):
        result = advisor.decide(
            dependabot_payload(author="dependabot[bot]"),
            ask=lambda *a, **k: dict(APPROVE),
        )
        self.assertEqual(result["decision"], "SWEEP")

    def test_owner_pr_is_swept_when_the_model_agrees(self):
        result = advisor.decide(
            dependabot_payload(author="Alexkkkkk", title="chore: refresh lockfile"),
            ask=lambda *a, **k: dict(APPROVE),
        )
        self.assertEqual(result["decision"], "SWEEP")
        self.assertEqual(result["engine"], "groq")


class AiVerdictTests(unittest.TestCase):
    def test_model_veto_holds(self):
        result = advisor.decide(
            dependabot_payload(),
            ask=lambda *a, **k: {
                "decision": "HOLD",
                "risk": "high",
                "confidence": 0.88,
                "reasons": ["lockfile also adds an unexpected postinstall script"],
            },
        )
        self.assertEqual(result["decision"], "HOLD")
        self.assertEqual(result["engine"], "groq")

    def test_low_confidence_is_a_hold(self):
        result = advisor.decide(
            dependabot_payload(),
            ask=lambda *a, **k: {
                "decision": "SWEEP",
                "risk": "medium",
                "confidence": 0.51,
                "reasons": ["looks mechanical"],
            },
        )
        self.assertEqual(result["decision"], "HOLD")
        self.assertIn("below threshold", " ".join(result["reasons"]))

    def test_provider_failure_falls_back_to_deterministic(self):
        def boom(*args, **kwargs):
            raise advisor.ProviderUnavailable("Groq returned HTTP 429")

        result = advisor.decide(dependabot_payload(), ask=boom)
        self.assertEqual(result["decision"], "SWEEP")
        self.assertEqual(result["engine"], "deterministic-fallback")
        self.assertIn("429", result["ai_error"])

    def test_malformed_model_reply_falls_back_and_is_recorded(self):
        def bad(*args, **kwargs):
            return advisor.validate_ai_verdict("I think this is probably fine, ship it")

        result = advisor.decide(dependabot_payload(), ask=bad)
        self.assertEqual(result["engine"], "deterministic-fallback")
        self.assertIn("no JSON object", result["ai_error"])

    def test_empty_api_key_is_reported_as_unavailable(self):
        with self.assertRaises(advisor.ProviderUnavailable):
            advisor.request_ai_verdict(
                dependabot_payload(),
                api_key="",
                model=advisor.DEFAULT_MODEL,
                api_url=advisor.DEFAULT_API_URL,
            )


class HumanOverrideTests(unittest.TestCase):
    def test_override_skips_the_model_but_not_the_prefilter(self):
        calls = []
        result = advisor.decide(
            dependabot_payload(),
            ask=lambda *a, **k: calls.append(1) or dict(APPROVE),
            human_override=True,
        )
        self.assertEqual(result["decision"], "SWEEP")
        self.assertEqual(result["engine"], "human-override")
        self.assertEqual(calls, [])

        blocked = advisor.decide(
            dependabot_payload(changed_files=["tolk/contracts/quasar.tolk"]),
            ask=lambda *a, **k: dict(APPROVE),
            human_override=True,
        )
        self.assertEqual(blocked["decision"], "HOLD")


class VerdictSchemaTests(unittest.TestCase):
    def test_missing_keys_are_rejected(self):
        with self.assertRaises(advisor.VerdictError):
            advisor.validate_ai_verdict('{"decision": "SWEEP"}')

    def test_fenced_json_is_accepted(self):
        parsed = advisor.validate_ai_verdict(
            '```json\n{"decision": "HOLD", "risk": "low", "confidence": 0.4, "reasons": ["a"]}\n```'
        )
        self.assertEqual(parsed["decision"], "HOLD")

    def test_reason_list_is_bounded(self):
        parsed = advisor.validate_ai_verdict(
            '{"decision": "HOLD", "risk": "low", "confidence": 0.4, "reasons": '
            '["a", "b", "c", "d", "e", "f", "g"]}'
        )
        self.assertEqual(len(parsed["reasons"]), advisor.MAX_REASONS)

    def test_out_of_range_confidence_is_rejected(self):
        with self.assertRaises(advisor.VerdictError):
            advisor.validate_ai_verdict(
                '{"decision": "SWEEP", "risk": "low", "confidence": 1.7, "reasons": ["a"]}'
            )

    def test_unknown_decision_is_rejected(self):
        with self.assertRaises(advisor.VerdictError):
            advisor.validate_ai_verdict(
                '{"decision": "MERGE NOW", "risk": "low", "confidence": 0.9, "reasons": ["a"]}'
            )


class PayloadTests(unittest.TestCase):
    def test_patch_is_bounded(self):
        payload = advisor.payload_from_pr_view(
            {
                "number": 7,
                "title": "t",
                "author": {"login": "app/dependabot"},
                "files": [{"path": "a", "additions": 2, "deletions": 1}],
            },
            owner="Alexkkkkk",
            diff="x" * (advisor.MAX_PATCH_CHARS + 5_000),
        )
        self.assertEqual(len(payload["patch"]), advisor.MAX_PATCH_CHARS)
        self.assertTrue(payload["patch_truncated"])

    def test_additions_are_summed_from_files_when_absent(self):
        payload = advisor.payload_from_pr_view(
            {
                "number": 7,
                "title": "t",
                "author": {"login": "app/dependabot"},
                "files": [
                    {"path": "a", "additions": 2, "deletions": 1},
                    {"path": "b", "additions": 5, "deletions": 4},
                ],
            },
            owner="Alexkkkkk",
        )
        self.assertEqual(payload["additions"], 7)
        self.assertEqual(payload["deletions"], 5)

    def test_comment_renders_the_decision(self):
        comment = advisor.render_comment(
            {
                "decision": "HOLD",
                "engine": "groq",
                "risk": "high",
                "confidence": 0.8,
                "reasons": ["x"],
            }
        )
        self.assertIn("AI merge layer: HOLD", comment)
        self.assertIn("ai-merge-ok", comment)


if __name__ == "__main__":
    unittest.main()
