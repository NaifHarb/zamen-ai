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
    const sheet = SpreadsheetApp.openById(sheetId).getSheetByName('Untitled');
    if (!sheet) throw new Error('Sheet Untitled not found');
    const rows = sheet.getDataRange().getValues();
    const fields = ['title','category','source','date','summary','url'];
    const headers = rows.shift().map(x=>String(x).trim().toLowerCase());
    const cols = fields.map(k=>headers.indexOf(k));
    if (cols.some(i=>i<0)) throw new Error('Invalid headers');
    const items = new Map();
    for (const row of rows) {
      const [title,category,source,date,summary,url] = cols.map(i=>row[i]);
      const s = x=>String(x??'').trim();
      const link=s(url);
      if (!/^https:\/\/[^\s]+$/i.test(link) || !s(title) || !s(summary) || !s(source)) continue;
      const published = date instanceof Date ? Utilities.formatDate(date,'Asia/Riyadh','yyyy-MM-dd') : s(date);
      if (!/^\d{4}-\d{2}-\d{2}/.test(published)) continue;
      const id=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,link,Utilities.Charset.UTF_8).map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('').slice(0,24);
      items.set(id,{id,category:s(category).slice(0,100)||'أخرى',source:s(source).slice(0,150),article_url:link,title_ar:s(title).slice(0,400),summary_ar:s(summary),published_at:published,model:'gemini-task-mode'});
    }
    if (!items.size) throw new Error('No valid articles');
    return syncZamenFeed_(token, items, preview);
  } finally {lock.releaseLock();}
}

function syncZamenFeed_(token, incoming, preview) {
  const repo = 'https://api.github.com/repos/NaifHarb/zamen-ai';
  const path = 'data/sheets-news.json';
  const branch = 'main';
  const endpoint = repo + '/contents/' + path;
  const headers = {Authorization:'Bearer '+token, 'X-GitHub-Api-Version':'2022-11-28'};
  const get = (url, media, label) => {
    const response = UrlFetchApp.fetch(url, {
      headers:{...headers, Accept:'application/vnd.github'+(media ? '.'+media : '')+'+json'},
      muteHttpExceptions:true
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

    const merged = new Map(old.map(x=>[x.id,x]));
    for (const [id,item] of incoming) merged.set(id,item);
    const next = [...merged.values()].sort((a,b)=>b.published_at.localeCompare(a.published_at)).slice(0,500);
    const nextIds = new Set(next.map(x=>x.id));
    const oldIds = new Set(old.map(x=>x.id));
    const report = {
      preview, head, existing:old.length, sheetValid:incoming.size, retained:next.length,
      added:next.filter(x=>!oldIds.has(x.id)).length,
      evicted:old.filter(x=>!nextIds.has(x.id)).length,
      sheetOutsideLimit:[...incoming.keys()].filter(id=>!nextIds.has(id)).length,
      changed:JSON.stringify(old)!==JSON.stringify(next)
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
      payload:JSON.stringify(payload), muteHttpExceptions:true
    });
    const code = put.getResponseCode();
    if (code===409 && attempt===0) continue; // Re-read and merge with the winner.
    if (code!==200) throw new Error('GitHub write HTTP '+code);
    console.log(JSON.stringify(report));
    return report;
  }
}

function installZamenTrigger(){
  syncZamen();
  for(const t of ScriptApp.getProjectTriggers()) if(t.getHandlerFunction()==='syncZamen') ScriptApp.deleteTrigger(t);
  ScriptApp.newTrigger('syncZamen').timeBased().everyMinutes(15).create();
}
