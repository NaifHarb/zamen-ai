const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium, webkit, devices} = require('playwright');

const root = path.resolve(__dirname, '..');
const summary = 'ناقش البرلمان مشروع القانون خلال جلسته وراجع الأعضاء أثر التغييرات المقترحة. '.repeat(11);
const titles = [
  'البرلمان يناقش مشروع القانون في جلسة علنية', 'مباحثات جديدة حول مستقبل النقل العام',
  'تقرير يرصد تطور البحث في الذكاء الاصطناعي', 'الحكومة تعرض خطتها لدعم المشاريع المحلية',
  'أبل توسّع خيارات القراءة على الأجهزة اللوحية', 'مراجعة معايير حماية البيانات',
  'البرلمان يناقش مشروع القانون في جلسة علنية', 'تحديثات جديدة لخدمات الاشتراك الرقمي'
];
const base = titles.map((title_ar, index) => ({
  id: String(index + 1), title_ar,
  summary_ar: index === 2 ? 'راجع التقرير تطور البحث في الذكاء الاصطناعي.' : summary,
  ...(index === 2 ? {content_basis:'approved_summary'} : {}),
  source: 'مصدر تجريبي', category: index === 2 ? 'الذكاء الاصطناعي' : 'السياسة',
  article_url: 'https://publisher.example/story/' + (index + 1),
  published_at: new Date(Date.now() - (index + 1) * 60000).toISOString(),
}));
const duplicate = {...base[0], id: 'legacy-variant', article_url: base[0].article_url + '?utm_source=feed'};
const itemWithMarkup = {...base[7], title_ar: 'خبر تجريبي لاختبار عرض النص كما ورد <img src=x onerror=alert(1)>',
  article_url: 'javascript:alert(1)'};
const english = {...base[7], id:'legacy-english', title_ar:'Apple announces another technology update',
  article_url:'https://publisher.example/english'};
const dataset = (version = 1, preview = false) => ({
  updated_at: new Date().toISOString(),
  items: [{...base[0], title_ar: version === 2 ? 'البرلمان ينشر تحديثاً جديداً' : base[0].title_ar},
    ...base.slice(1, 7), preview ? base[7] : itemWithMarkup, duplicate, ...(preview ? [] : [english])],
});
const mime = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css',
  '.json':'application/json', '.png':'image/png', '.woff2':'font/woff2',
  '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml'};

function createServer(preview = false) {
  const state = {version: 1, failed: false};
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    response.setHeader('Cache-Control', 'no-cache');
    if (preview) {
      response.setHeader('Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'");
    }
    if (pathname.startsWith('/data/')) {
      response.setHeader('Content-Type', mime['.json']);
      if (state.failed && pathname === '/data/sheets-news.json') {
        response.end('{"items":[null]}');
      } else if (pathname === '/data/sheets-news.json') {
        response.end(JSON.stringify(dataset(state.version, preview)));
      } else {
        response.end(pathname === '/data/news.json' ? '{"items":[]}' : '{}');
      }
      return;
    }
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!/^(?:index\.html|styles\.css|app\.js|sw\.js|icon(?:-\d+)?\.(?:png|svg)|manifest\.webmanifest|fonts\/[a-z-]+\.woff2)$/.test(file)) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader('Content-Type', mime[path.extname(file)]);
    let body = fs.readFileSync(path.join(root, file));
    if (file === 'sw.js' && state.version === 1) body = body.toString().replace('zamen-v22', 'zamen-v19');
    response.end(body);
  });
  return {server, state};
}

async function test() {
  const {server, state} = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const useWebKit = process.env.ZAMEN_BROWSER === 'webkit';
  const browser = useWebKit ? await webkit.launch() :
    await chromium.launch({executablePath: process.env.ZAMEN_CHROMIUM_PATH || '/usr/bin/chromium'});
  try {
    const axe = require.resolve('axe-core/axe.min.js');
    for (const [width, height] of [[320,700], [390,844], [820,1180], [1180,820], [1440,900]]) {
      for (const colorScheme of ['light', 'dark']) {
        const profile = {
          320: 'iPhone SE', 390: 'iPhone 13', 820: 'iPad Air', 1180: 'iPad Air landscape', 1440: 'Desktop Safari'
        }[width];
        const context = await browser.newContext({
          ...(useWebKit ? devices[profile] : {}), viewport: {width, height}, colorScheme, serviceWorkers: 'block'
        });
        await context.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin);
        await page.locator('.featured .story-link').waitFor();
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
        assert.equal(await page.locator('html').evaluate(node => node.classList.contains('dark')), colorScheme === 'dark');
        assert.equal(await page.locator('#news article.story').count(), 8);
        assert.equal(await page.locator('.private-highlights h2').textContent(), 'مختارات');
        assert.equal(await page.locator('#news [data-story-id="legacy-english"]').count(), 0);
        const manifest = await (await page.request.get(origin + '/manifest.webmanifest')).json();
        assert.equal(manifest.name, 'زامن');
        assert.deepEqual(await page.locator('.unified-feed .story').evaluateAll(nodes => nodes.map(node => Number(node.dataset.storyId))),
          (await page.locator('.unified-feed .story').evaluateAll(nodes => nodes.map(node => Number(node.dataset.storyId)))).sort((a, b) => a - b));
        assert.equal(await page.locator('#news img[src="x"]').count(), 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.addScriptTag({path: axe});
        assert.deepEqual(await page.evaluate(async () => (await axe.run({
          runOnly: {type:'tag', values:['wcag2a','wcag2aa','wcag21aa']}
        })).violations.map(({id,nodes}) => [id, nodes.map(node => node.target)])), []);
        if (width === 820) {
          await page.keyboard.press('Tab');
          assert.equal(await page.evaluate(() => document.activeElement.textContent), 'انتقل إلى المحتوى');
          await page.keyboard.press('Enter');
          assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
          await page.locator('.private-sections').getByRole('link', {name:'الذكاء الاصطناعي', exact:true}).click();
          await page.getByRole('heading', {name:'الذكاء الاصطناعي', exact:true}).waitFor();
          assert.equal(await page.locator('#news .story').count(), 1);
          await page.goto(origin);
          await page.locator('.featured .story-link').waitFor();
          await page.locator('#searchToggle').click();
          await page.locator('#search').fill('مباحثات');
          await page.locator('#searchPanel').evaluate(form => form.requestSubmit());
          await page.getByRole('heading', {name:'نتائج البحث'}).waitFor();
          assert.equal(await page.locator('#news .story').count(), 1);
          await page.locator('.story-link').first().click();
          await page.locator('.reader h1').waitFor();
          await page.locator('.reader-toolbar .bookmark').click();
          await page.reload();
          await page.locator('.reader h1').waitFor();
          assert.equal(await page.locator('.reader-toolbar .bookmark').getAttribute('aria-pressed'), 'true');
          await page.locator('.back').click();
          await page.getByRole('heading', {name:'نتائج البحث'}).waitFor();
          assert.equal(await page.locator('#search').inputValue(), 'مباحثات');
          await page.goto(origin + '/?article=8');
          await page.locator('.reader h1').waitFor();
          assert.equal(await page.locator('.reader a[href^="javascript:"]').count(), 0);
          await page.setViewportSize({width:390,height:844});
          await page.evaluate(() => {document.documentElement.style.fontSize = '200%';});
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        }
        assert.deepEqual(errors, []);
        console.log(width, colorScheme, 'RTL, layout, dedup, latest order, axe');
        await context.close();
      }
    }

    const context = await browser.newContext({viewport:{width:820,height:1180}});
    const page = await context.newPage();
    await page.addInitScript(() => {
      if (!localStorage.getItem('zamen-fav')) localStorage.setItem('zamen-fav', JSON.stringify([1, 'legacy-variant']));
    });
    await page.goto(origin + '/?category=' + encodeURIComponent('المحفوظات'));
    await page.locator('#news [data-story-id="legacy-variant"]').waitFor();
    assert.equal(await page.locator('#news .story').count(), 2);
    await page.goto(origin + '/?article=legacy-variant');
    await page.locator('.reader h1').waitFor();
    assert.equal(await page.locator('.reader-toolbar .bookmark').getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    assert.equal(await page.evaluate(() => caches.has('zamen-v19')), true);
    state.version = 2;
    await page.goto(origin);
    await page.getByRole('heading', {name: 'البرلمان ينشر تحديثاً جديداً'}).first().waitFor();
    await page.waitForFunction(async () => await caches.has('zamen-v22') && !(await caches.has('zamen-v19')));
    state.failed = true;
    await page.reload();
    await page.getByRole('heading', {name: 'البرلمان ينشر تحديثاً جديداً'}).first().waitFor();
    await page.getByText('تعذّر تحديث بعض الأخبار. تُعرض النسخة المحفوظة.', {exact:true}).waitFor();
    console.log('Legacy saved IDs, direct links, service-worker upgrade, malformed refresh fallback');
    await context.close();

    const sectionPage = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    const economy = {...base[2], id:'economy', category:'الاقتصاد',
      title_ar:'ارتفاع التضخم وتراجع الناتج المحلي', article_url:'https://publisher.example/economy'};
    const saudi = {...base[2], id:'saudi', category:'الأخبار السعودية',
      title_ar:'الرياض توسع شبكة النقل العام', article_url:'https://publisher.example/saudi'};
    const expired = {...saudi, id:'expired', article_url:'https://publisher.example/expired',
      published_at:new Date(Date.now() - 8 * 86400000).toISOString()};
    await sectionPage.route('**/data/sheets-news.json', route => route.fulfill({json:{
      items:[...base,economy,saudi,expired], updated_at:new Date().toISOString()
    }}));
    for (const [story, alias, keyword] of [[economy,'Economy','التضخم'],[saudi,'Saudi News','النقل']]) {
      await sectionPage.goto(origin);
      await sectionPage.locator('#bottom').getByRole('button', {name:'الأقسام', exact:true}).click();
      await sectionPage.locator('#sectionsNav').getByRole('link', {name:story.category, exact:true}).click();
      await sectionPage.getByRole('heading', {name:story.category, exact:true}).waitFor();
      assert.deepEqual(await sectionPage.locator('#news .story').evaluateAll(cards=>cards.map(card=>card.dataset.storyId)),[story.id]);
      assert.equal(await sectionPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
      await sectionPage.goto(origin + '/?category=' + encodeURIComponent(alias) + '&q=' + encodeURIComponent(keyword));
      await sectionPage.getByRole('heading', {name:'نتائج البحث'}).waitFor();
      assert.deepEqual(await sectionPage.locator('#news .story').evaluateAll(cards=>cards.map(card=>card.dataset.storyId)),[story.id]);
      await sectionPage.locator('#news .story-link').click();
      await sectionPage.getByRole('heading', {name:story.title_ar, exact:true}).waitFor();
    }
    await sectionPage.goto(origin + '/?article=expired');
    await sectionPage.getByRole('heading', {name:expired.title_ar, exact:true}).waitFor();
    await sectionPage.close();
    console.log('Economy and Saudi sections, mobile drawer, bilingual filters, search scope, expiry and direct links');

    const stale = await browser.newPage({serviceWorkers:'block'});
    await stale.clock.setFixedTime(Date.now() + 3 * 3600000);
    state.failed = false;
    await stale.goto(origin);
    await stale.getByText('أحدث خبر مضى عليه أكثر من ساعتين.', {exact:true}).waitFor();
    await stale.route('**/data/news.json', route => route.abort());
    await stale.reload();
    await stale.getByText('بعض الأخبار غير متاحة الآن.', {exact:true}).waitFor();
    await stale.route('**/data/sheets-news.json', route => route.abort());
    await stale.reload();
    await stale.getByRole('button', {name:'إعادة المحاولة'}).waitFor();
    console.log('Stale timestamp, partial dataset failure, total dataset failure');
    await stale.close();
  } finally {
    await browser.close();
    server.close();
  }
}

if (process.argv.includes('--preview')) {
  const {server, state} = createServer(true);
  state.version = 2;
  server.listen(3000, '0.0.0.0');
} else {
  test().catch(error => {console.error(error); process.exitCode = 1;});
}
