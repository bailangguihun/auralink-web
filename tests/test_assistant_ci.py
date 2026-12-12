import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import check_assistant as check


class AssistantChecks(unittest.TestCase):
    def test_release_always_runs_everything_and_unknown_changes_get_coverage(self):
        self.assertEqual(check.plan("release", ["docs/notes.md"]), "full")
        self.assertEqual(check.plan("main", ["README.md", "docs/notes.md"]), "skip")
        for paths in (None, [], ["lib/api.ts"],
                      ["scripts/check_assistant.py"], ["public/assistant.md"], ["app/layout.tsx"],
                      ["docs/notes.md", "lib/assistant-api.ts"]):
            self.assertEqual(check.plan("main", paths), "recovery")

    def test_dialog_changes_exercise_both_actual_routes(self):
        for name in ("components/use-modal-dialog.ts", "components/assistant/assistant-panels.tsx",
                     "components/assistant/assistant-screen.tsx", "components/community/community-media.tsx",
                     "components/community/community-learning-dialog.tsx", "public/community-v2/drafts.mjs",
                     "tests/fixtures/community-dialog.mjs", "tests/fixtures/assistant-dialog.mjs",
                     "tests/assistant-ui.browser.mjs"):
            with self.subTest(name=name):
                self.assertEqual(check.plan("main", ["README.md", name]), "full")

    def test_deleted_runtime_path_counts_even_after_rename_to_docs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def git(*args):
                return subprocess.check_output(["git", "-C", tmp, *args], text=True).strip()
            git("init", "-q")
            path = root / "runtime.ts"
            path.write_text("important")
            git("add", ".")
            commit = ("-c", "user.name=fixture", "-c", "user.email=test@example.invalid", "commit", "-qm")
            git(*commit, "base")
            base = git("rev-parse", "HEAD")
            path.rename(root / "README.md")
            git("add", "-A")
            git(*commit, "rename")
            self.assertEqual(check.plan("main", check.changed_paths(root, base)), "recovery")
            self.assertIsNone(check.changed_paths(root, "0" * 40))

    def test_report_must_match_build_selection_and_execution(self):
        names = [f"case-{i}" for i in range(55)]
        required = names[:17]
        cases = [{"name": name, "status": "PASS", "unknown": []} for name in names]
        full = {"status": "PASS", "complete": True, "buildId": "new", "blocked": [], "pageErrors": [],
                "errors": [], "missingCases": [], "requestedCases": None, "registeredCases": names,
                "cases": cases}
        recovery = {**full, "requestedCases": required, "cases": cases[:17]}
        check.validate_report(full, "new", required, "full")
        check.validate_report(recovery, "new", required, "recovery")
        for patch in [
            {"buildId": "old"}, {"complete": False}, {"cases": []},
            {"blocked": ["external"]}, {"pageErrors": ["boom"]}, {"errors": ["bad"]},
            {"cases": [{**cases[0], "status": "FAIL"}, *cases[1:]]},
            {"cases": [{**cases[0], "unknown": ["api"]}, *cases[1:]]},
            {"cases": [cases[1], *cases[1:]]}, {"registeredCases": names + [names[0]]},
            {"cases": cases[:17]}, {"requestedCases": names},
        ]:
            with self.subTest(field=list(patch)), self.assertRaises(ValueError):
                check.validate_report({**full, **patch}, "new", required, "full")
        for requested in ([], [*required, "missing"], [*required, required[0]]):
            with self.assertRaises(ValueError):
                check.validate_report(full, "new", requested, "full")
        with self.assertRaises(ValueError):
            check.validate_report({**recovery, "cases": cases}, "new", required, "recovery")

    def test_jointly_shrinking_registration_and_results_cannot_silently_pass(self):
        names = [f"case-{i}" for i in range(55)]
        for suite, registered, required in (("full", names[:17], names[:17]), ("recovery", names, names[:16])):
            items = [{"name": name, "status": "PASS", "unknown": []} for name in required]
            report = {"status": "PASS", "complete": True, "buildId": "new", "blocked": [], "pageErrors": [],
                      "errors": [], "missingCases": [], "registeredCases": registered,
                      "requestedCases": None if suite == "full" else required, "cases": items}
            with self.subTest(suite=suite), self.assertRaises(ValueError):
                check.validate_report(report, "new", required, suite)

    def test_failed_preview_cannot_fall_through_to_another_server(self):
        with tempfile.TemporaryDirectory() as tmp, socket.socket() as occupied:
            (Path(tmp) / "public").mkdir()
            occupied.bind(("127.0.0.1", 0))
            occupied.listen(1)
            env = {"PORT": str(occupied.getsockname()[1])}
            with self.assertRaises(RuntimeError):
                with check.preview([sys.executable, "-c", "raise SystemExit(7)"], env, Path(tmp)):
                    self.fail("browser must not start on an unrelated listener")

    def test_exiting_during_a_test_stops_the_owned_preview(self):
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(ValueError, "stop"):
            (Path(tmp) / "public").mkdir()
            port = str(check.ports()[0])
            with check.preview([sys.executable, "-m", "http.server", port, "--bind", "127.0.0.1", "--directory", "public"],
                               {"PORT": port}, Path(tmp)) as process:
                raise ValueError("stop")
        self.assertIsNotNone(process.poll())
