// Bound or standalone Google Apps Script. Set GITHUB_TOKEN and SHEET_ID in Script Properties.
function syncZamen() {
  return runZamenSync_(false);
}

// Select this function in Apps Script to preview against live inputs. It never writes.
function previewZamenSync() {
  return runZamenSync_(true);
}

function runZamenSync_(preview) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const p = PropertiesService.getScriptProperties();
    const token = p.getProperty('GITHUB_TOKEN'), sheetId = p.getProperty('SHEET_ID');
    if (!token || !sheetId) throw new Error('Missing Script Properties');
    if (!preview && p.getProperty('ZAMEN_WRITE_ENABLED') !== 'true')
      throw new Error('ZAMEN_WRITE_ENABLED is required');
    const sources = zamenApprovedSources_(p.getProperty('ZAMEN_APPROVED_SOURCES'));
    const book = SpreadsheetApp.openById(sheetId);
    const sheet = book.getSheetByName('Untitled');
    if (!sheet) throw new Error('Sheet Untitled not found');
    const rows = sheet.getDataRange().getValues();
    const fields = ['title','category','source','date','summary','url'];
    const headers = rows.shift().map(x=>String(x).trim().toLowerCase());
    const cols = fields.map(k=>headers.indexOf(k));
    if (cols.some(i=>i<0)) throw new Error('Invalid headers');
    const now = Date.now();
    const rejected = {};
    const sourceRejections = new Map();
    const reject = reason => { rejected[reason] = (rejected[reason] || 0) + 1; };
    const candidates = [];
    for (const row of rows) {
      const [title,label,source,date,summary,url] = cols.map(i=>row[i]);
      const text = x=>String(x??'').trim();
      const link = text(url);
      const canonical = zamenUrlKey_(link);
      const host = canonical && /^https:\/\/([^/?#]+)/i.exec(link)[1].toLowerCase();
      const mode = sources.get(host);
      if (!mode) {
        reject('source');
        const key = host || '(invalid URL)';
        sourceRejections.set(key, (sourceRejections.get(key) || 0) + 1);
        continue;
      }
      const published = zamenSheetDate_(date, book);
      const time = zamenPublishedTime_(published);
      if (!Number.isFinite(time) || time > now + 5*60000 || now - time > 7*86400000) {
        reject('date'); continue;
      }
      if (!text(title) || !text(source) || (mode === 'summary' && !text(summary))) {
        reject('missing'); continue;
      }
      candidates.push({title:text(title), label:text(label), source:text(source), summary:text(summary), link, canonical, published, time, mode});
    }
    candidates.sort((a,b)=>b.time-a.time);
    const translate = zamenTranslator_(p, now, preview);
    const prepare = old => {
      const seen = new Set(old.map(x=>zamenUrlKey_(x.article_url)).filter(Boolean));
      const items = new Map();
      const ids = new Set(old.map(x=>x.id));
      for (const row of candidates) {
        if (seen.has(row.canonical)) { reject('duplicate'); continue; }
        const category = zamenCategory_(row.title, row.summary, row.label);
        if (!category) { reject('outside_sections'); continue; }
        const needsTranslation = row.mode === 'summary' ?
          [row.title, row.summary].filter(text => !zamenArabic_(text)) : [];
        if (needsTranslation.length && !translate.canTranslate(needsTranslation)) {
          reject('language_pending'); continue;
        }
        const title = zamenArabic_(row.title) ? row.title : row.mode === 'summary' ? translate(row.title) : '';
        const summary = row.mode === 'link' ? 'اقرأ الخبر لدى المصدر الأصلي.' :
          zamenArabic_(row.summary) ? row.summary : translate(row.summary);
        if (!zamenArabic_(title) || !zamenArabic_(summary)) { reject('language_pending'); continue; }
        const id = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,row.canonical,Utilities.Charset.UTF_8)
          .map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('').slice(0,24);
        if (ids.has(id)) { reject('duplicate'); continue; }
        ids.add(id);
        items.set(id,{id,category,source:row.source.slice(0,150),article_url:row.link,
          title_ar:title.slice(0,400),summary_ar:summary,published_at:row.published,
          model:'gemini-task-mode',content_basis:row.mode === 'link' ? 'source_link' : 'approved_summary'});
        seen.add(row.canonical);
      }
      return items;
    };
    const topRejectedHosts = [...sourceRejections].sort((a,b)=>b[1]-a[1]).slice(0,20);
    return syncZamenFeed_(token, prepare, preview, rejected, topRejectedHosts);
  } finally {lock.releaseLock();}
}

function zamenApprovedSources_(property) {
  const invalid = () => new Error('Invalid ZAMEN_APPROVED_SOURCES: use a JSON object of exact hostnames and link or summary modes');
  let config;
  try { config = JSON.parse(property || '{}'); }
  catch (_) { throw invalid(); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw invalid();

  const sources = new Map();
  const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  for (const [key, mode] of Object.entries(config)) {
    const host = key.toLowerCase();
    if (host.length > 253 || !domain.test(host) || sources.has(host) ||
        !['summary', 'link'].includes(mode)) throw invalid();
    sources.set(host, mode);
  }
  return sources;
}

function syncZamenFeed_(token, prepare, preview, rejected, topRejectedHosts) {
  const repo = 'https://api.github.com/repos/NaifHarb/zamen-ai';
  const path = 'data/sheets-news.json';
  const branch = 'main';
  const endpoint = repo + '/contents/' + path;
  const headers = {Authorization:'Bearer '+token, 'X-GitHub-Api-Version':'2022-11-28'};
  const get = (url, media, label) => {
    const response = UrlFetchApp.fetch(url, {
      headers:{...headers, Accept:'application/vnd.github'+(media ? '.'+media : '')+'+json'},
      muteHttpExceptions:true, followRedirects:false
    });
    if (response.getResponseCode() !== 200)
      throw new Error('GitHub '+label+' HTTP '+response.getResponseCode());
    return JSON.parse(response.getContentText('UTF-8'));
  };
  const validSha = sha => typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha);
  for (let attempt = 0; attempt < 2; attempt++) {
    // Pin both reads so the raw body and the SHA used for the update always match.
    const pointer = get(repo+'/git/ref/heads/'+branch, '', 'branch read');
    const head = pointer && pointer.object && pointer.object.sha;
    if (!validSha(head)) throw new Error('Invalid GitHub branch SHA');
    const snapshot = endpoint + '?ref=' + head;
    const meta = get(snapshot, 'object', 'feed metadata read');
    if (!meta || meta.type !== 'file' || meta.path !== path || !validSha(meta.sha))
      throw new Error('Invalid GitHub feed metadata');

    // GitHub omits encoded content from objects larger than 1 MB.
    // A missing/unreadable feed is an error, not permission to start over.
    const feed = get(snapshot, 'raw', 'feed body read');
    const old = feed && feed.items;
    if (!Array.isArray(old) || old.some(x => !x || typeof x.id !== 'string' || !x.id ||
        typeof x.published_at !== 'string') || new Set(old.map(x=>x.id)).size !== old.length)
      throw new Error('Invalid GitHub feed items');

    for (const reason of ['duplicate', 'outside_sections', 'language_pending']) delete rejected[reason];
    const incoming = prepare(old);
    const dateOf = item => zamenPublishedTime_(item.published_at) || 0;
    const next = incoming.size ? [...old, ...incoming.values()].sort((a,b)=>dateOf(b)-dateOf(a)) : old;
    const report = {
      preview, head, rejected, topRejectedHosts, existing:old.length, sheetValid:incoming.size,
      retained:next.length, added:incoming.size, evicted:0, changed:incoming.size > 0
    };
    if (preview || !report.changed) {
      console.log(JSON.stringify(report));
      return report;
    }
    const payload = {
      message:'Sync Gemini news from Sheets',
      content:Utilities.base64Encode(JSON.stringify({updated_at:new Date().toISOString(),items:next},null,2),Utilities.Charset.UTF_8),
      branch, sha:meta.sha
    };
    const put = UrlFetchApp.fetch(endpoint, {
      method:'put', contentType:'application/json',
      headers:{...headers, Accept:'application/vnd.github+json'},
      payload:JSON.stringify(payload), muteHttpExceptions:true, followRedirects:false
    });
    const code = put.getResponseCode();
    if (code===409 && attempt===0) continue; // Re-read and merge with the winner.
    if (code!==200) throw new Error('GitHub write HTTP '+code);
    console.log(JSON.stringify(report));
    return report;
  }
}

function zamenSheetDate_(value, book) {
  if (!(value instanceof Date)) return String(value ?? '').trim();
  if (!Number.isFinite(value.getTime())) return '';
  const local = Utilities.formatDate(value, book.getSpreadsheetTimeZone(), "yyyy-MM-dd'T'HH:mm:ss.SSS");
  // A date-only cell is midnight in the sheet's time zone. Keep its calendar date.
  return local.endsWith('T00:00:00.000') ? local.slice(0,10) : value.toISOString();
}

function zamenPublishedTime_(value) {
  if (typeof value !== 'string') return NaN;
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.exec(value);
  if (!match) return NaN;
  const midnight = Date.parse(match[1]);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0,10) !== match[1]) return NaN;
  // Date-only sheet values denote the Riyadh calendar day.
  return value.length === 10 ? midnight - 3*3600000 : Date.parse(value);
}

function zamenUrlKey_(link) {
  const parts = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(\/[^?#\s\\]*)?(?:\?([^#\s\\]*))?(?:#[^\s\\]*)?$/i.exec(link || '');
  if (!parts || /[\x00-\x20]/.test(link)) return null;
  const params = (parts[3] || '').split('&').filter(Boolean);
  const keys = params.map(part => {
    try { return decodeURIComponent(part.split('=')[0]); } catch (_) { return ''; }
  });
  if (keys.some(key=>/^(?:signature|sig|token|expires|x-amz-.*|x-goog-.*)$/i.test(key))) return link;
  const kept = params.filter((_,i)=>!/^(?:utm_.*|fbclid|gclid)$/i.test(keys[i]));
  return 'https://'+parts[1].toLowerCase()+(parts[2] || '/')+(kept.length ? '?'+kept.join('&') : '');
}

function zamenArabic_(text) {
  const arabic = text.match(/(?=\p{L})\p{Script=Arabic}/gu) || [];
  const latin = text.match(/\p{Script=Latin}/gu) || [];
  return arabic.length >= 3 && arabic.length >= latin.length;
}

function zamenTranslator_(properties, now, preview) {
  const day = new Date(now).toISOString().slice(0,10);
  const quotaKey = 'ZAMEN_TRANSLATION_USAGE';
  const ledger = JSON.parse(properties.getProperty(quotaKey) || '{}');
  let used = ledger.day === day ? ledger.used : 0;
  const limit = Math.min(100, Number(properties.getProperty('ZAMEN_TRANSLATION_DAILY_LIMIT') || 0));
  const memo = new Map();
  const translate = text => {
    if (memo.has(text)) return memo.get(text);
    if (preview || !Number.isInteger(limit) || !Number.isInteger(used) || used < 0 ||
        used >= limit || text.length > 4000) return '';
    properties.setProperty(quotaKey, JSON.stringify({day, used:++used}));
    let result = '';
    try { result = String(LanguageApp.translate(text, '', 'ar') || '').trim(); }
    catch (_) { used = limit; } // Stop this run after provider failure.
    memo.set(text, result);
    return result;
  };
  translate.canTranslate = texts => !preview && Number.isInteger(limit) &&
    Number.isInteger(used) && used >= 0 && texts.every(text => text.length <= 4000) &&
    used + new Set(texts.filter(text => !memo.has(text))).size <= limit;
  return translate;
}

// BEGIN SHARED CLASSIFIER
const zamenSignals_ = {
  "السياسة": "\\b(?:elections?|referendum|parliament|congress|senate|sanctions?|ceasefire|war|diplomac\\w*|air\\s*strikes?|military|rebels?|deportation|prime minister|governor|government|nato|white house|president|trump|putin|geopolitic\\w*|foreign minister|trade talks|cabinet|peace talks|armed forces|crackdown|border dispute|human rights)\\b|انتخاب|استفتاء|برلمان|الكونغرس|مجلس الشيوخ|عقوبات|وقف (?:اطلاق )?النار|حرب|دبلوماس|غار(?:ة|ات)|عسكري|الحوثي|حماس|متمرد|رئيس الوزراء|الحكوم|الناتو|البيت الابيض|ترامب|بوتين|الرئيس|وزير الخارجي|مباحثات|فرق التفاوض|مفاوضات|الجيش|ترحيل|حقوق الانسان",
  "الأمن السيبراني": "\\b(?:cyber[- ]?(?:security|risk|attack\\w*)|hackers?|ransomware|malware|zero[- ]day|vulnerabilit\\w*|cve-\\d+|phishing|data breach|credential\\w*|auth bypass|sql injection|vishing|security flaw|security tool|patching)\\b|سيبران|اختراق|برمجيات خبيث|ثغر(?:ة|ات)|فدي(?:ة|ه)|تسريب بيانات|تجاوز المصادق",
  "تحديثات ChatGPT": "(?:\\bchatgpt\\b|\\bجي بي تي\\b).{0,55}(?:\\b(?:update\\w*|roll\\w*|launch\\w*|new feature)\\b|تحديث|اطلاق|ميزة)|(?:\\b(?:update\\w*|launch\\w*|new feature)\\b|تحديث|اطلاق|ميزة).{0,55}\\bchatgpt\\b",
  "الذكاء الاصطناعي": "\\b(?:ai|artificial intelligence|chatgpt|openai|llms?|gpt-\\d+[\\w.]*|grok|gemini|claude|language models?|machine learning|ai agents?|neural network\\w*|model distillation|adversarial distillation)\\b|ذكاء الاصطناعي|ذكاء التوليدي|نموذج لغوي|نماذج لغوي|تعلم الالة|جي بي تي",
  "أبل": "\\b(?:iphone|ipad|macbook|macos|ios|ipados|watchos|airpods|airtag|apple\\s+(?:watch|inc|vision|silicon|developer|intelligence|store|music)|safari browser)\\b|ايفون|ايباد|ماك بوك|ايربودز|ابل ووتش|شركة ابل",
  "الاشتراكات الرقمية": "\\b(?:subscription (?:deals?|prices?|discounts?)|(?:youtube|spotify) premium|streaming subscription)\\b|الاشتراكات الرقمية|عرض اشتراك|تخفيض اشتراك|يوتيوب بريميوم",
  "التقنية": "\\b(?:android|software|semiconductor\\w*|nvidia|gpu\\w*|huawei|silicon valley|chipmaker\\w*|linux|cloud computing|datacenter\\w*|data cent(?:er|re)\\w*|kubernetes|smartphone\\w*|robotics|telecom\\w*|browser update|processor\\w*|satellite internet)\\b|تقنيات|تقنية|اندرويد|هاتف ذكي|معالج|الرقائق|اشباه الموصلات|برمجي|الحوسبة|روبوت|مراكز البيانات"
};
const zamenOffTopic_ = new RegExp("\\b(?:asteroid|homo erectus|denisovans|beauty pageant|miss universe|superhero|marvel|football|world cup|dyslexia|narcissis\\w*|undertaker|film trailer|mental health tips)\\b|كويكب|عسر القراء|ملكة جمال|كاس الامم الافريقي|كرة القدم|الحانوتي|النرجسي|راحتك الذهني");
const zamenPublicAffairs_ = new RegExp("\\b(?:elections?|referendum|parliament|sanctions?|ceasefire|war|military|diplomac\\w*|air\\s*strikes?|deportation|armed forces|foreign minister|peace talks|criminal court|public policy|economic policy|export controls?|trade talks|geopolitic\\w*|regulat\\w*)\\b|انتخاب|استفتاء|برلمان|عقوبات|وقف (?:اطلاق )?النار|حرب|عسكري|دبلوماس|غار(?:ة|ات)|ترحيل|الجيش|وزير الخارجي|المحكمة الجنائي|سياسة عام|لوائح|قواعد التصدير|مباحثات|مفاوضات");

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
// END SHARED CLASSIFIER

function installZamenTrigger(){
  syncZamen();
  for(const t of ScriptApp.getProjectTriggers()) if(t.getHandlerFunction()==='syncZamen') ScriptApp.deleteTrigger(t);
  ScriptApp.newTrigger('syncZamen').timeBased().everyMinutes(15).create();
}
