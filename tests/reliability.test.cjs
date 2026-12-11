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
