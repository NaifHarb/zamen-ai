'use strict';

const $ = id => document.getElementById(id);
const root = document.documentElement;
const params = new URLSearchParams(location.search);
const articleId = params.get('article');
const categories = [
  ['الرئيسية', 'home'], ['السياسة', 'globe'], ['الذكاء الاصطناعي', 'spark'],
  ['التقنية', 'cpu'], ['أبل', 'device'], ['الأمن السيبراني', 'shield'],
  ['تحديثات ChatGPT', 'chat'], ['الاشتراكات الرقمية', 'layers'],
  ['الاقتصاد', 'layers'], ['الأخبار السعودية', 'globe'], ['المحفوظات', 'bookmark']
];
const home = categories[0][0];
const homeLabel = 'الأخبار';
const saved = categories.at(-1)[0];
const icons = {
  home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18"/>',
  spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  device: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',
  shield: '<path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10z"/><path d="m9 12 2 2 4-4"/>',
  chat: '<path d="M20 3H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3l5 4v-4h8a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM7 8h10M7 12h7"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  bookmark: '<path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  moon: '<path d="M20.9 13.3A9 9 0 0 1 10.7 3.1 9 9 0 1 0 20.9 13.3z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  share: '<path d="M12 16V3m-4 4 4-4 4 4M5 12v8h14v-8"/>',
  external: '<path d="M13 5h6v6m0-6-9 9m7 0v5H5V7h5"/>'
};

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function icon(name) {
  const template = document.createElement('template');
  template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${icons[name]}</svg>`;
  return template.content.firstElementChild;
}

function link(label, href, className = '', glyph) {
  const a = element('a', label, className);
  a.href = href;
  if (glyph) a.prepend(icon(glyph));
  return a;
}

function button(label, glyph, className = '') {
  const b = element('button', glyph ? '' : label, className);
  b.type = 'button';
  if (glyph) {
    b.setAttribute('aria-label', label);
    b.append(icon(glyph));
  }
  return b;
}

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch {}
}

function safe(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

// Editorial gate: keep rejected records accessible via saved items and direct links.
function wordCount(value) {
  return (String(value || '').match(/[\p{L}\p{N}]+/gu) || []).length;
}
function rssUrgent(story) {
  const title = String(story.original_title || '');
  const age = Date.now() - publicationTime(story.published_at);
  return story.rss_category === 'السياسة' && /^(?:breaking(?: news)?\b|عاجل(?:\s|:|：|\|))/iu.test(title.trim()) &&
    !isDateOnly(story.published_at) && age >= 0 && age <= 6 * 3600000 && wordCount(story.excerpt) >= 35 && wordCount(story.summary_ar) >= 35;
}
function mostlyArabic(value) {
  const text = String(value || '');
  const arabic = (text.match(/(?=\p{L})\p{Script=Arabic}/gu) || []).length;
  return arabic >= 3 && arabic >= (text.match(/\p{Script=Latin}/gu) || []).length;
}

function isDiscoverable(story) {
  if (!mostlyArabic(story.title_ar) || !mostlyArabic(story.summary_ar || story.detailed_ar)) return false;
  if (!Object.hasOwn(story, 'rss_category')) {
    if (['approved_summary', 'source_link'].includes(story.content_basis)) {
      const published = publicationTime(story.published_at);
      return Number.isFinite(published) && published <= Date.now() + 5 * 60000 &&
        Date.now() - published <= 7 * 86400000 && safe(story.article_url) &&
        categories.slice(1, -1).some(([name]) => name === story.category);
    }
    return wordCount(story.summary_ar || story.detailed_ar) >= 80;
  }
  if (story.rss_category !== 'السياسة') return false;
  return rssUrgent(story) || (wordCount(story.excerpt) >= 120 &&
    wordCount(story.detailed_ar || story.summary_ar) >= 150);
}

const sectionAliases = new Map([
  ...['الاقتصاد', 'اقتصاد', 'اقتصاد واعمال', 'economy', 'economic news', 'business', 'markets', 'finance']
    .map(name => [name, 'الاقتصاد']),
  ...['الاخبار السعودية', 'السعودية', 'اخبار السعودية', 'اخبار سعودية', 'saudi arabia', 'saudi news', 'saudi arabian news']
    .map(name => [name, 'الأخبار السعودية'])
]);

function group(story) {
  if (Object.hasOwn(story, 'rss_category')) return story.rss_category || 'من الأرشيف';
  const name = story.category || 'أخرى';
  const label = normalize(name.split(/[/|]/, 1)[0]).trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  if (sectionAliases.has(label)) return sectionAliases.get(label);
  if (/سياس/.test(name)) return 'السياسة';
  if (/اشتراك|عروض/.test(name)) return 'الاشتراكات الرقمية';
  if (/ChatGPT/i.test(name)) return 'تحديثات ChatGPT';
  if (/أبل|آبل|Apple/i.test(name)) return 'أبل';
  if (/سيبران/.test(name)) return 'الأمن السيبراني';
  if (/ذكاء/.test(name)) return 'الذكاء الاصطناعي';
  if (/تقني/.test(name)) return 'التقنية';
  return name;
}

function categoryAlias(name) {
  if (!name || name === 'الكل') return home;
  if (name === 'المفضلة') return saved;
  if (name === 'الذكاء الاصطناعي والتقنية') return 'الذكاء الاصطناعي';
  return group({category: name});
}

const number = new Intl.NumberFormat('ar-SA');
const dateOptions = {calendar: 'gregory', numberingSystem: 'latn', timeZone: 'Asia/Riyadh'};
const shortDate = new Intl.DateTimeFormat('ar-SA', {...dateOptions, day: 'numeric', month: 'short', year: 'numeric'});
const longDate = new Intl.DateTimeFormat('ar-SA', {...dateOptions, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'});
const clock = new Intl.DateTimeFormat('ar-SA', {...dateOptions, hour: 'numeric', minute: '2-digit'});

function isDateOnly(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function publicationTime(value) {
  return Date.parse(isDateOnly(value) ? value + 'T00:00:00+03:00' : value);
}

function time(value, format = shortDate) {
  const date = new Date(typeof value === 'number' ? value : publicationTime(value));
  if (!Number.isFinite(+date)) return null;
  const node = element('time', format.format(date));
  node.dateTime = isDateOnly(value) ? value : date.toISOString();
  return node;
}

const currentDay = time(Date.now(), longDate);
$('today').replaceWith(currentDay);
const favorites = read('zamen-fav', []);
const fav = new Set(Array.isArray(favorites) ? favorites.map(String) : []);
const sizes = [17, 19, 23];
let readingSize = read('zamen-size', 19);
if (!sizes.includes(readingSize)) readingSize = 19;
let items = [];
let images = {};
let imageMapReady = false;
let licensed = {};
let category = categoryAlias(params.get('category'));
let query = params.get('q') || '';
let loaded = false;
let editionStamp = "";
let sidebarOpen;
const compact = matchMedia('(max-width: 649px)');
let sidebarClosed = read('zamen-sidebar-closed', false) === true;
let sectionOpener;

function route({section = home, q = '', article = ''} = {}) {
  const next = new URLSearchParams();
  if (article) next.set('article', article);
  if (section !== home) next.set('category', section);
  if (q) next.set('q', q);
  const search = next.toString();
  return search ? '?' + search : './';
}

function wideNavigation() {
  return !articleId && getComputedStyle($('sidebar')).getPropertyValue('--wide-navigation').trim() === '1';
}

function syncNavigation() {
  const wide = wideNavigation();
  sidebarOpen = wide && !sidebarClosed;
  $('sidebar').classList.toggle('is-collapsed', sidebarClosed);
  const toggle = $('sidebarToggle');
  toggle.setAttribute('aria-controls', wide ? 'sidebar' : 'sections');
  toggle.setAttribute('aria-label', wide && sidebarOpen ? 'طي قائمة الأقسام' : 'كل الأقسام');
  toggle.setAttribute('aria-expanded', String(wide ? sidebarOpen : $('sections').open));
  if (wide) toggle.removeAttribute('aria-haspopup');
  else toggle.setAttribute('aria-haspopup', 'dialog');
}

function openSections(opener) {
  sectionOpener = opener;
  $('sections').showModal();
  opener.setAttribute('aria-expanded', 'true');
}

$('sections').addEventListener('close', () => {
  sectionOpener?.setAttribute('aria-expanded', 'false');
  if (sectionOpener?.getClientRects().length) sectionOpener.focus();
  else ($('sidebarToggle').getClientRects().length ? $('sidebarToggle') : $('main')).focus();
});

function syncTheme() {
  const dark = root.classList.contains('dark');
  $('theme').replaceChildren(icon(dark ? 'sun' : 'moon'));
  $('theme').setAttribute('aria-pressed', String(dark));
  document.querySelector('meta[name="theme-color"]').content = dark ? '#100e0e' : '#221e1c';
}

function toggleTheme() {
  save('zamen-dark', root.classList.toggle('dark'));
  syncTheme();
}

function announce(text) {
  $('status').textContent = text;
}

function openSearch(open, focus = true) {
  $('searchPanel').hidden = !open;
  $('searchToggle').setAttribute('aria-expanded', String(open));
  $('bottom').querySelector('[aria-controls=searchPanel]')?.setAttribute('aria-expanded', String(open));
  if (open && focus) $('search').focus();
}

function searchToggle() {
  if (articleId) {
    location.href = route({section: category, q: query}) + '#searchPanel';
    return;
  }
  openSearch($('searchPanel').hidden);
}

$('theme').onclick = toggleTheme;
$('searchToggle').append(icon('search'));
$('searchToggle').onclick = searchToggle;
$('sidebarToggle').append(icon('menu'));
$('sidebarToggle').onclick = () => {
  if (!wideNavigation()) {
    openSections($('sidebarToggle'));
    return;
  }
  sidebarClosed = !sidebarClosed;
  save('zamen-sidebar-closed', sidebarClosed);
  syncNavigation();
};
new ResizeObserver(syncNavigation).observe(document.querySelector('.layout'));
syncNavigation();
syncTheme();
root.style.setProperty('--reading-size', readingSize / 16 + 'rem');

function navLink(name, glyph, className) {
  const a = link(name === home ? homeLabel : name, route({section: name}), className, glyph);
  if (category === name) a.setAttribute('aria-current', articleId ? 'location' : 'page');
  return a;
}

function sectionsButton(className, label) {
  const control = element('button', '', className);
  control.type = 'button';
  control.append(icon('menu'), document.createTextNode(label));
  control.setAttribute('aria-haspopup', 'dialog');
  control.setAttribute('aria-controls', 'sections');
  control.setAttribute('aria-expanded', 'false');
  control.onclick = () => openSections(control);
  return control;
}

let navigationSignature;

function renderNav() {
  const known = new Set(categories.map(([name]) => name));
  const extra = [...new Set(items.filter(isDiscoverable).map(group))].filter(name => !known.has(name));
  const signature = JSON.stringify(extra);
  if (signature === navigationSignature) return;
  navigationSignature = signature;
  const sections = [...categories.slice(0, -1), ...extra.map(name => [name, 'layers']), categories.at(-1)];
  $('nav').replaceChildren(...[sections[0], sections.at(-1), ...sections.slice(1, -1)].map(([name, glyph]) => navLink(name, glyph, 'nav-link')));
  $('sectionsNav').replaceChildren(...sections.map(([name, glyph]) => navLink(name, glyph, 'nav-link')));
  const shortcuts = [sections[0], sections[1], sections[2], sections[3], sections.at(-1)];
  $('quickNav').replaceChildren(...shortcuts.map(([name, glyph]) => navLink(name, glyph, 'nav-link')),
    sectionsButton('nav-link', 'كل الأقسام'));
  const search = element('button', '', 'tab');
  search.type = 'button';
  search.append(icon('search'), document.createTextNode('البحث'));
  search.setAttribute('aria-controls', 'searchPanel');
  search.setAttribute('aria-expanded', String(!$('searchPanel').hidden));
  search.onclick = searchToggle;
  $('bottom').replaceChildren(navLink(home, 'home', 'tab'), sectionsButton('tab', 'الأقسام'), search, navLink(saved, 'bookmark', 'tab'));
}

$('search').value = query;
if (!articleId && (params.has('search') || query || location.hash === '#searchPanel')) {
  openSearch(true, params.has('search') || location.hash === '#searchPanel');
}
renderNav();

function updateSearch() {
  query = $('search').value.trim();
  history.replaceState(history.state, '', route({section: category, q: query}));
  if (loaded) renderFeed();
}

let searchTimer;
$('search').oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(updateSearch, 130);
};
$('searchPanel').onsubmit = event => {
  event.preventDefault();
  clearTimeout(searchTimer);
  updateSearch();
};
$('search').onkeydown = event => {
  if (event.key !== 'Escape') return;
  openSearch(false);
  const mobileSearch = $('bottom').querySelector('[aria-controls="searchPanel"]');
  (compact.matches && mobileSearch?.getClientRects().length ? mobileSearch : $('searchToggle')).focus();
};

const title = story => story.title_ar || story.original_title || 'خبر';
const articleURL = story => route({article: String(story.id), section: category, q: query});
function normalize(value) {
  return value.toLowerCase().normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا');
}

function filtered() {
  const needle = normalize(query);
  const matching = items.filter(story => {
    const inSection = category === saved ? fav.has(String(story.id)) :
      isDiscoverable(story) && (category === home || group(story) === category);
    return inSection && (!needle || normalize([story.title_ar, story.original_title, story.summary_ar, story.excerpt, story.source].join(' ')).includes(needle));
  });
  // Saved records keep their original IDs, including previously saved URL variants.
  if (category === saved) return matching;
  const seen = new Set();
  return matching.filter(story => {
    const key = sameStoryKey(story);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}


// Original procedural editorial illustrations: five stable compositions per topic.
const artPalettes = {
 'السياسة':['#c71e32','#211f20','#f5e8d4',0],
 'الذكاء الاصطناعي':['#6746a8','#191723','#e6dcf5',1],
 'الأمن السيبراني':['#a91d32','#171717','#e8ddc8',2],
 'التقنية':['#245b91','#19232e','#dce7ef',3],
 'أبل':['#777b82','#222222','#f2efe9',4],
 'تحديثات ChatGPT':['#19876d','#172b27','#e1ede5',1],
 'الاشتراكات الرقمية':['#b38a39','#25211b','#f5e8cd',5]
};
function editorialArt(story) {
 const [accent,ink,paper,kind] = artPalettes[group(story)] || artPalettes['التقنية'];
 let hash=2166136261;
 for(const ch of String(story.id)) hash=Math.imul(hash^ch.charCodeAt(0),16777619)>>>0;
 const v=hash%5, x=280+v*40, y=155+(v%3)*30;
 const motifs=[
 '<circle r="94" fill="none" stroke="P" stroke-width="12"/><ellipse rx="44" ry="94" fill="none" stroke="P" stroke-width="7"/><path d="M-90 0H90 M-75 -48H75 M-75 48H75" stroke="P" stroke-width="7"/>',
 '<path d="M-80 55L-65 -45 0 -90 72 -40 85 50 0 90Z" fill="none" stroke="P" stroke-width="10"/><path d="M-65 -45L85 50 M72 -40L-80 55 M0 -90V90" stroke="P" stroke-width="6"/><circle r="23" fill="P"/>',
 '<path d="M0 -95L83 -60 68 38 0 94 -68 38 -83 -60Z" fill="P"/><rect x="-36" y="-8" width="72" height="60" rx="6" fill="I"/><path d="M-23 -8V-32A23 23 0 0 1 23 -32V-8" fill="none" stroke="I" stroke-width="12"/>',
 '<rect x="-65" y="-65" width="130" height="130" fill="P"/><rect x="-40" y="-40" width="80" height="80" fill="I"/><path d="M-45 -95V-65 M0 -95V-65 M45 -95V-65 M-45 65V95 M0 65V95 M45 65V95 M-95 -45H-65 M-95 0H-65 M-95 45H-65 M65 -45H95 M65 0H95 M65 45H95" stroke="P" stroke-width="10"/>',
 '<rect x="-53" y="-96" width="106" height="192" rx="19" fill="P"/><rect x="-43" y="-84" width="86" height="168" rx="12" fill="I"/><circle cy="-73" r="5" fill="P"/><path d="M-30 50L30 -45" stroke="P" stroke-width="8"/>',
 '<rect x="-95" y="-60" width="190" height="120" rx="12" fill="P"/><path d="M-95 -25H95" stroke="I" stroke-width="18"/><circle cx="55" cy="27" r="16" fill="I"/><path d="M-70 30H-15" stroke="I" stroke-width="9"/>'
 ];
 const motif=motifs[kind].replaceAll('P',paper).replaceAll('I',ink);
 const buildings=Array.from({length:9},(_,i)=>{const h=65+((hash>>>((i%7)*4))%120);return '<path d="M'+(i*82)+' 400v-'+h+'h55v'+h+'Z" fill="'+(i%2?paper:ink)+'"/>';}).join('');
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 400"><defs><pattern id="dots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="'+ink+'"/></pattern></defs><rect width="720" height="400" fill="'+accent+'"/><path d="M0 0H'+(180+v*35)+'L720 400H480Z" fill="'+paper+'"/><path d="M0 400L720 '+(40+v*25)+'V400Z" fill="'+ink+'"/><circle cx="'+x+'" cy="'+y+'" r="128" fill="'+ink+'"/><g transform="translate('+x+' '+y+') rotate('+((v-2)*8)+')">'+motif+'</g>'+buildings+'<rect width="720" height="400" fill="url(#dots)" opacity=".13"/></svg>';
 return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}

function imageCandidates(story, thumbnail) {
  const mapped = images[story.id];
  const choices = thumbnail ? [story.thumbnail_url, mapped?.thumbnail_url] : [];
  choices.push(story.image_url, story.image, mapped?.url || mapped);
  return [...new Set(choices.map(safe).filter(Boolean))];
}

function responsiveImage(source) {
  const url = new URL(source);
  if (url.hostname !== 'ichef.bbci.co.uk') return null;

  // These BBC paths refer to the same media ID in the source's resized endpoint.
  const match = url.pathname.match(/^\/(?:news\/\d+\/branded_arabic|ace\/branded_news\/\d+\/cpsprodpb)\/([a-z0-9]+\/live\/[a-z0-9.-]+)$/i);
  if (!match) return null;
  return [240, 320, 480, 640, 800, 1024].map(width =>
    url.origin + '/news/' + width + '/cpsprodpb/' + match[1] + ' ' + width + 'w'
  ).join(', ');
}

const mediaUpdates = new Set();

function media(story, {priority = false, reader = false} = {}) {
  const frame = element('div', '', 'media');
  const mark = element('div', '', 'mark');
  mark.setAttribute('aria-hidden', 'true');
  const photo = element('img', '', 'photo');
  const alt = story.image_alt;
  photo.alt = typeof alt === 'string' ? alt.trim() : '';
  photo.loading = priority ? 'eager' : 'lazy';
  photo.fetchPriority = priority ? 'high' : 'auto';
  photo.decoding = 'async';
  photo.referrerPolicy = 'no-referrer';
  photo.classList.add('is-pending');
  frame.append(mark, photo);
  if (priority) frame.classList.add('priority-media');
  const position = story.image_focal_point;
  if (Number.isFinite(position?.x) && Number.isFinite(position?.y) &&
      [position.x, position.y].every(value => value >= 0 && value <= 100)) {
    photo.style.objectPosition = position.x + '% ' + position.y + '%';
  }
  photo.sizes = reader ? '(min-width: 850px) 768px, 92vw' : priority ?
    '(min-width: 1180px) 48vw, (min-width: 760px) 56vw, 92vw' :
    '(min-width: 1250px) 310px, (min-width: 650px) 37vw, 110px';
  const attempted = new Set();
  let source;
  function tryImage() {
    const next = imageCandidates(story, !priority && !reader).find(candidate => !attempted.has(candidate));
    if (!next && imageMapReady && !attempted.has('editorial')) {
      attempted.add('editorial');
      source = editorialArt(story);
      frame.classList.remove('is-unavailable');
      frame.classList.add('is-editorial');
      photo.alt = 'رسم توضيحي رمزي — ليس صورة للحدث';
      photo.removeAttribute('srcset');
      photo.src = source;
      mark.textContent = 'رسم توضيحي';
      mark.removeAttribute('aria-hidden');
      mark.hidden = false;
      return;
    }
    if (!next) {
      source = '';
      photo.classList.add('is-pending');
      frame.classList.toggle('is-unavailable', imageMapReady);
      mark.textContent = imageMapReady ? 'الصورة غير متاحة' : '';
      mark.hidden = false;
      return;
    }
    frame.classList.remove('is-unavailable');
    attempted.add(next);
    source = next;
    mark.hidden = true;
    const variants = responsiveImage(source);
    if (variants) photo.srcset = variants;
    else photo.removeAttribute('srcset');
    photo.src = source;
  }
  photo.addEventListener('load', () => {
    if (source && photo.naturalWidth) {
      mark.hidden = !frame.classList.contains('is-editorial');
      photo.classList.remove('is-pending');
    }
  });
  photo.addEventListener('error', () => {
    if (photo.hasAttribute('srcset')) photo.removeAttribute('srcset');
    else tryImage();
  });
  tryImage();
  // Only known image candidates reserve a full reader image before auxiliary
  // data arrives. The feed always reserves its frame to avoid layout shifts.
  if (reader && !source && imageMapReady) return null;
  mediaUpdates.add(() => {
    if (frame.isConnected && !source) tryImage();
  });
  return frame;
}

function syncBookmark(b, id) {
  b.setAttribute('aria-pressed', String(fav.has(id)));
  b.title = fav.has(id) ? 'إلغاء الحفظ' : 'حفظ الخبر';
}

function bookmark(story) {
  const id = String(story.id);
  const b = button('حفظ الخبر', 'bookmark', 'icon-button bookmark');
  b.dataset.bookmark = id;
  syncBookmark(b, id);
  b.onclick = () => {
    if (fav.has(id)) fav.delete(id);
    else fav.add(id);
    save('zamen-fav', [...fav]);
    document.querySelectorAll('[data-bookmark]').forEach(control => {
      if (control.dataset.bookmark === id) syncBookmark(control, id);
    });
    if (category === saved && !articleId) {
      const controls = [...$('news').querySelectorAll('[data-bookmark]')];
      const index = controls.indexOf(b);
      renderFeed(false);
      const remaining = $('news').querySelectorAll('[data-bookmark]');
      (remaining[Math.min(index, remaining.length - 1)] || $('heading')).focus();
    }
    announce(fav.has(id) ? 'حُفظ الخبر' : 'أُلغي حفظ الخبر');
  };
  return b;
}

function metadata(story, canSave = true) {
  const row = element('div', '', 'meta');
  if (story.source) row.append(element('bdi', story.source));
  const date = time(story.published_at);
  if (date) row.append(date);
  if (canSave) row.append(bookmark(story));
  return row;
}

function card(story, variant, level = 2) {
  const article = element('article', '', 'story ' + variant);
  article.dataset.storyId = String(story.id);
  const copy = element('div', '', 'copy');
  const heading = element('h' + level);
  heading.className = 'story-title';
  const headline = link(title(story), articleURL(story), 'story-link');
  headline.dataset.openStory = String(story.id);
  heading.append(headline);
  if (variant !== 'brief') {
    if (variant === 'featured') copy.append(element('p', 'أبرز الأخبار · ' + group(story), 'tag'));
    const picture = link('', articleURL(story), 'picture-link');
    picture.dataset.openStory = String(story.id);
    picture.setAttribute('aria-label', 'اقرأ: ' + title(story));
    picture.tabIndex = -1;
    picture.append(media(story, {priority: variant === 'featured'}));
    if (variant === 'featured') { article.append(picture); copy.append(heading); }
    else article.append(picture);
  }
  if (variant !== 'featured') { if (variant === 'tile') copy.append(element('p', group(story), 'tile-category')); copy.append(heading); }
  if (variant === 'featured' && (story.summary_ar || story.excerpt)) {
    const deck = element('p', story.summary_ar || story.excerpt, 'deck');
    deck.dir = 'auto';
    copy.append(deck);
  }
  copy.append(metadata(story, variant !== 'brief'));
  article.append(copy);
  return article;
}

const prominentTopic = /انتخاب|مفاوضات|مباحثات|وقف.{0,16}النار|عقوبات|ميزاني|اتفاق|حرب|دفاع|tariffs|election|sanctions|ceasefire|summit|budget|treaty/i;
const topicWeights = new Map([['السياسة', 3], ['الذكاء الاصطناعي', 2], ['الأمن السيبراني', 2], ['تحديثات ChatGPT', 1]]);
function leadStory(list) {
  const date = story => publicationTime(story.published_at) || 0;
  const newest = date(list[0]);
  const windowMs = 48 * 60 * 60 * 1000;
  let lead = list[0];
  let highest = -Infinity;
  for (const story of list) {
    const age = Math.max(0, newest - date(story));
    if (age > windowMs) break;
    let score = 6 * (1 - age / windowMs) + (topicWeights.get(group(story)) || 0);
    if (prominentTopic.test(normalize(title(story)))) score += 4;
    if (story.summary_ar || story.excerpt) score += 1;
    if (safe(story.image_url) || safe(story.image)) score += 1;
    if (score > highest) {
      highest = score;
      lead = story;
    }
  }
  return lead;
}

function sameStoryKey(story) {
  const url = safe(story.article_url);
  if (!url) return 'id:' + story.id;
  const canonical = new URL(url);
  const query = canonical.search.slice(1).split('&');
  const keys = query.map(part => new URLSearchParams(part).keys().next().value || '');
  if (keys.some(key => /^(?:signature|sig|token|expires|x-amz-.*|x-goog-.*)$/i.test(key))) {
    return story.article_url;
  }
  const retained = query.filter((_, index) => !/^(?:utm_.*|fbclid|gclid)$/i.test(keys[index]));
  canonical.search = retained.join('&');
  canonical.hash = '';
  return canonical.href;
}

function empty(message, retry = false) {
  const node = element('div', '', 'empty');
  node.append(element('p', message));
  if (retry) {
    const reload = button('إعادة المحاولة');
    reload.onclick = () => location.reload();
    node.append(reload);
  }
  return node;
}

function renderFeed(announceCount = true) {
  const list = filtered();
  const count = number.format(list.length) + ' خبر';
  $('heading').textContent = query ? 'نتائج البحث' : category === home ? homeLabel : category;
  $('heading').tabIndex = -1;
  $('count').textContent = count;
  $('feed').setAttribute('aria-busy', 'false');
  if (announceCount) announce(count);
  const target = $('news');
  mediaUpdates.clear();
  target.replaceChildren();
  if (!list.length) {
    target.append(empty(query ? 'لا توجد نتائج مطابقة. جرّب كلمات أخرى.' :
      category === saved ? 'لم تحفظ أي أخبار بعد.' : 'لا توجد أخبار متاحة في هذا القسم.'));
    return;
  }
  if (category !== home || query) {
    const grid = element('div', '', 'news-grid');
    grid.append(...list.map(story => card(story, 'tile')));
    target.append(grid);
    return;
  }
  const modes = [['grid','شبكة'],['list','قائمة'],['expanded','موسّع']];
  let mode = read('zamen-feed-view','grid');
  if (!modes.some(([key]) => key === mode)) mode = 'grid';
  const controls = element('div','','feed-view-controls');
  controls.setAttribute('role','group');
  controls.setAttribute('aria-label','طريقة عرض الأخبار');
  const lead = leadStory(list);
  const hero = card(lead,'featured');
  const remaining = list.filter(story=>story!==lead);
  const highlights = remaining.length >= 6 ? remaining.slice(0,3) : [];
  const front = element('div','','private-front');
  front.append(hero);
  if(highlights.length){
    const aside=element('section','','private-highlights');
    aside.append(element('h2','مختارات'));
    aside.append(...highlights.map(story=>card(story,'tile',3)));
    front.append(aside);
  }
  const sections=element('nav','','private-sections');
  sections.setAttribute('aria-label','أقسام الأخبار');
  for(const [name,glyph] of categories.slice(1,-1)){
    const a=link(name,route({section:name}),'private-section',glyph);
    sections.append(a);
  }
  const grid = element('div','','news-grid unified-feed view-'+mode);
  grid.append(...remaining.filter(story=>!highlights.includes(story)).map(story=>card(story,'tile')));
  for (const [key,label] of modes) {
    const control = button(label);
    control.dataset.view = key;
    control.setAttribute('aria-pressed',String(key===mode));
    control.onclick = () => {
      mode=key;
      save('zamen-feed-view',key);
      grid.className='news-grid unified-feed view-'+key;
      for(const b of controls.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.view===key));
    };
    controls.append(control);
  }
  target.append(front,sections);
  if(grid.childElementCount) target.append(element('h2','أحدث الأخبار','unified-heading'),controls,grid);
}

function readingModes(story) {
  const entry = licensed[story.id];
  const licenseURL = safe(entry?.license_url);
  const modes = [];
  if (licenseURL && entry.attribution && entry.text) {
    modes.push({id: 'full', label: 'النص الكامل المرخّص', text: entry.text, note: entry.attribution, licenseURL});
    if (entry.translation_ar) {
      modes.push({id: 'translation', label: 'الترجمة العربية المرخّصة', text: entry.translation_ar, note: entry.attribution, licenseURL});
    }
  }
  if (story.detailed_ar && !rssUrgent(story)) {
    const basis = story.content_basis === 'rss_excerpt' ? 'مبنية على مقتطف موجز RSS' : 'مبنية على البيانات المتاحة';
    const label = /gemini/i.test(story.model || '') ? 'تغطية Gemini الموسّعة' : 'التغطية الموسّعة';
    modes.push({id: 'coverage', label, text: story.detailed_ar, note: basis + '. النص المنشور متاح لدى المصدر.'});
  }
  if (story.summary_ar && story.content_basis !== 'source_link') modes.push({id: 'summary', label: rssUrgent(story) ? 'تحديث عاجل مختصر' : 'ملخص الخبر', text: story.summary_ar, note: 'ملخص للمادة المنشورة لدى المصدر.'});
  if (story.excerpt) modes.push({id: 'rss', label: 'مقتطف RSS', text: story.excerpt, note: 'مقتطف من موجز الناشر.'});
  return modes;
}

function paragraphs(text) {
  return String(text).trim().split(/\n+/).flatMap(paragraph => {
    if (paragraph.length < 460) return [paragraph];
    // Break long blocks at sentence boundaries without dropping the punctuation.
    const sentences = paragraph.match(/[^.!؟?]+(?:[.!؟?]+(?=\s|$)|$)|\S+/g);
    if (!sentences || sentences.join('').trim() !== paragraph.trim()) return [paragraph];
    const parts = [];
    let block = '';
    for (const sentence of sentences) {
      block += sentence;
      if (block.length >= 280) {
        parts.push(block.trim());
        block = '';
      }
    }
    if (block.trim()) parts.push(block.trim());
    return parts;
  }).filter(Boolean).map(text => {
    const p = element('p', text);
    p.dir = 'auto';
    return p;
  });
}

function readerNeighbors(story) {
  const list = filtered();
  const sequence = list.includes(story) ? list : items.filter(isDiscoverable);
  const index = sequence.indexOf(story);
  return [sequence[index - 1], sequence[index + 1]];
}

let shareNotice;

async function share(story) {
  const url = new URL(route({article: String(story.id)}), location.href).href;
  if (navigator.share) {
    try {
      await navigator.share({title: title(story), url});
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    announce('نُسخ رابط المقال');
    $('shareFeedback').textContent = 'نُسخ الرابط';
    clearTimeout(shareNotice);
    shareNotice = setTimeout(() => $('shareFeedback').replaceChildren(), 1800);
  } catch {
    clearTimeout(shareNotice);
    const label = element('label', 'رابط المقال ');
    const field = element('input');
    field.value = url;
    field.readOnly = true;
    label.append(field);
    $('shareFeedback').replaceChildren(label);
    field.select();
  }
}

const restoreKey = 'zamen-reader-navigation';
history.scrollRestoration = 'manual';
let readerOrigin = history.state?.zamenReaderOrigin;
let refreshReadingModes;
let attachDeferredReaderImage;

function stashReaderNavigation(href, origin) {
  try {
    sessionStorage.setItem(restoreKey, JSON.stringify({from: location.href, to: new URL(href, location.href).href, origin}));
  } catch {}
}

if (articleId) {
  let pending;
  try {
    pending = JSON.parse(sessionStorage.getItem(restoreKey));
    sessionStorage.removeItem(restoreKey);
  } catch {}
  if (pending?.from?.split('#')[0] === document.referrer && pending.to === location.href) {
    readerOrigin = pending.origin;
    history.replaceState({...history.state, zamenReaderOrigin: readerOrigin}, '');
  }
}

function restoreFeedPosition() {
  const state = history.state?.zamenFeedPosition;
  if (articleId || !state || state.href !== location.href) return;
  document.fonts.ready.then(() => requestAnimationFrame(() => {
    const headline = [...$('news').querySelectorAll('.story-link')].find(link => link.dataset.openStory === state.id);
    const sameView = state.width === innerWidth && state.height === innerHeight && state.edition === editionStamp;
    const y = sameView || !headline ? state.y : scrollY + headline.getBoundingClientRect().top - state.offset;
    headline?.focus({preventScroll: true});
    scrollTo(0, y);
  }));
}

function regularClick(event) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

$('news').addEventListener('click', event => {
  const anchor = event.target.closest('a[data-open-story]');
  if (!anchor || !regularClick(event)) return;
  const headline = anchor.closest('.story').querySelector('.story-link');
  const state = {
    href: location.href, y: scrollY, id: anchor.dataset.openStory, offset: headline.getBoundingClientRect().top,
    width: innerWidth, height: innerHeight, edition: editionStamp
  };
  history.replaceState({...history.state, zamenFeedPosition: state}, '');
  stashReaderNavigation(anchor.href, {steps: 1});
});

addEventListener('pageshow', event => {
  if (!event.persisted) return;
  const stored = read('zamen-fav', []);
  const current = new Set(Array.isArray(stored) ? stored.map(String) : []);
  const changed = current.size !== fav.size || [...current].some(id => !fav.has(id));
  if (changed) {
    fav.clear();
    current.forEach(id => fav.add(id));
    if (!articleId && category === saved) renderFeed(false);
    else document.querySelectorAll('[data-bookmark]').forEach(control => syncBookmark(control, control.dataset.bookmark));
  }
  const preferred = read('zamen-dark', matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', preferred === true);
  syncTheme();
  restoreFeedPosition();
});

function carryReaderNavigation(href) {
  if (readerOrigin?.steps) stashReaderNavigation(href, {steps: readerOrigin.steps + 1});
}

function renderReader() {
  $('feed').hidden = true;
  const reader = $('reader');
  reader.hidden = false;
  document.documentElement.classList.add('is-reading');
  const back = link('رجوع', route({section: category, q: query}), 'back', 'right');
  back.setAttribute('aria-label', 'العودة إلى الأخبار');
  back.onclick = event => {
    if (!regularClick(event) || !readerOrigin?.steps) return;
    event.preventDefault();
    history.go(-readerOrigin.steps);
  };
  const story = items.find(item => String(item.id) === articleId);
  if (!story) {
    reader.append(back, empty('هذا الخبر غير متاح في النسخة الحالية.'));
    return;
  }
  document.title = title(story) + ' | زامن';
  const bar = element('div', '', 'progress');
  bar.setAttribute('aria-hidden', 'true');
  const fill = element('span');
  bar.append(fill);

  const toolbar = element('div', '', 'reader-toolbar');
  const actions = element('div', '', 'reader-actions');
  const sizeMenu = element('details', '', 'size-menu');
  const sizeLabel = element('summary', 'حجم النص');
  const sizeOptions = element('div', '', 'size-options');
  const controls = sizes.map((size, index) => {
    const b = button(['صغير', 'متوسط', 'كبير'][index]);
    b.setAttribute('aria-pressed', String(readingSize === size));
    b.onclick = () => {
      readingSize = size;
      save('zamen-size', size);
      root.style.setProperty('--reading-size', size / 16 + 'rem');
      controls.forEach((control, i) => control.setAttribute('aria-pressed', String(sizes[i] === size)));
      sizeMenu.open = false;
      sizeLabel.focus();
      scheduleProgress();
    };
    return b;
  });
  sizeOptions.append(...controls);
  sizeMenu.append(sizeLabel, sizeOptions);
  document.addEventListener('click', event => {
    if (sizeMenu.open && !sizeMenu.contains(event.target)) sizeMenu.open = false;
  });
  sizeMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape' && sizeMenu.open) {
      sizeMenu.open = false;
      sizeLabel.focus();
    }
  });
  const shareButton = button('مشاركة المقال', 'share', 'icon-button');
  shareButton.onclick = () => share(story);
  actions.append(sizeMenu, bookmark(story), shareButton);
  toolbar.append(back, actions, bar);
  const feedback = element('span', '', 'note share-feedback');
  feedback.id = 'shareFeedback';
  toolbar.append(feedback);
  reader.append(toolbar, element('p', group(story), 'tag'), element('h1', title(story)), metadata(story, false));

  const source = safe(story.article_url);
  const description = element('div', '', 'reader-description');
  const contentHeader = element('div', '', 'reader-source');
  const contentType = element('strong');
  const attribution = element('p', '', 'note');
  const chooser = element('label', 'نسخة القراءة', 'reading-choices');
  const choice = element('select');
  chooser.append(choice);
  contentHeader.append(contentType);
  if (source) contentHeader.append(link('النص لدى المصدر', source, 'original', 'external'));
  description.append(contentHeader, attribution, chooser);
  const image = media(story, {priority: true, reader: true});
  if (image) reader.append(image);
  const copy = element('div', '', 'reading-copy');
  reader.append(description, copy);
  const [previous, next] = readerNeighbors(story);
  const links = element('nav', '', 'reader-links');
  links.setAttribute('aria-label', 'التنقل بين الأخبار');
  links.append(
    previous ? link('الخبر السابق', articleURL(previous), '', 'right') : disabledLink('الخبر السابق'),
    next ? link('الخبر التالي', articleURL(next), '', 'left') : disabledLink('الخبر التالي')
  );
  links.addEventListener('click', event => {
    const anchor = event.target.closest('a');
    if (anchor && regularClick(event)) carryReaderNavigation(anchor.href);
  });
  reader.append(links);
  if (!image && !imageMapReady) {
    // A late map-only photo is supplementary so it cannot move the opening text
    // while the reader is already reading.
    attachDeferredReaderImage = () => {
      const later = media(story, {priority: false, reader: true});
      if (later) links.before(later);
    };
  }

  let frame;
  function scheduleProgress() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const bounds = copy.getBoundingClientRect();
      const traveled = toolbar.getBoundingClientRect().bottom - bounds.top;
      const progress = Math.max(0, Math.min(1, traveled / Math.max(1, bounds.height - innerHeight + toolbar.offsetHeight)));
      fill.style.transform = 'scaleX(' + (bounds.bottom <= innerHeight && traveled > 0 ? 1 : progress) + ')';
    });
  }

  let modes = [];
  let active;
  function showMode(mode) {
    if (active === mode?.id && copy.childElementCount) return;
    active = mode?.id;
    contentType.textContent = mode?.label || 'المادة لدى المصدر';
    attribution.replaceChildren(document.createTextNode(mode?.note || 'يمكن قراءة المادة عبر رابط المصدر.'));
    if (mode?.licenseURL) attribution.append(document.createTextNode(' · '), link('ترخيص المحتوى', mode.licenseURL));
    copy.replaceChildren(...(mode ? paragraphs(mode.text) : []));
    scheduleProgress();
  }
  refreshReadingModes = () => {
    modes = readingModes(story);
    choice.replaceChildren(...modes.map(mode => {
      const option = element('option', mode.label);
      option.value = mode.id;
      return option;
    }));
    chooser.hidden = modes.length < 2;
    const available = modes.find(mode => mode.id === active) || modes[0];
    if (available) choice.value = available.id;
    showMode(available);
  };
  choice.onchange = () => showMode(modes.find(mode => mode.id === choice.value));
  refreshReadingModes();
  addEventListener('scroll', scheduleProgress, {passive: true});
  addEventListener('resize', scheduleProgress);
  bindSwipe(reader, previous, next);
}

function disabledLink(label) {
  const b = button(label);
  b.disabled = true;
  return b;
}

function bindSwipe(surface, previous, next) {
  let start;
  surface.addEventListener('touchstart', event => {
    const touch = event.touches[0];
    start = event.touches.length === 1 && touch.clientX > 28 && touch.clientX < innerWidth - 28 &&
      !event.target.closest('button,a,input,select,summary,.reader-toolbar') ? touch : null;
  }, {passive: true});
  surface.addEventListener('touchcancel', () => { start = null; }, {passive: true});
  surface.addEventListener('touchend', event => {
    if (!start) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.clientX;
    const dy = touch.clientY - start.clientY;
    start = null;
    if (Math.abs(dx) < 85 || Math.abs(dx) < Math.abs(dy) * 1.8 || String(getSelection())) return;
    const story = dx > 0 ? next : previous;
    if (story) {
      const href = articleURL(story);
      carryReaderNavigation(href);
      location.href = href;
    }
  }, {passive: true});
}

async function load(path, validate) {
  const response = await (window.zamenStartup?.[path] || fetch(path, {cache: 'no-cache'}));
  if (!response?.ok) throw new Error(path);
  const data = await response.json();
  if (!validate(data)) throw new Error(path);
  if (response.headers.has('X-Zamen-Offline')) cachedDatasets.add(path);
  return data;
}

const cachedDatasets = new Set();
const NEWS_STALE_MS = 2 * 60 * 60 * 1000;

function showFreshness(datasets) {
  const now = Date.now();
  const latestStory = items.find(story => {
    const date = publicationTime(story.published_at);
    return Number.isFinite(date) && date <= now + 5 * 60000 && isDiscoverable(story);
  });
  const newest = publicationTime(latestStory?.published_at);
  const updated = Math.max(...datasets.map(data => Date.parse(data?.updated_at) || 0));
  for (const [id, label, date, dayOnly] of [
    ['newest', 'أحدث خبر', newest, isDateOnly(latestStory?.published_at)],
    ['updated', 'تحديث البيانات', updated, false]
  ]) {
    if (!Number.isFinite(date) || date <= 0) continue;
    const time = $(id);
    time.dateTime = dayOnly ? latestStory.published_at : new Date(date).toISOString();
    time.textContent = label + ' ' + shortDate.format(date) + (dayOnly ? '' : '، ' + clock.format(date));
    time.hidden = false;
  }
  const messages = [];
  if (cachedDatasets.has('data/news.json') || cachedDatasets.has('data/sheets-news.json')) {
    messages.push('تعذّر تحديث بعض الأخبار. تُعرض النسخة المحفوظة.');
  }
  if (!Number.isFinite(newest)) messages.push('حداثة الأخبار غير معروفة.');
  else if (isDateOnly(latestStory.published_at) && now - newest <= 86400000 + NEWS_STALE_MS) {
    messages.push('وقت نشر أحدث خبر غير متاح.');
  } else if (now - newest > NEWS_STALE_MS) messages.push('أحدث خبر مضى عليه أكثر من ساعتين.');
  const notice = $('freshness');
  notice.textContent = messages.join(' ');
  notice.hidden = !messages.length;
}

async function initialize() {
  announce('جارٍ تحميل الأخبار');
  const isFeed = data => Array.isArray(data?.items) && data.items.every(story =>
    story && typeof story === 'object' && !Array.isArray(story) &&
    (typeof story.id === 'string' || typeof story.id === 'number'));
  const isMap = data => data && typeof data === 'object' && !Array.isArray(data);
  void load('data/images.json', isMap).then(data => {
    images = data;
  }).catch(() => {}).finally(() => {
    imageMapReady = true;
    mediaUpdates.forEach(update => update());
    attachDeferredReaderImage?.();
  });
  if (articleId) {
    void load('data/licensed-articles.json', isMap).then(data => {
      licensed = data;
      refreshReadingModes?.();
    }).catch(() => {});
  }
  const [rss, sheets, classifications] = await Promise.allSettled([
    load('data/news.json', isFeed), load('data/sheets-news.json', isFeed), load('data/rss-classifications.json', isMap)
  ]);
  if (!rss.value && !sheets.value) {
    $('feed').setAttribute('aria-busy', 'false');
    $('news').replaceChildren(empty('تعذر تحميل الأخبار. تحقّق من الاتصال وحاول مجددًا.', true));
    announce('تعذر تحميل الأخبار');
    return;
  }
  const arabic = /[\u0600-\u06ff]/;
  const archivedClassifications = classifications.value || {};
  const publicRSS = (rss.value?.items || [])
    .filter(story => arabic.test(story?.title_ar) && arabic.test(story?.summary_ar))
    .map(story => Object.hasOwn(story, 'rss_category') ? story :
      {...story, rss_category: archivedClassifications[story.id] || null});
  items = [...new Map([...publicRSS, ...(sheets.value?.items || [])]
    .filter(story => story?.id !== undefined && story.id !== null)
    .map(story => [String(story.id), story])).values()]
    .sort((a, b) => (publicationTime(b.published_at) || 0) - (publicationTime(a.published_at) || 0));
  loaded = true;
  editionStamp = [rss.value?.updated_at, sheets.value?.updated_at, items.length].join('|');
  showFreshness([rss.value, sheets.value]);
  renderNav();
  if (articleId) {
    announce('');
    renderReader();
  } else {
    renderFeed();
    restoreFeedPosition();
  }
  if (!rss.value || !sheets.value) {
    const warning = element('p', 'بعض الأخبار غير متاحة الآن.', 'note');
    (articleId ? $('reader') : $('feed')).prepend(warning);
  }
}

initialize().finally(() => delete window.zamenStartup);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).catch(() => {});
