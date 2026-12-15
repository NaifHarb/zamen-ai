"""Generate the Apps Script classifier from the existing RSS taxonomy."""
import argparse
import json
from pathlib import Path

from news_classification import OFF_TOPIC, PUBLIC_AFFAIRS, SIGNALS

path = Path(__file__).resolve().parents[1] / "integrations/sheets-sync.gs"
start = "// BEGIN SHARED CLASSIFIER"
end = "// END SHARED CLASSIFIER"
patterns = json.dumps(SIGNALS, ensure_ascii=False, indent=2)
rules = f"const zamenSignals_ = {patterns};\n"
rules += f"const zamenOffTopic_ = new RegExp({json.dumps(OFF_TOPIC.pattern, ensure_ascii=False)});\n"
rules += f"const zamenPublicAffairs_ = new RegExp({json.dumps(PUBLIC_AFFAIRS.pattern, ensure_ascii=False)});\n"
rules += r"""
const zamenCategoryLabels_ = {
  'السياسة': ['سياسة', 'سياسة دولية', 'politics', 'international politics', 'public policy'],
  'الأمن السيبراني': ['امن سيبراني', 'cybersecurity', 'cyber security'],
  'تحديثات ChatGPT': ['تحديثات شات جي بي تي', 'chatgpt updates'],
  'الذكاء الاصطناعي': ['ذكاء اصطناعي', 'ai', 'artificial intelligence'],
  'أبل': ['ابل', 'apple'],
  'الاشتراكات الرقمية': ['اشتراكات رقمية', 'digital subscriptions', 'subscriptions'],
  'التقنية': ['تقنية', 'technology', 'tech']
};

function zamenCategory_(title, summary, label) {
  const normalize = text => text.normalize('NFKC').toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا');
  const headline = normalize(title);
  const body = normalize(summary).slice(0,1600);
  const sportsOrMarkets = /كاس (?:الامم|العالم)|كرة القدم|اسعار (?:النفط|الذهب)|البورص|الاسهم|(?:^|\W)(?:football|world cup|oil prices|stock market|gold prices)\b/.test(headline);
  if (sportsOrMarkets || zamenOffTopic_.test(headline)) return null;

  // Regulation of digital subscriptions belongs to subscriptions; other
  // enforcement goes through topical scoring before the public-policy fallback.
  const ftc = /\b(?:ftc|federal trade commission)\b|لجنة التجارة الفيدرالي[ةه]/.test(headline);
  const digitalSubscription = /\brocket money\b|\b(?:app|digital|online|streaming|software)\b|تطبيق|رقمي|انترنت/.test(headline)
    && /\bsubscriptions?\b|اشتراك/.test(headline);
  if (ftc && digitalSubscription) return 'الاشتراكات الرقمية';
  const ftcEnforcement = ftc &&
    /\b(?:antitrust|competition|mergers?|acquisitions?|lawsuits?|settlements?|enforcement|orders?|complaints?|sues?|sued)\b|منافس[ةه]|استحواذ|اندماج|دعو[ى]|تسوي[ةه]|امر|اجراء|شكوى/.test(headline);

  const normalizedLabel = normalize(label).split(/[/|]/, 1)[0].trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  const hint = Object.keys(zamenCategoryLabels_).find(section =>
    normalize(section) === normalizedLabel || zamenCategoryLabels_[section].includes(normalizedLabel));
  let result = null;
  let best = 2;
  for (const [section, source] of Object.entries(zamenSignals_)) {
    const pattern = new RegExp(source, 'g');
    const titleHits = new Set(headline.match(pattern) || []).size;
    const bodyHits = new Set(body.match(pattern) || []).size;
    // An unsupported sports/markets headline does not inherit politics from context.
    let score = 4 * Math.min(titleHits, 3) + Math.min(bodyHits, 3);
    if (section === 'السياسة') {
      if (sportsOrMarkets) continue;
      if (zamenPublicAffairs_.test(headline)) score += 2;
      else if (!(titleHits && (bodyHits || zamenPublicAffairs_.test(body))) ||
               zamenOffTopic_.test(headline)) continue;
    }
    if (section === hint && score > 0) score += 1;
    if (score > best) { best = score; result = section; }
  }
  if (result) return result;
  if (ftcEnforcement) return 'السياسة';
  // Politics is a common catch-all label. It still needs public-affairs evidence.
  return hint === 'السياسة' ? null : hint || null;
}
"""
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
current = path.read_text()
before, _, rest = current.partition(start)
_, _, after = rest.partition(end)
expected = before + start + "\n" + rules + end + after
if args.check:
    if expected != current:
        parser.exit(1, "Apps Script taxonomy is stale\n")
else:
    path.write_text(expected)
