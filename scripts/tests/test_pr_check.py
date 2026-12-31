import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECK = Path(__file__).resolve().parents[1] / "pr-check"
TITLE = "fix(exercises): keep Save visible"
BODY = "Save was invisible.\n\n## Verification\n11 tests passed."


class PrCheck(unittest.TestCase):
    def check(self, title=TITLE, body=BODY, event_user=None):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "input"
            if event_user:
                pr = dict(title=title, body=body, user=dict(login=event_user))
                path.write_text(json.dumps(dict(pull_request=pr)), encoding="utf-8")
                args = ["--event", str(path)]
            else:
                path.write_text(body, encoding="utf-8")
                args = ["--title", title, "--body-file", str(path), "--number", "606"]
            return subprocess.run([sys.executable, str(CHECK), *args],
                                  text=True, capture_output=True)

    def test_squash_subject_and_advisories(self):
        result = self.check(body="Add styles\n- a\n- b\n" + BODY)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, TITLE + " (#606)\n")
        self.assertEqual(result.stderr.count("warning:"), 4)

    def test_title(self):
        for title in ("Keep the muscle picker Save label readable at larger font sizes",
                      "fix: ", "fix(): empty scope", "bad: type", "fix: trailing.", "fix: a\nb"):
            with self.subTest(title=title):
                result = self.check(title)
                self.assertEqual(result.returncode, 1)
                self.assertEqual(result.stdout, "")

    def test_missing_checks(self):
        for body in ("", "## Summary\nText", "<!-- Tests: passed -->", "Text\n## Tests\n## Risks\nNone",
                     "Text\n## Test plan", "Text\n## Verification\nTBD", "Text\n```\nTests: passed\n```"):
            self.assertEqual(self.check(body=body).returncode, 1, body)

    def test_equivalent_checks(self):
        for checks in ("Tests: pending CI", "## Validation\nNot run locally", "**Testing:** checked manually",
                       "## Test plan\n- [ ] Run on device", "Verified the guide path."):
            self.assertEqual(self.check("feat!: change API", "Reason\n" + checks).returncode, 0, checks)

    def test_link_syntax(self):
        for link in ("", "#", "https://", "https//bad", "https://host/a b", "https://example.com/runs/1", "TODO", "https://github.com/a/b/actions/runs/RUN_ID"):
            self.assertEqual(self.check(body=BODY + f" [run]({link})").returncode, 1, link)
        self.assertEqual(self.check(body=BODY + " [doc](docs/x.md) [run](https://github.com/a/b/actions/runs/42)").returncode, 0)

    def test_event(self):
        self.assertEqual(self.check(event_user="user").returncode, 0)
        self.assertEqual(self.check(body=None, event_user="user").returncode, 1)
        self.assertEqual(self.check(body=None, event_user="dependabot[bot]").returncode, 0)
        self.assertEqual(self.check("Bad", event_user="dependabot[bot]").returncode, 1)


if __name__ == "__main__":
    unittest.main()
