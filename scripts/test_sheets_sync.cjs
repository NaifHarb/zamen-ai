const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const {test} = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../integrations/sheets-sync.gs'), 'utf8');
const sha = c => c.repeat(40);
const endpoint = 'https://api.github.com/repos/NaifHarb/zamen-ai/contents/data/sheets-news.json';
const branchEndpoint = 'https://api.github.com/repos/NaifHarb/zamen-ai/git/ref/heads/main';
const fixtureRows = [
  ['title','category','source','date','summary','url'],
  ['عنوان','سياسة','المصدر','2026-12-06','خلاصة الخبر','https://example.com/new']
];
const article = (id, published_at = '2026-11-29') => ({id, published_at, summary_ar:'خبر'});
const response = (code, body) => ({getResponseCode:()=>code,getContentText:()=>JSON.stringify(body)});
const metadata = (blob, size=0) => ({type:'file',path:'data/sheets-news.json',sha:blob,size,encoding:'none',content:''});
const branch = h => ({object:{sha:h}});
const readSteps = (items, head=sha('a'), blob=sha('b')) => [
  [branchEndpoint, 'json', 200, branch(head)],
  [endpoint+'?ref='+head, 'object+json', 200, metadata(blob)],
  [endpoint+'?ref='+head, 'raw+json', 200, {items}]
];

function runtime(steps, rows=fixtureRows) {
  const writes=[], logs=[];
  let released=0;
  const sandbox = vm.createContext({
    UrlFetchApp:{fetch:(url, req)=>{
      const step=steps.shift();
      assert.ok(step, 'Unexpected HTTP request: '+url);
      const [expectedUrl, media, status, body, method='get']=step;
      assert.equal(url,expectedUrl);
      assert.equal(req.headers.Accept,'application/vnd.github'+(media==='json' ? '+json' : '.'+media));
      assert.equal(req.method||'get',method);
      if (method==='put') writes.push(JSON.parse(req.payload));
      return response(status,body);
    }},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>released++})},
    PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'test-value'})},
    SpreadsheetApp:{openById:()=>({getSheetByName:()=>({getDataRange:()=>({getValues:()=>structuredClone(rows)})})})},
    Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},
      computeDigest:(algo,data)=>[...crypto.createHash(algo).update(data).digest()],
      base64Encode:data=>Buffer.from(data,'utf8').toString('base64')},
    console:{log:msg=>logs.push(JSON.parse(msg))}
  });
  vm.runInContext(source,sandbox);
  return {sync:sandbox.syncZamen, preview:sandbox.previewZamenSync, writes, logs,
    done:()=>{assert.equal(steps.length,0);assert.equal(released,1);}};
}

test('production entry point reads a >1 MiB feed with matching SHA and preserves old articles',()=>{
  const old=Array.from({length:425},(_,i)=>({...article('id-'+i),summary_ar:'ع'.repeat(1300)}));
  const size=Buffer.byteLength(JSON.stringify({items:old}));
  assert.ok(size>1024*1024);
  const steps=readSteps(old);
  steps[1][3]=metadata(sha('b'),size);
  const rt=runtime([...steps,[endpoint,'json',200,{},'put']]);
  assert.equal(rt.sync().added,1);
  const payload=rt.writes[0];
  assert.equal(payload.sha,sha('b'));
  assert.equal(payload.branch,'main');
  const data=JSON.parse(Buffer.from(payload.content,'base64').toString('utf8'));
  assert.deepEqual(data.items.slice(1),old);
  rt.done();
});

test('preview reports additions and evictions without PUT',()=>{
  const rt=runtime(readSteps(Array.from({length:500},(_,i)=>article('id-'+i))));
  const report=rt.preview();
  assert.equal(report.added,1);
  assert.equal(report.evicted,1);
  assert.equal(report.retained,500);
  assert.equal(rt.writes.length,0);
  rt.done();
});

test('a 409 re-reads and merges without overwriting the concurrent writer',()=>{
  const competing=article('competing');
  const rt=runtime([...readSteps([article('prior')]),[endpoint,'json',409,{},'put'],
    ...readSteps([article('prior'),competing],sha('c'),sha('d')),[endpoint,'json',200,{},'put']]);
  rt.sync();
  assert.deepEqual(rt.writes.map(p=>p.sha),[sha('b'),sha('d')]);
  const items=JSON.parse(Buffer.from(rt.writes[1].content,'base64').toString('utf8')).items;
  assert.ok(items.some(x=>x.id===competing.id));
  rt.done();
});

test('a second 409 stops and leaves recovery to the next scheduled run',()=>{
  const rt=runtime([...readSteps([]),[endpoint,'json',409,{},'put'],
    ...readSteps([article('prior')],sha('c'),sha('d')),[endpoint,'json',409,{},'put']]);
  assert.throws(rt.sync,/write HTTP 409/);
  assert.equal(rt.writes.length,2);
  rt.done();
});

test('missing metadata is not treated as a new empty feed',()=>{
  const steps=readSteps([]);
  steps[1][2]=404;
  const rt=runtime(steps.slice(0,2));
  assert.throws(rt.sync,/metadata read HTTP 404/);
  assert.equal(rt.writes.length,0);
  rt.done();
});

test('failed raw read prevents any write',()=>{
  const steps=readSteps([]);
  steps[2][2]=503;
  const rt=runtime(steps);
  assert.throws(rt.sync,/feed body read HTTP 503/);
  assert.equal(rt.writes.length,0);
  rt.done();
});

test('bad or duplicate feed items stop the sync',()=>{
  for (const old of [null,[{id:'bad'}],[article('same'),article('same')]]) {
    const rt=runtime(readSteps(old));
    assert.throws(rt.sync,/Invalid GitHub feed items/);
    assert.equal(rt.writes.length,0);
    rt.done();
  }
});

test('identical inputs do not trigger a write',()=>{
  // Build an identical article using the actual production encoding/normalization.
  const seedRt=runtime([...readSteps([]),[endpoint,'json',200,{},'put']]);
  seedRt.sync();
  const seed=JSON.parse(Buffer.from(seedRt.writes[0].content,'base64').toString('utf8')).items;
  const same=runtime(readSteps(seed));
  assert.equal(same.sync().changed,false);
  assert.equal(same.writes.length,0);
  same.done();
});

if (process.env.ZAMEN_SHEET_SNAPSHOT && process.env.ZAMEN_FEED_SNAPSHOT) {
  test('read-only preview of external snapshots',()=>{
    const rows=fs.readFileSync(process.env.ZAMEN_SHEET_SNAPSHOT,'utf8').trimEnd().split('\n').map(x=>JSON.parse(x));
    const feed=JSON.parse(fs.readFileSync(process.env.ZAMEN_FEED_SNAPSHOT,'utf8'));
    const rt=runtime(readSteps(feed.items),rows);
    const preview=rt.preview();
    assert.equal(rt.writes.length,0);
    const simulate=runtime([...readSteps(feed.items),[endpoint,'json',200,{},'put']],rows);
    assert.equal(simulate.sync().added,preview.added);
    const staged=JSON.parse(Buffer.from(simulate.writes[0].content,'base64').toString('utf8')).items;
    const before=new Set(feed.items.map(x=>x.id));
    const after=new Set(staged.map(x=>x.id));
    const eligible=x=>String(x.summary_ar||'').trim().split(/\s+/).filter(Boolean).length>=80;
    console.log(JSON.stringify({...preview,head:undefined,
      addedEligible:staged.filter(x=>!before.has(x.id)&&eligible(x)).length,
      evictedEligible:feed.items.filter(x=>!after.has(x.id)&&eligible(x)).length}));
    rt.done();
    simulate.done();
  });
}
