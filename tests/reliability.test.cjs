const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const context = vm.createContext({URL, Response, self:{registration:{scope:'https://example.test/'},addEventListener(){}}});
context.importScripts = () => vm.runInContext(fs.readFileSync('validation.js','utf8'),context);
vm.runInContext(fs.readFileSync('sw.js','utf8'),context);
const check = (body,path='news',status=200) => context.validData(new Response(body,{status}), 'https://example.test/data/'+path+'.json');
test('valid feeds including empty editions',async()=>{
  assert.equal(await check('{"items":[{"id":"a","title_ar":"خبر","published_at":"2026-12-15","article_url":"https://example.test/a"}]}'),true);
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

const validation=require('../validation.js');
const story={id:'a',title_ar:'خبر',published_at:'2026-12-15',article_url:'https://example.test/a'};
test('RSS dates and untranslated records',()=>{assert.equal(validation.validStory({...story,title_ar:null,original_title:'News',published_at:'Tue, 24 Nov 2026 18:58:26 +0530'}),true);});
test('reject invalid date and unsafe URL',()=>{assert.equal(validation.validStory({...story,published_at:'2026-02-30'}),false);assert.equal(validation.validStory({...story,article_url:'javascript:alert(1)'}),false);});
test('protect nonempty cached edition',()=>{assert.equal(validation.accepts({items:[]},{items:[story]}),false);assert.equal(validation.accepts({items:[story]},null),true);});
test('real feeds conform',()=>{for(const path of ['data/news.json','data/sheets-news.json'])assert.equal(validation.validateFeed(JSON.parse(fs.readFileSync(path,'utf8'))).ok,true,path);});
