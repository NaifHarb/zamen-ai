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
  'التقنية': ['تقنية', 'technology', 'tech'],
  'الاقتصاد': ['اقتصاد', 'اقتصاد واعمال', 'economy', 'economic news', 'business', 'markets', 'finance'],
  'الأخبار السعودية': ['السعودية', 'اخبار السعودية', 'اخبار سعودية', 'saudi arabia', 'saudi news', 'saudi arabian news']
};

function zamenCategory_(title, summary, label) {
  const normalize = text => text.normalize('NFKC').toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا');
  const headline = normalize(title);
  const body = normalize(summary).slice(0,1600);
  if (zamenOffTopic_.test(headline) || /كاس (?:الامم|العالم)/.test(headline)) return null;
  const markets = /اسعار (?:النفط|الذهب)|البورص|الاسهم|\b(?:oil prices|stock markets?|gold prices)\b/.test(headline);
  const economy = /\b(?:econom(?:y|ic|ies)|inflation|interest rates?|gdp|central banks?|unemployment|financial markets?|stock exchange|bond yields?|budget deficit|corporate earnings|trade deficit|economic growth)\b|الاقتصاد|التضخم|اسعار الفائدة|الناتج المحلي|البنك المركزي|البطالة|الاسواق المالية|عجز الميزانية|ارباح الشركات|الميزان التجاري|النمو الاقتصادي/;
  const saudi = /\b(?:saudi(?: arabia| arabian)?|riyadh|jeddah|makkah|mecca|madinah|dammam)\b|السعودي[ةه]?|الرياض(?![ية])|جد[ةه]|مك[ةه] المكرم[ةه]|المدين[ةه] المنور[ةه]|الدمام/;
  const local = /\b(?:municipalit\w*|public services?|schools?|universit\w*|hospitals?|metro|railway|transport|public holidays?|weather|rainfall|housing|pilgrim\w*)\b|امان[ةه]|بلدي[ةه]|تعليم|مدارس|جامع[ةه]|مستشف|صحي[ةه]|مترو|الطرق|النقل|طقس|امطار|اسكان|الحجاج|المعتمرين/;
  const saudiHeadline = saudi.test(headline);
  const localHeadline = local.test(headline);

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
  // Market stories stay in the economy even when the headline mentions a war or a politician.
  if (markets) return 'الاقتصاد';
  let result = null;
  let best = 2;
  for (const [section, source] of Object.entries(zamenSignals_)) {
    const pattern = new RegExp(source, 'g');
    const titleHits = new Set(headline.match(pattern) || []).size;
    const bodyHits = new Set(body.match(pattern) || []).size;
    let score = 4 * Math.min(titleHits, 3) + Math.min(bodyHits, 3);
    if (section === 'السياسة') {
      if (zamenPublicAffairs_.test(headline)) score += 2;
      else if (!(titleHits && (bodyHits || zamenPublicAffairs_.test(body)))) continue;
    }
    if (section === hint && score > 0) score += 1;
    if (score > best) { best = score; result = section; }
  }
  if (result && result !== 'السياسة') return result;
  if (ftcEnforcement) return 'السياسة';
  if (economy.test(headline) || (hint === 'الاقتصاد' && economy.test(body))) return 'الاقتصاد';
  if (!zamenPublicAffairs_.test(headline) &&
      ((saudiHeadline && (localHeadline || local.test(body) || hint === 'الأخبار السعودية')) ||
       (hint === 'الأخبار السعودية' && localHeadline && saudi.test(body)))) return 'الأخبار السعودية';
  // Broad labels need evidence before routing a story to these sections.
  if (['السياسة', 'الاقتصاد', 'الأخبار السعودية'].includes(hint)) return result;
  return result || hint || null;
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
