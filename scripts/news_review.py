"""Offline collection and enrichment rehearsal. All inputs are local fixtures."""
import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import fcntl
import hashlib
import json
from pathlib import Path
import re
import tempfile
from urllib.parse import parse_qsl, urlsplit, urlunsplit
import xml.etree.ElementTree as ET

from news import FEEDS, clean
from news_classification import POLITICS, classify_record

MAX_XML_BYTES = 2_000_000
TRACKING = re.compile(r"^(?:utm_.*|fbclid|gclid)$", re.I)
SIGNED = re.compile(r"^(?:signature|sig|token|expires|x-amz-.*|x-goog-.*)$", re.I)


def timestamp(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("missing_timestamp")
    try:
        result = datetime.fromisoformat(value.strip())
    except ValueError:
        result = parsedate_to_datetime(value)
    if result.tzinfo is None:
        raise ValueError("missing_timezone")
    return result.astimezone(timezone.utc)


def canonical_url(raw):
    if not isinstance(raw, str) or re.search(r"[\x00-\x20\\]", raw):
        raise ValueError("invalid_url")
    url = urlsplit(raw)
    if url.scheme not in ("https", "http") or not url.hostname or url.username is not None:
        raise ValueError("invalid_url")
    parts = url.query.split("&") if url.query else []
    parsed = [parse_qsl(part, keep_blank_values=True) for part in parts]
    # Preserve the original signed URL and raw encoding of retained parameters.
    if any(SIGNED.fullmatch(key) for group in parsed for key, _ in group):
        return raw
    query = "&".join(part for part, group in zip(parts, parsed)
                     if not any(TRACKING.fullmatch(key) for key, _ in group))
    return urlunsplit((url.scheme, url.netloc.lower(), url.path or "/", query, ""))


def story_key(record):
    try:
        return canonical_url(record.get("article_url"))
    except ValueError:
        return None


def title_tokens(title):
    normalized = re.sub(r"[\u064b-\u065f\u0640]", "", title.casefold())
    return set(re.findall(r"\w+", re.sub("[أإآ]", "ا", normalized)))


def collect(fixtures, base, now, politics_only):
    counts = Counter()
    items = {item["id"]: classify_record(item.copy()) for item in base["items"]}
    by_url = {}
    for item in items.values():
        key = story_key(item)
        if key:
            by_url.setdefault(key, item["id"])

    shadow = []
    for item in items.values():
        try:
            published = timestamp(item.get("published_at"))
        except (ValueError, TypeError, OverflowError):
            continue
        if abs(now - published) <= timedelta(days=2):
            shadow.append((title_tokens(item.get("original_title") or item.get("title_ar") or ""), published))

    for topic, source, _ in FEEDS:
        if politics_only and topic != POLITICS:
            continue
        path = fixtures / (source.lower().replace(" ", "-") + ".xml")
        try:
            with path.open("rb") as feed:
                data = feed.read(MAX_XML_BYTES + 1)
            if len(data) > MAX_XML_BYTES:
                raise ValueError("oversize")
            xml = data.decode("utf-8-sig")
            if "\x00" in xml or re.search(r"<!\s*(?:DOCTYPE|ENTITY)", xml, re.I):
                raise ValueError("unsafe_xml")
            root = ET.fromstring(xml)
            if root.tag != "rss" or root.find("channel") is None:
                raise ValueError("unsupported_xml")
        except FileNotFoundError:
            counts["feed_missing"] += 1
            continue
        except (OSError, ValueError, ET.ParseError) as error:
            reason = str(error) if type(error) is ValueError else type(error).__name__
            counts["feed_error"] += 1
            counts["feed_error:" + reason] += 1
            continue

        counts["feeds_ok"] += 1
        for entry in root.findall("channel/item"):
            counts["fetched"] += 1
            link = entry.findtext("link", "").strip()
            title = clean(entry.findtext("title"))
            try:
                key = canonical_url(link)
                if not title:
                    raise ValueError("missing_title")
            except ValueError:
                counts["rejected_url_or_title"] += 1
                continue
            try:
                published = timestamp(entry.findtext("pubDate") or entry.findtext("date"))
            except (ValueError, TypeError, OverflowError):
                counts["rejected_timestamp"] += 1
                continue
            if published > now + timedelta(minutes=5):
                counts["rejected_future"] += 1
                continue
            if key in by_url:
                counts["duplicate"] += 1
                continue
            story_id = hashlib.sha256(key.encode()).hexdigest()[:24]
            story = classify_record({
                "id": story_id, "source": source, "article_url": link,
                "original_title": title, "excerpt": clean(entry.findtext("description"))[:12000],
                "published_at": published.isoformat(),
            })
            if story["rss_category"]:
                story["category"] = story["rss_category"]
            else:
                counts["unclassified"] += 1
            if politics_only and story["rss_category"] != POLITICS:
                counts["outside_politics"] += 1
            tokens = title_tokens(title)
            if any(abs(published - previous) <= timedelta(days=2)
                   and len(tokens & other) / len(tokens | other) >= 0.75
                   for other, previous in shadow[-500:] if tokens and other):
                counts["shadow_similarity_candidates"] += 1
            if abs(now - published) <= timedelta(days=2):
                shadow.append((tokens, published))
            by_url[key] = story_id
            items[story_id] = story
            counts["unique"] += 1
    return list(items.values()), counts


def enqueue(items, queue, now, politics_only, capacity, counts):
    candidates = []
    for item in items:
        if item.get("summary_ar"):
            queue.pop(item["id"], None)
            continue
        try:
            published = timestamp(item.get("published_at"))
        except (ValueError, TypeError, OverflowError):
            counts["pending_invalid_timestamp"] += 1
            continue
        task = queue.get(item["id"])
        if task and (task["status"] == "expired" or task["attempts"] >= 5):
            if task["status"] != "expired":
                task.update(status="expired", reason="attempt_limit")
            counts["pending_expired"] += 1
            continue
        if now - published > timedelta(hours=48):
            # Explicit terminal reason while keeping the underlying article.
            counts["pending_expired"] += 1
            if task:
                task.update(status="expired", reason="older_than_48h")
            continue
        category = item.get("rss_category")
        if not category or (politics_only and category != POLITICS):
            counts["pending_outside_scope"] += 1
            continue
        candidates.append((published, item))

    ready = []
    active = sum(task["status"] != "expired" for task in queue.values())
    for _, item in sorted(candidates, key=lambda entry: entry[0]):
        task = queue.get(item["id"])
        if task is None:
            if active >= capacity:
                counts["pending_capacity"] += 1
                continue
            task = queue[item["id"]] = {"status": "queued", "attempts": 0,
                                        "next_attempt": now.isoformat()}
            active += 1
        if timestamp(task["next_attempt"]) <= now:
            ready.append(item)
    return ready


def enrich(items, state, now, limit, capacity, politics_only, provider, checkpoint):
    counts = Counter()
    queue = state.setdefault("queue", {})
    today = now.date().isoformat()
    ledger = state.setdefault("requests_by_day", {})
    for item in enqueue(items, queue, now, politics_only, capacity, counts):
        if ledger.get(today, 0) >= limit:
            counts["quota_exhausted"] += 1
            break
        story_id = item["id"]
        task = queue[story_id]
        ledger[today] = ledger.get(today, 0) + 1
        counts["model_calls"] += 1
        counts["retries"] += int(task["attempts"] > 0)
        task["attempts"] += 1
        task.update(status="retry", reason="attempt_interrupted",
                    next_attempt=(now + timedelta(minutes=min(120, 5 * 2 ** (task["attempts"] - 1)))).isoformat())
        checkpoint()
        try:
            response = provider(item, task["attempts"])
            fields = {key: response.get(key) for key in ("title_ar", "summary_ar", "detailed_ar")}
            if not all(isinstance(fields[key], str) and fields[key].strip()
                       for key in ("title_ar", "summary_ar")):
                raise ValueError("invalid_response")
        except (OSError, ValueError) as error:
            counts["enrichment_errors"] += 1
            task["reason"] = "provider_failure" if isinstance(error, OSError) else "invalid_response"
            if task["attempts"] >= 5:
                task.update(status="expired", reason="attempt_limit")
        else:
            if not isinstance(fields["detailed_ar"], str) or not fields["detailed_ar"].strip():
                fields["detailed_ar"] = fields["summary_ar"]
            item.update(fields, content_basis="rss_excerpt", model="fixture")
            del queue[story_id]
            counts["enriched"] += 1
        checkpoint()
    counts["requests_today"] = ledger.get(today, 0)
    counts["queued"] = sum(task["status"] != "expired" for task in queue.values())
    return counts


def write_json(destination, value):
    with tempfile.NamedTemporaryFile(dir=destination.parent, mode="w", encoding="utf-8",
                                     delete=False) as file:
        json.dump(value, file, ensure_ascii=False, indent=2)
    Path(file.name).replace(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("collect", "enrich"))
    parser.add_argument("--fixtures", type=Path, required=True)
    parser.add_argument("--state-dir", type=Path, required=True)
    parser.add_argument("--now", type=timestamp, required=True)
    parser.add_argument("--politics-only", action="store_true")
    parser.add_argument("--daily-limit", type=int, default=0)
    parser.add_argument("--capacity", type=int, default=300)
    args = parser.parse_args()
    output = args.state_dir.resolve()
    repo = Path(__file__).resolve().parents[1]
    fixtures = args.fixtures.resolve()
    if output == repo or repo in output.parents or output == fixtures or fixtures in output.parents:
        parser.error("state directory must be outside the repository and fixture directory")
    if args.daily_limit < 0 or args.capacity < 1:
        parser.error("invalid budget or queue capacity")

    output.mkdir(parents=True, exist_ok=True)
    path = output / "review-state.json"
    with (output / "review.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(path.read_text()) if path.exists() else {
            "items": json.loads((fixtures / "seed.json").read_text())["items"]
        }
        if args.phase == "collect":
            state["items"], counts = collect(fixtures, state, args.now, args.politics_only)
        else:
            responses = json.loads((fixtures / "enrichment.json").read_text())

            def provider(story, attempt):
                outcomes = responses.get(story["id"], responses.get(story.get("original_title"), []))
                result = outcomes[min(attempt, len(outcomes)) - 1] if outcomes else None
                if not isinstance(result, dict):
                    raise OSError("fixture failure")
                return result

            counts = enrich(state["items"], state, args.now, args.daily_limit,
                            args.capacity, args.politics_only, provider, lambda: write_json(path, state))
        state[args.phase + "_metrics"] = dict(counts)
        write_json(path, state)
        published = []
        for item in state["items"]:
            if item.get("summary_ar"):
                try:
                    published.append(timestamp(item.get("published_at")))
                except (ValueError, TypeError, OverflowError):
                    pass
        metrics = {**counts, "summary_ready": len(published),
                   "newest_summary_ready_at": max(published).isoformat() if published else None}
        write_json(output / "review-news.json", {"updated_at": args.now.isoformat(), "items": state["items"]})
        print(json.dumps(metrics, ensure_ascii=False, sort_keys=True))


if __name__ == "__main__":
    main()
