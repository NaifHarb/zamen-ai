const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const context = vm.createContext({URL, Response, self:{registration:{scope:'https://example.test/'},addEventListener(){}}});
vm.runInContext(fs.readFileSync('sw.js','utf8'),context);
const check = (body,path='news',status=200) => context.validData(new Response(body,{status}), 'https://example.test/data/'+path+'.json');
test('valid feeds including empty editions',async()=>{
  assert.equal(await check('{"items":[{"id":"a"}]}'),true);
  assert.equal(await check('{"items":[]}'),true);
});
test('reject malformed feeds and records',async()=>{
  for(const body of ['<html>','null','[]','{}','{"items":[null]}','{"items":[{}]}']) assert.equal(await check(body),false);
});
test('lookup maps and HTTP failures',async()=>{
  assert.equal(await check('{}','images'),true);
  assert.equal(await check('[]','images'),false);
  assert.equal(await check('{"items":[]}','news',503),false);
});
test('application asset versions agree',()=>{
  const html=fs.readFileSync('index.html','utf8');
  const sw=fs.readFileSync('sw.js','utf8');
  assert.equal(html.match(/app\.js\?v=\d+/)[0],sw.match(/app\.js\?v=\d+/)[0]);
});

function syncHarness({readStatus=200, blobStatus=200, inline=false, invalid=false, writeStatus=200}={}) {
  const calls=[]; let released=false;
  const old={items:[{id:'old',published_at:'2026-11-30'}]};
  const encoded=Buffer.from(JSON.stringify(invalid?{}:old)).toString('base64');
  const response=(status,body)=>({getResponseCode:()=>status,getContentText:()=>JSON.stringify(body)});
  const ctx=vm.createContext({
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{released=true;}})},
    PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'mock'})},
    SpreadsheetApp:{openById:()=>({getSheetByName:()=>({getDataRange:()=>({getValues:()=>[
      ['title','category','source','date','summary','url'],
      ['title','category','source','2026-12-12','summary','https://example.test/news']
    ]})})})},
    Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},
      computeDigest:()=>Array(32).fill(1),base64Decode:s=>Buffer.from(s,'base64'),
      newBlob:b=>({getDataAsString:()=>b.toString('utf8')}),
      base64Encode:s=>Buffer.from(s).toString('base64')},
    UrlFetchApp:{fetch:(url,opts)=>{
      calls.push({url,opts});
      if(opts.method==='put') return response(writeStatus,{});
      if(url.includes('/git/blobs/')) return response(blobStatus,{content:encoded});
      return response(readStatus,{sha:'mock-sha',content:inline?encoded:''});
    }},console:{log(){}}
  });
  vm.runInContext(fs.readFileSync('integrations/sheets-sync.gs','utf8'),ctx);
  return {run:()=>ctx.syncZamen(),calls,released:()=>released};
}
test('Sheets sync preserves existing articles via inline and blob reads',()=>{
  for(const inline of [true,false]){
    const h=syncHarness({inline}); h.run();
    const put=h.calls.find(c=>c.opts.method==='put');
    const payload=JSON.parse(put.opts.payload);
    const data=JSON.parse(Buffer.from(payload.content,'base64').toString('utf8'));
    assert.equal(payload.sha,'mock-sha');
    assert.equal(data.items.length,2);
    assert.equal(data.items[1].id,'old');
    assert.equal(h.calls.some(c=>c.url.includes('/git/blobs/')),!inline);
    assert.equal(h.released(),true);
  }
});
test('Sheets sync fails closed on read failures and invalid datasets',()=>{
  for(const options of [{readStatus:403},{blobStatus:503},{invalid:true}]){
    const h=syncHarness(options);
    assert.throws(h.run);
    assert.equal(h.calls.some(c=>c.opts.method==='put'),false);
    assert.equal(h.released(),true);
  }
});
test('Sheets sync surfaces write conflicts and releases lock',()=>{
  const h=syncHarness({writeStatus:409});
  assert.throws(h.run,/GitHub write HTTP 409/);
  assert.equal(h.released(),true);
});
