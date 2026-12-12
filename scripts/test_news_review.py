from datetime import timedelta
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from news_review import canonical_url, collect, enrich, timestamp


REPO = Path(__file__).resolve().parents[1]
FIXTURES = REPO / "tests/fixtures/news"


class NewsReviewTest(unittest.TestCase):
    def test_collection_rejects_bad_feed_and_keeps_distinct_coverage(self):
        base = json.loads((FIXTURES / "seed.json").read_text())
        now = timestamp("2026-12-11T10:00:00Z")
        with patch("socket.socket", side_effect=AssertionError("network access")):
            items, counts = collect(FIXTURES, base, now, True)
            repeated, again = collect(FIXTURES, {"items": items}, now, True)
        self.assertEqual(counts["feed_error:unsafe_xml"], 1)
        self.assertEqual(counts["duplicate"], 1)
        self.assertEqual(counts["rejected_timestamp"], 1)
        self.assertEqual(counts["rejected_future"], 1)
        self.assertEqual(counts["rejected_url_or_title"], 1)
        self.assertEqual(counts["shadow_similarity_candidates"], 1)
        self.assertEqual(len(items), 3)
        self.assertEqual(items[0]["id"], "legacy")
        self.assertEqual(repeated, items)
        self.assertEqual(again["unique"], 0)

    def test_url_identity(self):
        signed = "https://EXAMPLE.test/a?X-Amz-Signature=abc&utm_source=rss"
        self.assertEqual(canonical_url(signed), signed)
        self.assertEqual(canonical_url("https://EXAMPLE.test/a?utm_source=rss&q=a%20b#fragment"),
                         "https://example.test/a?q=a%20b")
        self.assertNotEqual(canonical_url("https://example.test/a/"), canonical_url("https://example.test/a"))
        for link in ("file:///tmp/local", "https://user@example.test", "javascript:alert(1)"):
            with self.subTest(link=link), self.assertRaises(ValueError):
                canonical_url(link)

    def test_split_phases_persist_backoff_and_daily_quota(self):
        now = timestamp("2026-12-11T10:00:00Z")
        with tempfile.TemporaryDirectory() as temporary:
            def run(phase, at=now, limit=1):
                output = subprocess.check_output([
                    sys.executable, str(REPO / "scripts/news_review.py"), phase,
                    "--fixtures", str(FIXTURES), "--state-dir", temporary,
                    "--now", at.isoformat(), "--daily-limit", str(limit), "--politics-only",
                ])
                return json.loads(output)

            self.assertEqual(run("collect")["unique"], 2)
            first = run("enrich")
            self.assertEqual(first["model_calls"], 1)
            self.assertEqual(first["enrichment_errors"], 1)
            self.assertEqual(first["quota_exhausted"], 1)
            self.assertEqual(run("enrich", limit=2).get("retries", 0), 0)
            self.assertEqual(run("enrich", now + timedelta(minutes=5), 2)["quota_exhausted"], 1)
            next_day = run("enrich", now + timedelta(hours=14), 1)
            self.assertEqual(next_day["retries"], 1)
            self.assertEqual(next_day["enriched"], 1)
            self.assertEqual(next_day["requests_today"], 1)
            self.assertEqual(json.loads((Path(temporary) / "review-news.json").read_text())["items"][0]["id"], "legacy")
            self.assertGreaterEqual(run("enrich", now + timedelta(days=3))["pending_expired"], 1)

    def test_expansion_and_bounded_backlog(self):
        base = json.loads((FIXTURES / "seed.json").read_text())
        now = timestamp("2026-12-11T10:00:00Z")
        items, counts = collect(FIXTURES, base, now, False)
        self.assertEqual(counts["feed_missing"], 3)
        self.assertTrue(any(item["source"] == "9to5Mac" for item in items))
        state = {}
        calls = []
        enrich(items, state, now, 1, 1, False,
               lambda item, attempt: calls.append(item["id"]) or {}, lambda: None)
        self.assertEqual(calls, ["legacy"])
        self.assertEqual(len(state["queue"]), 1)
        self.assertEqual(state["queue"]["legacy"]["reason"], "invalid_response")

    def test_cli_refuses_repository_destination(self):
        result = subprocess.run([
            sys.executable, str(REPO / "scripts/news_review.py"), "collect",
            "--fixtures", str(FIXTURES), "--state-dir", str(REPO / "data"),
            "--now", "2026-12-11T10:00:00Z",
        ], capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"outside the repository", result.stderr)


if __name__ == "__main__":
    unittest.main()
