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
  ['تحديث تقني حول أندرويد','سياسة','المصدر','2026-12-06','خلاصة الخبر','https://example.com/new']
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

function runtime(steps, rows=fixtureRows, options={}) {
  const writes=[], logs=[], calls=[];
  const props = options.props || new Map([
    ['GITHUB_TOKEN','test-token'], ['SHEET_ID','test-sheet'],
    ['ZAMEN_WRITE_ENABLED','true'], ['ZAMEN_APPROVED_SOURCES','{"example.com":"summary"}']
  ]);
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
    Date,
    PropertiesService:{getScriptProperties:()=>({
      getProperty:key=>props.get(key),setProperty:(key,value)=>props.set(key,value)
    })},
    LanguageApp:{translate:(text,from,to)=>{
      assert.equal(from,''); assert.equal(to,'ar');
      calls.push(text);
      return options.translate?.(text) || '';
    }},
    SpreadsheetApp:{openById:()=>({getSpreadsheetTimeZone:()=>options.timeZone || 'UTC',getSheetByName:()=>({getDataRange:()=>({getValues:()=>structuredClone(rows)})})})},
    Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},
      formatDate:(date,timeZone)=>{
        const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
          timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit',
          minute:'2-digit', second:'2-digit', fractionalSecondDigits:3, hourCycle:'h23'
        }).formatToParts(date).map(({type,value})=>[type,value]));
        return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}`;
      },
      computeDigest:(algo,data)=>[...crypto.createHash(algo).update(data).digest()],
      base64Encode:data=>Buffer.from(data,'utf8').toString('base64')},
    console:{log:msg=>logs.push(JSON.parse(msg))}
  });
  class TestDate extends Date {
    static now() { return Date.parse(options.now || '2026-12-12T02:00:00Z'); }
    static [Symbol.hasInstance](value) { return value instanceof Date; }
  }
  sandbox.Date = TestDate;
  vm.runInContext(source,sandbox);
  return {sync:sandbox.syncZamen, preview:sandbox.previewZamenSync, writes, logs, calls, props,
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

test('preview reports additions without evicting existing articles or writing',()=>{
  const rt=runtime(readSteps(Array.from({length:500},(_,i)=>article('id-'+i))));
  const report=rt.preview();
  assert.equal(report.added,1);
  assert.equal(report.evicted,0);
  assert.equal(report.retained,501);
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
  assert.equal(same.logs[0].rejected.duplicate,1);
  assert.equal(same.writes.length,0);
  same.done();
});

test('sports stay excluded and topic evidence routes beyond Politics',()=>{
  const source='ناشر تجريبي', date='2026-12-11';
  const rows=[fixtureRows[0],
    ['ليبيا تسعى لاستضافة كأس الأمم الأفريقية','السياسة',source,date,'حكومتان تتنافسان على الحكم','https://example.com/sport'],
    ['انخفاض أسعار النفط وسط آمال بانتهاء حرب','السياسة',source,date,'الكونغرس يناقش التطورات','https://example.com/economy'],
    ['تحقيق في تسريب بيانات جوازات السفر','السياسة',source,date,'التحقيق يتناول اختراق أنظمة حكومية','https://example.com/cyber'],
    ['البرلمان يناقش تعديلات قانون الانتخابات','أبل',source,date,'ناقش البرلمان تعديل القانون','https://example.com/politics']
  ];
  const rt=runtime([...readSteps([]),[endpoint,'json',200,{},'put']],rows);
  assert.equal(rt.sync().rejected.outside_sections,1);
  const items=JSON.parse(Buffer.from(rt.writes[0].content,'base64')).items;
  assert.deepEqual(items.map(x=>x.category),['الاقتصاد','الأمن السيبراني','السياسة']);
  rt.done();
});

test('FTC routing keeps digital subscriptions and public enforcement in distinct sections',()=>{
  const row = (title,label,url) => [title,label,'FTC','2026-12-10','خلاصة الخبر من الناشر',url];
  const base = 'https://www.ftc.gov/';
  const rows = [fixtureRows[0],
    row('لجنة التجارة الفيدرالية تتخذ إجراءً ضد تطبيق Rocket Money لصعوبة إلغاء الاشتراكات','Digital subscriptions',base+'subscriptions'),
    row('أمر من لجنة التجارة الفيدرالية يحفظ المنافسة في أسواق أطباء شبكية العين','',base+'competition'),
    row('لجنة التجارة الفيدرالية ترفع دعوى لمنع استحواذ شركة على منافستها','السياسة',base+'merger'),
    row('نتائج بطولة كرة القدم','Politics',base+'sport'),
    row('قرد صغير يعيش في حديقة حيوان','Politics',base+'zoo'),
    row('تطبيق جديد للقراءة','التَّقْنِيَّة / تطبيقات',base+'app'),
    row('تقرير جديد عن حماية الحسابات','Cyber-security',base+'security'),
    row('لجنة التجارة الفيدرالية تحقق في تسريب بيانات المستخدمين','Politics',base+'privacy'),
    row('لجنة التجارة الفيدرالية ترفع دعوى','Politics','https://www.ftc.gov.example/merger')
  ];
  const props = runtime([]).props;
  props.set('ZAMEN_APPROVED_SOURCES','{"ftc.gov":"summary"}');
  const wrongHost = runtime(readSteps([]),rows,{props});
  assert.equal(wrongHost.preview().rejected.source,9);
  wrongHost.done();

  props.set('ZAMEN_APPROVED_SOURCES','{"www.ftc.gov":"link"}');
  const rt = runtime([...readSteps([]),[endpoint,'json',200,{},'put']],rows,{props});
  const report = rt.sync();
  assert.equal(report.added,6);
  assert.deepEqual(JSON.parse(JSON.stringify(report.topRejectedHosts)),[['www.ftc.gov.example',1]]);
  assert.equal(report.rejected.outside_sections,2);
  const {items} = JSON.parse(Buffer.from(rt.writes[0].content,'base64'));
  assert.deepEqual(items.map(item=>item.category),[
    'الاشتراكات الرقمية','السياسة','السياسة','التقنية','الأمن السيبراني','الأمن السيبراني'
  ]);
  rt.done();
});

test('editable source approvals gate both new sections before classification',()=>{
  const row = (title,label,summary,url,date='2026-12-11')=>[title,label,'مصدر تجريبي',date,summary,url];
  const rows = [fixtureRows[0],
    row('ارتفاع التضخم وتراجع الناتج المحلي','Economic News','أظهرت البيانات تغير مستويات التضخم','https://markets.example/inflation'),
    row('الرياض توسع شبكة النقل العام','Saudi News','أعلنت البلدية إضافة مسارات جديدة','https://local.example/metro'),
    row('زيادة حركة التجارة هذا الشهر','الاقتصاد / تجارة','أعلن البنك المركزي بيانات جديدة','https://markets.example/trade'),
    row('Riyadh opens new metro stations','Saudi News','افتتحت البلدية محطات جديدة','https://local.example/english'),
    row('الرياض تستضيف محادثات وقف إطلاق النار','الأخبار السعودية','بحث الوفد شروط الاتفاق','https://local.example/talks'),
    row('افتتاح حديقة عامة في القاهرة','Saudi News','افتتحت البلدية الحديقة في مصر','https://local.example/unrelated'),
    row('تراجع أسعار النفط في الأسواق','Economy','تراجع السعر خلال التداول','https://www.bbc.com/news/test'),
    row('افتتاح مراكز صحية في جدة','Saudi News','أعلن المستشفى افتتاح المراكز','https://news.un.org/test'),
    row('أسعار الأسهم السعودية ترتفع','Saudi News','أنهت السوق جلسة التداول','https://local.example/stocks'),
    row('تقرير التضخم في أكتوبر','Economy','نُشرت البيانات الرسمية','https://markets.example/stale','2026-12-01'),
    row('الرياض توسع شبكة النقل العام','Saudi News','أعلنت البلدية إضافة مسارات جديدة','https://local.example/metro?utm_source=feed'),
    row('افتتاح مركز صحي جديد في جدة','Saudi News','أعلنت البلدية افتتاح المركز','https://www.local.example/wrong-subdomain')
  ];
  const props = runtime([]).props;
  props.set('ZAMEN_APPROVED_SOURCES','{"markets.example":"summary"}');
  const initial = runtime(readSteps([]),rows,{props});
  assert.equal(initial.preview().added,2);
  initial.done();

  props.set('ZAMEN_APPROVED_SOURCES','{"markets.example":"summary","LOCAL.EXAMPLE":"summary"}');
  props.set('ZAMEN_TRANSLATION_DAILY_LIMIT','1');
  const updated = runtime([...readSteps([]),[endpoint,'json',200,{},'put']],rows,{props,
    translate:()=> 'الرياض تفتتح محطات مترو جديدة'});
  const report = updated.sync();
  assert.equal(report.added,6);
  assert.deepEqual({...report.rejected},{source:3,date:1,outside_sections:1,duplicate:1});
  const {items} = JSON.parse(Buffer.from(updated.writes[0].content,'base64'));
  assert.deepEqual(items.map(item=>item.category),[
    'الاقتصاد','الأخبار السعودية','الاقتصاد','الأخبار السعودية','السياسة','الاقتصاد'
  ]);
  updated.done();
});

test('reject malformed source approvals before GitHub requests',()=>{
  for (const value of ['{', '[]', 'null', '{"*.example.com":"link"}', '{"https://example.com":"summary"}',
    '{"example.com":"allow"}', '{"example.com":"link","EXAMPLE.com":"summary"}']) {
    const rt = runtime([]);
    rt.props.set('ZAMEN_APPROVED_SOURCES',value);
    assert.throws(rt.preview,/Invalid ZAMEN_APPROVED_SOURCES/);
    rt.done();
  }
});

test('sheet-local calendar cells preserve their day and timestamps retain their freshness',()=>{
  const row = (date,suffix) => [...fixtureRows[1].slice(0,3),date,'خلاصة الخبر','https://example.com/'+suffix];
  const rows = [fixtureRows[0],
    row(new Date('2026-12-12T08:00:00Z'),'day'),
    row(new Date('2026-12-12T17:30:00Z'),'timestamp'),
    row(new Date('2026-12-13T01:00:00Z'),'future'),
    row(new Date('2026-12-05T16:00:00Z'),'expired')
  ];
  const rt = runtime([...readSteps([]),[endpoint,'json',200,{},'put']],rows,
    {timeZone:'America/Los_Angeles',now:'2026-12-12T18:00:00Z'});
  assert.equal(rt.sync().rejected.date,2);
  const {items} = JSON.parse(Buffer.from(rt.writes[0].content,'base64'));
  assert.deepEqual(items.map(item=>item.published_at),['2026-12-12T17:30:00.000Z','2026-12-12']);
  rt.done();
});

test('preserve legacy IDs across tracking variants and skip disallowed or stale rows',()=>{
  const row=fixtureRows[1], url=row[5];
  const old={...article('legacy'),article_url:url+'?utm_source=old'};
  const rows=[fixtureRows[0],[...row.slice(0,5),url+'?fbclid=new'],
    [...row.slice(0,5),'https://unapproved.example/story'],
    [row[0],row[1],row[2],'2026-11-01',row[4],url+'/old'],
    [row[0],row[1],row[2],'2026-12-32',row[4],url+'/invalid']];
  const rt=runtime(readSteps([old]),rows);
  assert.deepEqual({...rt.sync().rejected},{source:1,date:2,duplicate:1});
  assert.equal(rt.writes.length,0);
  rt.done();
});

test('Arabic translation is opt-in, bounded and source-preserving',()=>{
  const title='Apple unveils iPad display', summary='Apple announced a display for iPad.';
  const rows=[fixtureRows[0],[title,'السياسة','Publisher','2026-12-11',summary,'https://example.com/ipad']];
  const off=runtime(readSteps([]),rows);
  assert.equal(off.sync().rejected.language_pending,1);
  assert.deepEqual(off.calls,[]);
  off.done();
  const props=off.props;
  props.set('ZAMEN_TRANSLATION_DAILY_LIMIT','2');
  const preview=runtime(readSteps([]),rows,{props});
  assert.equal(preview.preview().rejected.language_pending,1);
  assert.deepEqual(preview.calls,[]);
  assert.equal(props.has('ZAMEN_TRANSLATION_USAGE'),false);
  preview.done();
  const run=runtime([...readSteps([]),[endpoint,'json',200,{},'put']],rows,{props,
    translate:text=>text===title?'أبل تكشف عن شاشة للآيباد':'أعلنت أبل عن شاشة للآيباد.'});
  assert.equal(run.sync().added,1);
  assert.deepEqual(run.calls,[title,summary]);
  const [item]=JSON.parse(Buffer.from(run.writes[0].content,'base64')).items;
  assert.equal(item.category,'أبل');
  assert.equal(item.title_ar,'أبل تكشف عن شاشة للآيباد');
  assert.equal(item.summary_ar,'أعلنت أبل عن شاشة للآيباد.');
  assert.equal(item.source,'Publisher');
  assert.equal(item.article_url,'https://example.com/ipad');
  run.done();
  const next=runtime(readSteps([]),rows,{props});
  assert.equal(next.sync().rejected.language_pending,1);
  assert.deepEqual(next.calls,[]);
  next.done();
});

test('link-only approval never sends publisher text for translation or republishes the summary',()=>{
  const rows=[fixtureRows[0],fixtureRows[1]];
  const setup=runtime([]);
  setup.props.set('ZAMEN_APPROVED_SOURCES','{"example.com":"link"}');
  const rt=runtime([...readSteps([]),[endpoint,'json',200,{},'put']],rows,{props:setup.props});
  assert.equal(rt.sync().added,1);
  const [item]=JSON.parse(Buffer.from(rt.writes[0].content,'base64')).items;
  assert.equal(item.content_basis,'source_link');
  assert.equal(item.summary_ar,'اقرأ الخبر لدى المصدر الأصلي.');
  assert.deepEqual(rt.calls,[]);
  rt.done();
});

test('live writer is disabled until explicitly configured',()=>{
  const setup=runtime([]);
  setup.props.delete('ZAMEN_WRITE_ENABLED');
  const rt=runtime([],fixtureRows,{props:setup.props});
  assert.throws(rt.sync,/ZAMEN_WRITE_ENABLED/);
  rt.done();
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
