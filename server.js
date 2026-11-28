const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { spawn } = require('child_process');
let FFMPEG = 'ffmpeg';
try { FFMPEG = require('ffmpeg-static'); } catch (e) {}
const PORT = process.env.PORT || 3000;
const MAX_AUDIO_BYTES = 60 * 1024 * 1024;
const MAX_SECONDS = 240;

const THEMES = {
  love: { ar: 'حب', queries: ['romantic couple sunset', 'red roses love', 'couple holding hands'] },
  separation: { ar: 'فراق', queries: ['person looking out window', 'train station platform', 'empty bench park', 'rain on window'] },
  enthusiasm: { ar: 'حماس', queries: ['crowd flags celebration', 'sunrise mountain peak', 'stadium crowd'] },
  religious: { ar: 'ديني', queries: ['mosque sunset', 'prayer beads', 'islamic architecture'] },
  homeland: { ar: 'وطن', queries: ['flag waving sky', 'old city street', 'olive tree'] },
  sad: { ar: 'حزين', queries: ['rain on window', 'storm clouds sea', 'autumn road'] },
  happy: { ar: 'فرح', queries: ['festival lights celebration', 'sunny meadow picnic', 'colorful balloons sky'] },
  nature: { ar: 'طبيعة', queries: ['mountains river landscape', 'forest sunlight', 'sea waves sunset'] },
  night: { ar: 'ليل', queries: ['night city lights', 'moon stars sky', 'street lights night'] },
  winter: { ar: 'شتاء', queries: ['woman waiting winter snow', 'girl winter coat snow', 'person window winter'] }
};
const KEYWORDS = [
  ['religious', ['ديني', 'انشودة', 'أنشودة', 'قرآن', 'قران', 'صلاة', 'مسجد', 'الله', 'نبي', 'رمضان', 'دعاء', 'nasheed', 'quran', 'mosque']],
  ['enthusiasm', ['حماس', 'حماسي', 'انتصار', 'نصر', 'ثورة', 'حرية', 'سوريا', 'وطن', 'علم', 'جيش', 'معركة', 'victory', 'freedom']],
  ['separation', ['فراق', 'وداع', 'رحيل', 'غياب', 'بعد', 'هجر', 'دموع', 'بكاء', 'حنين', 'goodbye', 'separation', 'farewell']],
  ['love', ['حب', 'عشق', 'غرام', 'حبيب', 'حبيبة', 'قلب', 'ورد', 'رومانسي', 'love', 'romantic']],
  ['sad', ['حزين', 'حزن', 'ألم', 'الم', 'وجع', 'ليل', 'مطر', 'وحدة', 'sad', 'lonely', 'rain']],
  ['happy', ['فرح', 'سعادة', 'عيد', 'رقص', 'ضحك', 'احتفال', 'happy', 'celebration']],
  ['homeland', ['وطن', 'بلد', 'أرض', 'ارض', 'مدينة', 'قرية', 'زيتون', 'homeland', 'land']],
  ['nature', ['طبيعة', 'بحر', 'نهر', 'جبل', 'ورد', 'ربيع', 'شمس', 'قمر', 'nature', 'sea', 'mountain']],
  ['night', ['ليل', 'قمر', 'نجوم', 'سهر', 'night', 'moon']]
];

function classify(text, mood) {
  if (mood && THEMES[mood]) return mood;
  const t = String(text || '').toLowerCase();
  if (['شتاء', 'ثلج', 'برد', 'winter', 'snow'].some(w => t.includes(w))) return 'winter';
  for (const [theme, words] of KEYWORDS) {
    if (words.some(w => t.includes(w))) return theme;
  }
  return 'nature';
}

const SCENE_TERMS = [
  [['صبية', 'فتاة', 'بنت', 'امرأة', 'امراه', 'girl', 'woman'], 'woman'],
  [['رجل', 'شاب', 'man', 'boy'], 'man'],
  [['تنتظر', 'ينتظر', 'انتظار', 'waiting', 'wait'], 'waiting'],
  [['شتاء', 'ثلج', 'برد', 'winter', 'snow'], 'winter snow'],
  [['مطر', 'rain'], 'rain'],
  [['ليل', 'قمر', 'night', 'moon'], 'night'],
  [['بحر', 'sea', 'ocean'], 'sea'],
  [['نافذة', 'شباك', 'window'], 'window'],
  [['شارع', 'طريق', 'street', 'road'], 'street'],
  [['مدينة', 'city'], 'city'],
  [['قهوة', 'coffee'], 'coffee'],
  [['ورد', 'زهر', 'roses', 'flowers'], 'roses'],
  [['قطار', 'محطة', 'train', 'station'], 'train station'],
  [['أم', 'ام ', 'mother'], 'mother'],
  [['طفل', 'child'], 'child'],
  [['مسجد', 'mosque'], 'mosque'],
  [['علم', 'flag'], 'flag']
];
function sceneTerms(text) {
  const t = String(text || '').toLowerCase();
  const terms = [];
  for (const [words, term] of SCENE_TERMS) if (words.some(w => t.includes(w))) terms.push(term);
  return terms;
}
function buildQueries(text, mood, given) {
  if (Array.isArray(given) && given.length) return given.slice(0, 5);
  const theme = classify(text, mood);
  const terms = sceneTerms(text);
  const queries = [];
  if (terms.length >= 2) queries.push(terms.join(' '));
  if (terms.length >= 2) queries.push(terms.slice(0, 2).join(' ') + ' photography');
  if (terms.length === 1) queries.push(terms[0] + ' ' + THEMES[theme].queries[0]);
  for (const q of THEMES[theme].queries) if (!queries.includes(q)) queries.push(q);
  return queries.slice(0, 5);
}
function wandExpand(text, mood) {
  const theme = classify(text, mood);
  const terms = sceneTerms(text);
  const queries = buildQueries(text, mood, null);
  const moodAr = { love: 'رومانسية دافئة', separation: 'حنين وفراق', enthusiasm: 'حماس وانتصار', religious: 'روحانية هادئة', homeland: 'انتماء ووطن', sad: 'حزن هادئ', happy: 'فرح واحتفال', nature: 'طبيعة خلابة', night: 'ليل وسهر', winter: 'شتاء وانتظار' }[theme] || 'مشاهد مؤثرة';
  const base = String(text || '').trim() || 'أغنية مؤثرة';
  const prompt = base + ' — مشاهد ' + moodAr + ' تحاكي كلمات الأغنية بدقة، صور واقعية متنوعة بزوايا مختلفة، إضاءة سينمائية ناعمة، تنقلات سلسة بين المشاهد.';
  return { prompt, theme, queries, terms };
}

function isPrivateIP(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254);
  }
  const s = ip.toLowerCase();
  return s === '::1' || s.startsWith('fe80:') || s.startsWith('fc') || s.startsWith('fd');
}
async function assertPublicURL(u) {
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('رابط غير صالح.');
  const host = u.hostname;
  if (net.isIP(host)) { if (isPrivateIP(host)) throw new Error('رابط غير مسموح.'); return; }
  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some(r => isPrivateIP(r.address))) throw new Error('رابط غير مسموح.');
}
function fetchOnce(u, headers) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, { headers: headers || {} }, res => resolve(res));
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('انتهت مهلة الاتصال.')));
  });
}
async function fetchFollow(u, headers, maxRedirects) {
  let current = u;
  for (let i = 0; i <= (maxRedirects || 3); i++) {
    await assertPublicURL(current);
    const res = await fetchOnce(current, headers);
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, current);
      continue;
    }
    return res;
  }
  throw new Error('كثرة التحويلات.');
}
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []; let total = 0;
    req.on('data', c => { total += c.length; if (total > maxBytes) { req.destroy(); reject(new Error('الملف كبير جدًا.')); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function fetchJSON(u) {
  const res = await fetchFollow(u, { 'User-Agent': 'SongVideoSite/1.0 (Arabic song-to-video site; contact via GitHub yy0653563-alt)', 'Accept': 'application/json' });
  const buf = await readBody(res, 5 * 1024 * 1024);
  if (res.statusCode !== 200) throw new Error('تعذّر جلب الصور.');
  return JSON.parse(buf.toString('utf8'));
}
async function downloadToFile(u, dest, maxBytes) {
  const res = await fetchFollow(u, { 'User-Agent': 'SongVideoSite/1.0 (Arabic song-to-video site; contact via GitHub yy0653563-alt)', 'Accept': '*/*' });
  if (res.statusCode !== 200) { res.resume(); throw new Error('تعذّر جلب الملف.'); }
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest); let total = 0;
    res.on('data', c => { total += c.length; if (total > maxBytes) { res.destroy(new Error('الملف كبير جدًا.')); out.destroy(); } });
    res.pipe(out); out.on('finish', resolve); out.on('error', reject); res.on('error', reject);
  });
}
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args);
    let err = '';
    p.stderr.on('data', d => { err += d.toString(); if (err.length > 4000) err = err.slice(-4000); });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve() : reject(new Error('فشل إنشاء الفيديو.')));
  });
}
function probeDuration(file) {
  return new Promise(resolve => {
    const p = spawn(FFMPEG, ['-hide_banner', '-i', file]);
    let err = '';
    p.stderr.on('data', d => { err += d.toString(); });
    p.on('close', () => {
      const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0);
    });
    p.on('error', () => resolve(0));
  });
}
async function searchImages(queries, count) {
  const found = [];
  const seen = new Set();
  const wanted = new Set();
  for (const q of queries) for (const w of q.toLowerCase().split(/[^a-z]+/)) if (w.length > 2) wanted.add(w);
  function score(title, cats) {
    const hay = (title + ' ' + cats).toLowerCase();
    let sc = 0;
    for (const w of wanted) if (hay.includes(w)) sc += 2;
    if (/landscape|panorama|lake|mountain/.test(hay) && !wanted.has('landscape') && !wanted.has('lake') && !wanted.has('mountain')) sc -= 3;
    return sc;
  }
  for (const q of queries) {
    if (found.length >= count) break;
    const u = new URL('https://commons.wikimedia.org/w/api.php');
    u.searchParams.set('action', 'query');
    u.searchParams.set('format', 'json');
    u.searchParams.set('generator', 'search');
    u.searchParams.set('gsrsearch', q + ' filetype:bitmap');
    u.searchParams.set('gsrnamespace', '6');
    u.searchParams.set('gsrlimit', '30');
    u.searchParams.set('prop', 'imageinfo');
    u.searchParams.set('iiprop', 'url|size|mime|extmetadata');
    u.searchParams.set('iiurlwidth', '1280');
    try {
      const j = await fetchJSON(u);
      const pages = Object.values((j.query && j.query.pages) || {});
      const clean = v => String((v && v.value) || '').replace(/<[^>]*>/g, '').trim();
      const cands = [];
      for (const p of pages) {
        const ii = (p.imageinfo && p.imageinfo[0]) || {};
        const url = ii.thumburl || ii.url;
        if (!url || seen.has(url)) continue;
        if (!['image/jpeg', 'image/png'].includes(ii.mime || '')) continue;
        if ((ii.width || 0) < 640) continue;
        const meta = ii.extmetadata || {};
        const title = String(p.title || '').replace(/^File:/, '');
        if (/handbook|encyclopedia|ethnographical|literary pilgrimages|book images/i.test(title)) continue;
        cands.push({ url, title, creator: clean(meta.Artist), license: clean(meta.LicenseShortName), source: ii.descriptionurl || '', _sc: score(title, clean(meta.Categories)) });
      }
      cands.sort((a, b) => b._sc - a._sc);
      for (const c of cands) {
        if (seen.has(c.url)) continue;
        seen.add(c.url);
        found.push(c);
        if (found.length >= count) break;
      }
    } catch (e) {}
  }
  if (found.length < 3) {
    for (const q of queries) {
      if (found.length >= count) break;
      const u = new URL('https://api.openverse.org/v1/images/');
      u.searchParams.set('q', q);
      u.searchParams.set('page_size', '20');
      try {
        const j = await fetchJSON(u);
        for (const r of (j.results || [])) {
          const url = r.url || r.thumbnail;
          if (!url || seen.has(url)) continue;
          seen.add(url);
          found.push({ url, title: r.title || '', creator: r.creator || '', license: ((r.license || '') + ' ' + (r.license_version || '')).trim(), source: r.foreign_landing_url || '' });
          if (found.length >= count) break;
        }
      } catch (e) {}
    }
  }
  return found;
}

const jobs = new Map();
const preparedSets = new Map();
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) {
  const chunks = []; const central = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(f.data.length, 18); local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, name, f.data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10); cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(f.data.length, 20); cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + f.data.length;
  }
  const cenSize = central.reduce((a, b) => a + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, ...central, end]);
}
function runFfmpegProgress(args, totalSeconds, onProgress) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args);
    let err = '';
    p.stderr.on('data', d => {
      const t = d.toString();
      err += t; if (err.length > 4000) err = err.slice(-4000);
      const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(t);
      if (m && totalSeconds > 0 && onProgress) {
        const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
        onProgress(Math.min(0.99, sec / totalSeconds));
      }
    });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve() : reject(new Error('فشل إنشاء الفيديو.')));
  });
}
function postJSON(u, payload, headers) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...(headers || {}) } }, res => {
      readBody(res, 20 * 1024 * 1024).then(buf => {
        if (res.statusCode < 200 || res.statusCode >= 300) { reject(new Error('رفض مولد الصور الطلب.')); return; }
        try { resolve(JSON.parse(buf.toString('utf8'))); } catch (e) { reject(new Error('رد غير صالح من مولد الصور.')); }
      }).catch(reject);
    });
    req.on('error', reject);
    req.setTimeout(120000, () => req.destroy(new Error('انتهت مهلة توليد الصورة.')));
    req.end(body);
  });
}
async function generateImagesAgnes(queries, count, onStage) {
  const key = process.env.AGNES_API_KEY;
  if (!key) return [];
  const out = [];
  const want = Math.min(count, 10);
  for (let i = 0; i < want; i++) {
    const q = queries[i % queries.length];
    if (onStage) onStage(12 + Math.round(10 * i / want), 'توليد صورة بالذكاء ' + (i + 1) + ' من ' + want);
    try {
      const j = await postJSON(new URL('https://apihub.agnes-ai.com/v1/images/generations'), {
        model: 'agnes-image-2.1-flash',
        prompt: q + ', cinematic realistic scene, detailed, 9:16 vertical composition, no text',
        n: 1
      }, { 'Authorization': 'Bearer ' + key });
      const d = (j.data && j.data[0]) || {};
      if (d.url) out.push({ url: d.url, title: 'صورة مولدة: ' + q, creator: 'Agnes', license: 'AI generated', source: '' });
      else if (d.b64_json) out.push({ b64: d.b64_json, title: 'صورة مولدة: ' + q, creator: 'Agnes', license: 'AI generated', source: '' });
    } catch (e) {}
  }
  return out;
}
async function detectChangePoints(audioFile, duration, n, dir) {
  const uniform = [];
  for (let k = 1; k < n; k++) uniform.push(duration * k / n);
  try {
    const pcmFile = path.join(dir, 'beats.f32');
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-i', audioFile, '-t', String(duration), '-ac', '1', '-ar', '22050', '-f', 'f32le', pcmFile]);
    const buf = fs.readFileSync(pcmFile);
    const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
    const hop = 512, win = 1024;
    const framesN = Math.floor(samples.length / hop);
    if (framesN < 100) return uniform;
    const onset = new Float32Array(framesN);
    let prevLog = -12;
    for (let i = 0; i < framesN; i++) {
      let sum = 0;
      const start = i * hop;
      const end = Math.min(samples.length, start + win);
      for (let j = start; j < end; j++) sum += samples[j] * samples[j];
      const e = Math.sqrt(sum / Math.max(1, end - start));
      const lg = Math.log(e + 1e-6);
      onset[i] = Math.max(0, lg - prevLog);
      prevLog = lg;
    }
    const peaks = [];
    for (let i = 2; i < framesN - 2; i++) {
      const v = onset[i];
      if (v > 0.25 && v >= onset[i - 1] && v >= onset[i + 1] && v >= onset[i - 2] && v >= onset[i + 2]) peaks.push({ t: i * hop / 22050, s: v });
    }
    if (peaks.length < n) return uniform;
    const interval = duration / n;
    const winSec = Math.min(1.6, interval * 0.45);
    const changes = [];
    let prev = 0;
    for (let k = 1; k < n; k++) {
      const target = duration * k / n;
      let best = null;
      for (const p of peaks) {
        if (Math.abs(p.t - target) <= winSec && p.t > prev + 1.2 && p.t < duration - 1) { if (!best || p.s > best.s) best = p; }
      }
      const c = best ? best.t : target;
      changes.push(c);
      prev = c;
    }
    return changes;
  } catch (e) { return uniform; }
}
async function buildVideo(audioFile, text, mood, quality, maxSeconds, givenQueries, onStage, imageSource, givenImages) {
  const stage = (pct, label) => { if (onStage) onStage(pct, label); };
  const theme = classify(text, mood);
  const queries = buildQueries(text, mood, givenQueries);
  stage(5, 'قراءة مدة الأغنية');
  let duration = await probeDuration(audioFile);
  if (!duration || duration < 3) throw new Error('تعذّرت قراءة مدة الصوت.');
  duration = Math.min(duration, Math.max(10, Math.min(maxSeconds || MAX_SECONDS, MAX_SECONDS)));
  const imageCount = Math.max(6, Math.min(duration <= 75 ? 14 : 20, Math.round(duration / 4)));
  let images = [];
  if (givenImages && givenImages.length >= 3) {
    stage(12, 'استخدام الصور الجاهزة');
    images = givenImages.slice(0, 20);
  } else {
    stage(12, imageSource === 'ai' ? 'توليد صور بمولدنا' : 'اختيار صور تحاكي الأغنية');
    if (imageSource === 'ai') images = await generateImagesAgnes(queries, imageCount, stage);
    if (imageSource === 'ai' && images.length >= 3 && images.length < imageCount) { const base = images.slice(); while (images.length < imageCount) images.push(base[images.length % base.length]); }
    if (images.length < 3) images = await searchImages(queries, imageCount);
  }
  if (images.length < 3) throw new Error('لم أجد صورًا مناسبة. جرّب وصفًا آخر.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songvid-'));
  const size = quality === '720' ? [720, 1280] : [480, 854];
  const W = size[0], H = size[1];
  const norm = [];
  const credits = [];
  let done = 0;
  async function prep(i) {
    const raw = path.join(dir, 'img' + i + '.bin');
    const jpg = path.join(dir, 'norm' + i + '.jpg');
    if (images[i].b64) fs.writeFileSync(raw, Buffer.from(images[i].b64, 'base64'));
    else await downloadToFile(new URL(images[i].url), raw, 15 * 1024 * 1024);
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-i', raw, '-vf', 'scale=' + W + ':' + H + ':force_original_aspect_ratio=increase,crop=' + W + ':' + H, '-frames:v', '1', '-q:v', '3', jpg]);
    done++;
    stage(15 + Math.round(25 * done / images.length), 'تجهيز الصور ' + done + ' من ' + images.length);
    return { jpg, credit: images[i] };
  }
  const queue = images.map((_, i) => i);
  const results = new Array(images.length).fill(null);
  async function worker() { while (queue.length) { const i = queue.shift(); try { results[i] = await prep(i); } catch (e) {} } }
  await Promise.all([worker(), worker(), worker()]);
  for (const r of results) if (r) { norm.push(r.jpg); credits.push(r.credit); }
  if (norm.length < 3) throw new Error('تعذّر تجهيز الصور.');
  const n = norm.length;
  const XF = 0.8;
  const changes = await detectChangePoints(audioFile, duration, n, dir);
  console.log('change points', changes.map(c => Math.round(c * 10) / 10).join(','));
  const segDurs = [];
  for (let i = 0; i < n; i++) {
    const start = i === 0 ? 0 : changes[i - 1] - XF / 2;
    const end = i === n - 1 ? duration : changes[i] + XF / 2;
    segDurs.push(Math.max(1, end - start));
  }
  const SW = Math.round(W * 1.3 / 2) * 2, SH = Math.round(H * 1.3 / 2) * 2;
  const inputs = [];
  for (let i = 0; i < n; i++) inputs.push('-loop', '1', '-t', String(segDurs[i]), '-i', norm[i]);
  function makeEffect(i) {
    const sd = segDurs[i];
    const fr = Math.max(10, Math.round(sd * 12));
    const list = [
      'scale=' + SW + ':' + SH + ':force_original_aspect_ratio=increase,crop=' + SW + ':' + SH + ",zoompan=z='1+0.14*on/" + fr + "':d=" + fr + ':s=' + W + 'x' + H + ':fps=12',
      'scale=' + SW + ':' + SH + ':force_original_aspect_ratio=increase,crop=' + SW + ':' + SH + ",zoompan=z='1.14-0.14*on/" + fr + "':d=" + fr + ':s=' + W + 'x' + H + ':fps=12',
      'scale=' + Math.round(W * 1.25) + ':' + H + ':force_original_aspect_ratio=increase,crop=' + W + ':' + H + ":x='(in_w-out_w)*(t/" + sd + ")':y='(in_h-out_h)/2',fps=12",
      'scale=' + Math.round(W * 1.25) + ':' + H + ':force_original_aspect_ratio=increase,crop=' + W + ':' + H + ":x='(in_w-out_w)*(1-t/" + sd + ")':y='(in_h-out_h)/2',fps=12",
      'scale=' + W + ':' + Math.round(H * 1.25) + ':force_original_aspect_ratio=increase,crop=' + W + ':' + H + ":x='(in_w-out_w)/2':y='(in_h-out_h)*(t/" + sd + ")',fps=12",
      'scale=' + W + ':' + Math.round(H * 1.25) + ':force_original_aspect_ratio=increase,crop=' + W + ':' + H + ":x='(in_w-out_w)/2':y='(in_h-out_h)*(1-t/" + sd + ")',fps=12",
      'scale=' + Math.round(W * 1.25) + ':' + Math.round(H * 1.25) + ':force_original_aspect_ratio=increase,crop=' + W + ':' + H + ":x='(in_w-out_w)*(t/" + sd + ")':y='(in_h-out_h)*(t/" + sd + ")',fps=12",
      'hflip,scale=' + SW + ':' + SH + ':force_original_aspect_ratio=increase,crop=' + SW + ':' + SH + ",zoompan=z='1+0.12*on/" + fr + "':d=" + fr + ':s=' + W + 'x' + H + ':fps=12'
    ];
    return list[i % list.length];
  }
  const transitions = ['fade'];
  const twoStage = n > 14;
  if (twoStage) {
    inputs.length = 0;
    for (let i = 0; i < n; i++) {
      const segFile = path.join(dir, 'seg' + i + '.mp4');
      await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-loop', '1', '-t', String(segDurs[i]), '-i', norm[i], '-vf', makeEffect(i) + ',format=yuv420p,setsar=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-threads', '2', '-an', segFile]);
      inputs.push('-i', segFile);
      stage(42 + Math.round(28 * (i + 1) / n), 'صناعة الفيديو والتنقلات');
    }
  }
  let filter = '';
  for (let i = 0; i < n; i++) filter += '[' + i + ':v]' + (twoStage ? '' : makeEffect(i) + ',') + 'format=yuv420p,setsar=1[v' + i + '];';
  let last = 'v0';
  for (let i = 1; i < n; i++) {
    const offset = (changes[i - 1] - XF / 2).toFixed(3);
    const out = i === n - 1 ? 'vout' : 'x' + i;
    filter += '[' + last + '][v' + i + ']xfade=transition=' + transitions[(i - 1) % transitions.length] + ':duration=' + XF + ':offset=' + offset + '[' + out + '];';
    last = out;
  }
  filter = filter.replace(/;$/, '');
  const id = crypto.randomBytes(8).toString('hex');
  const outFile = path.join(os.tmpdir(), 'songvideo-' + id + '.mp4');
  stage(twoStage ? 70 : 42, 'صناعة الفيديو والتنقلات');
  await runFfmpegProgress(['-hide_banner', '-loglevel', 'error', '-progress', 'pipe:2', ...inputs, '-t', String(duration), '-i', audioFile,
    '-filter_complex_threads', '2', '-filter_complex', filter, '-map', '[vout]', '-map', n + ':a:0', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-threads', '2', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', outFile],
    duration, frac => stage((twoStage ? 70 : 42) + Math.round((twoStage ? 27 : 55) * frac), 'صناعة الفيديو والتنقلات'));
  stage(100, 'اكتمل الفيديو');
  return { id, theme: THEMES[theme].ar, credits, duration: Math.round(duration) };
}
function startJob(audioFile, text, mood, quality, maxSeconds, givenQueries, imageSource, givenImages) {
  const jobId = crypto.randomBytes(8).toString('hex');
  const job = { id: jobId, status: 'working', progress: 2, stage: 'بدء العمل', started: Date.now() };
  jobs.set(jobId, job);
  buildVideo(audioFile, text, mood, quality, maxSeconds, givenQueries, (pct, label) => { job.progress = pct; job.stage = label; }, imageSource, givenImages)
    .then(out => { job.status = 'done'; job.progress = 100; job.stage = 'اكتمل الفيديو'; job.videoUrl = '/api/video?id=' + out.id; job.theme = out.theme; job.credits = out.credits; job.duration = out.duration; })
    .catch(e => { job.status = 'error'; job.error = e.message || 'حدث خطأ.'; });
  return jobId;
}

const PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>مِشهد الأغنية</title>
<style>
body{font-family:system-ui,sans-serif;background:#0b1220;color:#e8eefc;margin:0;padding:18px}
.card{max-width:680px;margin:auto;background:#111c33;border:1px solid #22345c;border-radius:18px;padding:18px}
.top{display:flex;align-items:center;gap:12px}
h1{margin:0;font-size:26px;flex:1}.sub{color:#a9b8d8;line-height:1.7;margin-top:8px}
label{display:block;margin:14px 0 6px;color:#cfe0ff}
input,textarea,select{width:100%;box-sizing:border-box;background:#0b1220;color:#fff;border:1px solid #2a3f6e;border-radius:12px;padding:12px;font-size:16px}
button{width:100%;margin-top:16px;background:#2563eb;color:#fff;border:0;border-radius:14px;padding:14px;font-size:18px}
button:disabled{opacity:.5}
.menu{width:auto;margin:0;background:#1d2f57;padding:10px 14px;font-size:20px}
.wand{width:auto;margin-top:8px;background:#7c3aed;padding:10px 16px;font-size:16px}
.sidebar{position:fixed;top:0;right:-320px;width:300px;max-width:85vw;height:100%;background:#0f1a30;border-left:1px solid #22345c;padding:16px;box-sizing:border-box;transition:right .3s;overflow-y:auto;z-index:20}
.sidebar.open{right:0}
.sidebar h2{font-size:18px;margin:14px 0 6px}
.close{width:auto;margin:0;background:#1d2f57;padding:6px 12px;font-size:16px}
.bot{display:block;margin-top:10px;background:#7c3aed;color:#fff;text-align:center;padding:12px;border-radius:12px;text-decoration:none}
.saveditem{background:#0b1220;border:1px solid #22345c;border-radius:12px;padding:10px;margin-top:8px}
.saveditem .t{font-size:14px;line-height:1.6}
.row{display:flex;gap:8px;margin-top:8px}
.row button,.row a{flex:1;margin:0;padding:8px;font-size:15px;text-align:center;border-radius:10px;text-decoration:none}
.del{background:#7f1d1d;color:#fff}.dl2{background:#16a34a;color:#fff}.open2{background:#1d2f57;color:#fff}
#status{margin-top:12px;line-height:1.7}.err{color:#ff9a9a}
.barwrap{display:none;margin-top:12px;background:#0b1220;border:1px solid #2a3f6e;border-radius:12px;overflow:hidden;height:22px}
.bar{height:100%;width:0%;background:linear-gradient(90deg,#7c3aed,#2563eb);transition:width .6s}
video{width:100%;margin-top:14px;border-radius:14px;display:none}
a.dl{display:none;margin-top:12px;background:#16a34a;color:#fff;text-align:center;padding:13px;border-radius:12px;text-decoration:none}
.savebtn{display:none;background:#334155}
.credits{font-size:13px;color:#9fb2d8;line-height:1.8;margin-top:10px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.grid figure{margin:0}
.grid img{width:100%;height:110px;object-fit:cover;border-radius:10px;display:block;background:#0b1220}
.grid a{display:block;text-align:center;margin-top:4px;color:#7dd3fc;font-size:13px;text-decoration:none}
</style>
</head>
<body>
<div class="sidebar" id="sidebar">
<button class="close" id="closeSide">✕ إغلاق</button>
<h2>الخيارات</h2>
<label>نوع الصور</label>
<select id="mood">
<option value="">تلقائي من النص</option><option value="love">حب</option><option value="separation">فراق</option><option value="enthusiasm">حماس</option><option value="religious">ديني</option><option value="homeland">وطن</option><option value="sad">حزين</option><option value="happy">فرح</option><option value="nature">طبيعة</option><option value="night">ليل</option><option value="winter">شتاء</option>
</select>
<label>مدة الفيديو</label>
<select id="maxSeconds"><option value="30">30 ثانية تجربة</option><option value="60">دقيقة</option><option value="120">دقيقتان</option><option value="180">3 دقائق</option><option value="240" selected>4 دقائق</option></select>
<label>الجودة</label>
<select id="quality"><option value="480" selected>480p عامودي أسرع وأصغر</option><option value="720">720p عامودي أوضح</option></select>
<label>طريقة الصناعة</label>
<select id="renderMode"><option value="phone" selected>على الهاتف (أسرع)</option><option value="server">على السيرفر</option></select>
<a class="bot" href="https://mistral-chat-app.onrender.com" target="_blank" rel="noopener">💬 بوت المحادثة مِداد</a>
<h2>فيديوهاتي المحفوظة</h2>
<div id="savedList"></div>
<button id="clearSaved" class="del" style="margin-top:10px">✕ حذف الكل</button>
</div>
<div class="card">
<div class="top"><button class="menu" id="openSide">☰</button><h1>🎬 مِشهد الأغنية</h1></div>
<div class="sub">ضع أغنية واكتب موضوعها أو كلمات منها، وسيختار الموقع صورًا تحاكي الأغنية ويصنع مقطع فيديو مرتبًا مع الصوت وتنقلات متحركة. بقية الخيارات في القائمة الجانبية ☰.</div>
<label>ملف الأغنية من هاتفك</label>
<input id="file" type="file" accept="audio/*">
<div id="fileInfo" class="sub"></div>
<audio id="preview" controls style="display:none;width:100%;margin-top:8px"></audio>
<label>أو رابط MP3 مباشر</label>
<input id="url" placeholder="https://...mp3">
<label>موضوع الأغنية أو كلمات منها</label>
<textarea id="text" rows="3" placeholder="مثال: صبية تنتظر بالشتاء"></textarea>
<button id="wand" class="wand">🪄 عصا الذكاء: وسّع الوصف</button>
<label>مصدر الصور</label>
<select id="imageSource"><option value="web" selected>صور من الويب</option><option value="ai">توليد صور بمولدنا Agnes</option></select>
<button id="prepareBtn" class="wand" style="width:100%">١) جهّز الصور</button>
<div id="imgGrid" style="display:none;margin-top:12px"></div>
<a id="zipDl" class="dl" style="background:#334155">⬇️ تنزيل كل الصور (ZIP)</a>
<button id="make">٢) اصنع الفيديو</button>
<div class="barwrap" id="barwrap"><div class="bar" id="bar"></div></div>
<div id="status"></div>
<video id="player" controls playsinline></video>
<a id="dl" class="dl" download="song-video.mp4">⬇️ تنزيل الفيديو</a>
<button id="saveBtn" class="savebtn">💾 حفظ في فيديوهاتي</button>
<div id="credits" class="credits"></div>
</div>
<script>
const $ = id => document.getElementById(id);
let wandQueries = null;
let current = null;
let prepared = null;
let decodedCache = null;
let mbPromise = null;
function loadMb(){ if (!mbPromise) mbPromise = import('https://cdn.jsdelivr.net/npm/mediabunny@1/+esm'); return mbPromise; }
function resetPrepared(){ prepared = null; $('imgGrid').style.display='none'; $('imgGrid').innerHTML=''; $('zipDl').style.display='none'; }
async function getDecoded(){
  if (decodedCache) return decodedCache;
  let audioBuf;
  const file = $('file').files[0];
  if (file) audioBuf = await file.arrayBuffer();
  else if ($('url').value.trim()) {
    const r = await fetch('/api/audio-proxy?url=' + encodeURIComponent($('url').value.trim()));
    if (!r.ok) throw new Error('تعذّر جلب الأغنية من الرابط.');
    audioBuf = await r.arrayBuffer();
  } else throw new Error('اختر ملف أغنية أو ضع رابط MP3.');
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  const decoded = await ac.decodeAudioData(audioBuf.slice(0));
  decodedCache = decoded;
  return decoded;
}
async function prepareImages(){
  const st = $('status');
  $('barwrap').style.display='block';
  const t0 = Date.now();
  const tick = setInterval(() => { st.textContent = 'اختيار صور تحاكي الأغنية — مرّ ' + Math.round((Date.now() - t0) / 1000) + ' ثانية'; }, 1000);
  st.textContent = 'قراءة الأغنية…';
  try {
    const decoded = await getDecoded();
    const maxSeconds = Number($('maxSeconds').value) || 240;
    const duration = Math.min(decoded.duration, Math.max(10, Math.min(maxSeconds, 240)));
    if (duration < 3) throw new Error('المقطع قصير جدًا.');
    const count = Math.max(6, Math.min(duration <= 75 ? 14 : 20, Math.round(duration / 4)));
    $('bar').style.width = '10%';
    const pr = await fetch('/api/prepare', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ text:$('text').value, mood:$('mood').value, queries: wandQueries, imageSource:$('imageSource').value, count }) });
    const pj = JSON.parse(await pr.text());
    if (!pr.ok) throw new Error(pj.error || 'تعذّر تجهيز الصور.');
    clearInterval(tick);
    prepared = { preparedId: pj.preparedId, theme: pj.theme, images: pj.images, bitmaps: [], duration };
    const grid = $('imgGrid');
    grid.innerHTML = '<div class="grid">' + pj.images.map((im, i) => '<figure><img src="' + im.src + '" alt=""><a href="' + im.src + '" download="image' + (i + 1) + '.jpg">⬇️ صورة ' + (i + 1) + '</a></figure>').join('') + '</div>';
    grid.style.display = 'block';
    const zd = $('zipDl'); zd.href = '/api/zip?id=' + pj.preparedId; zd.style.display = 'block';
    loadMb().catch(() => {});
    for (let i = 0; i < pj.images.length; i++) {
      try { const b = await (await fetch(pj.images[i].src)).blob(); prepared.bitmaps.push(await createImageBitmap(b)); } catch (e) {}
      $('bar').style.width = (15 + Math.round(80 * (i + 1) / pj.images.length)) + '%';
      st.textContent = 'تحميل الصور على هاتفك: ' + (i + 1) + ' من ' + pj.images.length;
    }
    $('bar').style.width = '100%';
    st.textContent = 'الصور جاهزة (' + pj.images.length + ' صورة، نوعها: ' + pj.theme + '). نزّلها إن أردت، أو اضغط «اصنع الفيديو».';
    return prepared;
  } catch (e) { clearInterval(tick); throw e; }
}
function fmtDur(s){ if (!isFinite(s)) return ''; const m = Math.floor(s / 60); const ss = Math.round(s % 60); return m + ':' + String(ss).padStart(2, '0'); }
$('file').onchange = () => {
  decodedCache = null; resetPrepared();
  const f = $('file').files[0];
  const p = $('preview');
  if (!f) { p.style.display = 'none'; $('fileInfo').textContent = ''; return; }
  p.src = URL.createObjectURL(f);
  p.style.display = 'block';
  $('fileInfo').textContent = 'المقطع: ' + f.name + ' — الحجم: ' + (f.size / 1048576).toFixed(1) + ' MB — اسمعه للتأكد قبل الصناعة.';
  p.onloadedmetadata = () => { $('fileInfo').textContent = 'المقطع: ' + f.name + ' — الحجم: ' + (f.size / 1048576).toFixed(1) + ' MB — المدة: ' + fmtDur(p.duration) + ' — اسمعه للتأكد قبل الصناعة.'; };
};
$('url').onchange = () => {
  decodedCache = null; resetPrepared();
  const v = $('url').value.trim();
  const p = $('preview');
  if (!v) return;
  p.src = v;
  p.style.display = 'block';
  $('fileInfo').textContent = 'اسمع الرابط للتأكد قبل الصناعة.';
};
$('openSide').onclick = () => $('sidebar').classList.add('open');
$('closeSide').onclick = () => $('sidebar').classList.remove('open');
function loadSaved(){ try { return JSON.parse(localStorage.getItem('songvid_saved') || '[]'); } catch(e){ return []; } }
function storeSaved(list){ localStorage.setItem('songvid_saved', JSON.stringify(list.slice(0, 20))); }
function idb(){ return new Promise((res, rej) => { const r = indexedDB.open('songvid-blobs', 1); r.onupgradeneeded = () => r.result.createObjectStore('blobs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbPut(id, blob){ const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('blobs', 'readwrite'); tx.objectStore('blobs').put(blob, id); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function idbGet(id){ const db = await idb(); return new Promise((res, rej) => { const rq = db.transaction('blobs').objectStore('blobs').get(id); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); }); }
async function idbDel(id){ try { const db = await idb(); await new Promise(res => { const tx = db.transaction('blobs', 'readwrite'); tx.objectStore('blobs').delete(id); tx.oncomplete = res; tx.onerror = res; }); } catch(e){} }
async function savedUrl(it){ if (it.blobId) { const b = await idbGet(it.blobId); return b ? URL.createObjectURL(b) : ''; } return it.videoUrl || ''; }
function renderSaved(){
  const list = loadSaved();
  const box = $('savedList');
  box.innerHTML = list.length ? '' : '<div class="t">لا فيديوهات محفوظة بعد.</div>';
  list.forEach((it, idx) => {
    const d = document.createElement('div'); d.className = 'saveditem';
    d.innerHTML = '<div class="t"></div><div class="row"><button class="open2">فتح</button><a class="dl2" download="song-video.mp4">⬇️ تنزيل</a><button class="del">✕</button></div>';
    d.querySelector('.t').textContent = (it.title || 'فيديو') + ' — ' + (it.theme || '') + ' — ' + (it.duration || '') + ' ثانية';
    d.querySelector('.open2').onclick = async () => { const url = await savedUrl(it); if (!url) return; const p = $('player'); p.src = url; p.style.display='block'; $('dl').href = url; $('dl').style.display='block'; $('sidebar').classList.remove('open'); };
    d.querySelector('.dl2').onclick = async (e) => { e.preventDefault(); const url = await savedUrl(it); if (!url) return; const a = document.createElement('a'); a.href = url; a.download = 'song-video.mp4'; a.click(); };
    d.querySelector('.del').onclick = () => { if (it.blobId) idbDel(it.blobId); const l = loadSaved(); l.splice(idx, 1); storeSaved(l); renderSaved(); };
    box.appendChild(d);
  });
}
$('clearSaved').onclick = () => { storeSaved([]); renderSaved(); };
$('saveBtn').onclick = async () => {
  if (!current) return;
  const list = loadSaved();
  let entry = current;
  if (current.blob) { const blobId = 'b' + Date.now(); await idbPut(blobId, current.blob); entry = { blobId, theme: current.theme, duration: current.duration, title: current.title }; }
  if (!list.some(x => (x.videoUrl && x.videoUrl === entry.videoUrl) || (x.blobId && x.blobId === entry.blobId))) list.unshift(entry);
  storeSaved(list); renderSaved();
  $('status').textContent = 'حُفظ في فيديوهاتي داخل القائمة الجانبية.';
};
renderSaved();
$('wand').onclick = async () => {
  const st = $('status'); st.className='';
  if (!$('text').value.trim()) { st.className='err'; st.textContent='اكتب كم كلمة أولًا، مثل: صبية تنتظر بالشتاء'; return; }
  st.textContent='العصا توسّع الوصف…';
  try {
    const r = await fetch('/api/wand', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ text:$('text').value, mood:$('mood').value }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'فشل توسيع الوصف.');
    $('text').value = j.prompt;
    wandQueries = j.queries;
    st.textContent='تم توسيع الوصف. اضغط اصنع الفيديو.';
  } catch(e){ st.className='err'; st.textContent=e.message || 'حدث خطأ.'; }
};
function detectChanges(decoded, duration, n) {
  const uniform = [];
  for (let k = 1; k < n; k++) uniform.push(duration * k / n);
  try {
    const sr = decoded.sampleRate;
    const len = Math.floor(duration * sr);
    const ch0 = decoded.getChannelData(0);
    const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : ch0;
    const hop = Math.max(256, Math.round(sr * 0.0232));
    const win = hop * 2;
    const framesN = Math.floor(len / hop);
    if (framesN < 100) return uniform;
    const onset = new Float32Array(framesN);
    let prevLog = -12;
    for (let i = 0; i < framesN; i++) {
      let sum = 0;
      const start = i * hop;
      const end = Math.min(len, start + win);
      for (let j = start; j < end; j++) { const v = (ch0[j] + ch1[j]) / 2; sum += v * v; }
      const e = Math.sqrt(sum / Math.max(1, end - start));
      const lg = Math.log(e + 1e-6);
      onset[i] = Math.max(0, lg - prevLog);
      prevLog = lg;
    }
    const peaks = [];
    for (let i = 2; i < framesN - 2; i++) {
      const v = onset[i];
      if (v > 0.25 && v >= onset[i - 1] && v >= onset[i + 1] && v >= onset[i - 2] && v >= onset[i + 2]) peaks.push({ t: i * hop / sr, s: v });
    }
    if (peaks.length < n) return uniform;
    const interval = duration / n;
    const winSec = Math.min(1.6, interval * 0.45);
    const changes = [];
    let prev = 0;
    for (let k = 1; k < n; k++) {
      const target = duration * k / n;
      let best = null;
      for (const p of peaks) {
        if (Math.abs(p.t - target) <= winSec && p.t > prev + 1.2 && p.t < duration - 1) { if (!best || p.s > best.s) best = p; }
      }
      const c = best ? best.t : target;
      changes.push(c);
      prev = c;
    }
    return changes;
  } catch (e) { return uniform; }
}
function trimBuffer(decoded, duration) {
  const sr = decoded.sampleRate;
  const len = Math.floor(duration * sr);
  const out = new AudioBuffer({ length: len, numberOfChannels: decoded.numberOfChannels, sampleRate: sr });
  for (let c = 0; c < decoded.numberOfChannels; c++) out.copyToChannel(decoded.getChannelData(c).subarray(0, len), c);
  return out;
}
function drawCover(ctx, bmp, W, H, zoom, ox, oy, flip) {
  const base = Math.max(W / bmp.width, H / bmp.height) * zoom;
  const w = bmp.width * base, h = bmp.height * base;
  const x = (W - w) / 2 + ox * (w - W) / 2;
  const y = (H - h) / 2 + oy * (h - H) / 2;
  ctx.save();
  if (flip) { ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(bmp, W - x - w, y, w, h); }
  else ctx.drawImage(bmp, x, y, w, h);
  ctx.restore();
}
function drawSegment(ctx, bmp, i, local, W, H) {
  const e = i % 8;
  if (e === 0) drawCover(ctx, bmp, W, H, 1 + 0.14 * local, 0, 0, false);
  else if (e === 1) drawCover(ctx, bmp, W, H, 1.14 - 0.14 * local, 0, 0, false);
  else if (e === 2) drawCover(ctx, bmp, W, H, 1.25, -1 + 2 * local, 0, false);
  else if (e === 3) drawCover(ctx, bmp, W, H, 1.25, 1 - 2 * local, 0, false);
  else if (e === 4) drawCover(ctx, bmp, W, H, 1.25, 0, -1 + 2 * local, false);
  else if (e === 5) drawCover(ctx, bmp, W, H, 1.25, 0, 1 - 2 * local, false);
  else if (e === 6) drawCover(ctx, bmp, W, H, 1.25, -1 + 2 * local, -1 + 2 * local, false);
  else drawCover(ctx, bmp, W, H, 1 + 0.12 * local, 0, 0, true);
}
function drawFrame(ctx, bitmaps, changes, t, duration, W, H) {
  let i = 0;
  while (i < changes.length && t >= changes[i]) i++;
  const segStart = i === 0 ? 0 : changes[i - 1];
  const segEnd = i < changes.length ? changes[i] : duration;
  const local = Math.min(1, Math.max(0, (t - segStart) / Math.max(0.1, segEnd - segStart)));
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  if (i > 0 && t < segStart + 0.4) {
    const prevStart = i - 1 === 0 ? 0 : changes[i - 2];
    const pl = Math.min(1, Math.max(0, (t - prevStart) / Math.max(0.1, segStart - prevStart)));
    drawSegment(ctx, bitmaps[i - 1], i - 1, pl, W, H);
    ctx.globalAlpha = (t - (segStart - 0.4)) / 0.8;
    drawSegment(ctx, bitmaps[i], i, local, W, H);
    ctx.globalAlpha = 1;
  } else if (i < changes.length && t > segEnd - 0.4) {
    drawSegment(ctx, bitmaps[i], i, local, W, H);
    const nextEnd = i + 1 < changes.length ? changes[i + 1] : duration;
    const nl = Math.min(1, Math.max(0, (t - segEnd) / Math.max(0.1, nextEnd - segEnd)));
    ctx.globalAlpha = (t - (segEnd - 0.4)) / 0.8;
    drawSegment(ctx, bitmaps[i + 1], i + 1, nl, W, H);
    ctx.globalAlpha = 1;
  } else {
    drawSegment(ctx, bitmaps[i], i, local, W, H);
  }
}
async function browserRender(st) {
  const t0 = Date.now();
  const setBar = (pct, label) => { $('bar').style.width = pct + '%'; st.textContent = label + ' — ' + pct + '% — مرّ ' + Math.round((Date.now() - t0) / 1000) + ' ثانية'; };
  if (!prepared) await prepareImages();
  const decoded = await getDecoded();
  const duration = prepared.duration;
  const bitmaps = prepared.bitmaps;
  if (bitmaps.length < 3) throw new Error('images');
  const pj = prepared;
  const changes = detectChanges(decoded, duration, bitmaps.length);
  const size = $('quality').value === '720' ? [720, 1280] : [480, 854];
  const W = size[0], H = size[1];
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  setBar(5, 'تجهيز أداة الصناعة');
  const mb = await loadMb();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target: new mb.BufferTarget() });
  const videoCodec = await mb.getFirstEncodableVideoCodec(output.format.getSupportedVideoCodecs(), { width: W, height: H });
  if (!videoCodec) throw new Error('codec');
  const videoSource = new mb.CanvasSource(canvas, { codec: videoCodec, quality: new mb.Quality('high') });
  output.addVideoTrack(videoSource, { frameRate: 12 });
  const audioCodec = await mb.getFirstEncodableAudioCodec(output.format.getSupportedAudioCodecs(), { numberOfChannels: decoded.numberOfChannels, sampleRate: decoded.sampleRate });
  if (!audioCodec) throw new Error('acodec');
  const audioSource = new mb.AudioBufferSource({ codec: audioCodec, quality: new mb.Quality('high') });
  output.addAudioTrack(audioSource);
  await output.start();
  const totalFrames = Math.floor(duration * 12);
  for (let f = 0; f < totalFrames; f++) {
    const t = f / 12;
    drawFrame(ctx, bitmaps, changes, t, duration, W, H);
    await videoSource.add(t, 1 / 12);
    if (f % 6 === 0) { setBar(10 + Math.round(82 * f / totalFrames), 'صناعة الفيديو في هاتفك'); await new Promise(r => setTimeout(r, 0)); }
  }
  await audioSource.add(trimBuffer(decoded, duration));
  setBar(95, 'إنهاء الفيديو');
  await output.finalize();
  const blob = new Blob([output.target.buffer], { type: 'video/mp4' });
  const url = URL.createObjectURL(blob);
  const p = $('player'); p.src = url; p.style.display='block';
  const dl = $('dl'); dl.href = url; dl.style.display='block';
  current = { blob, theme: pj.theme, duration: Math.round(duration), title: $('text').value.slice(0, 40) };
  $('saveBtn').style.display='block';
  $('bar').style.width='100%';
  st.textContent = 'تم في هاتفك. نوع الصور: ' + pj.theme + '، مدة الفيديو: ' + Math.round(duration) + ' ثانية.';
  $('credits').textContent = 'مصادر الصور: ' + pj.images.map(c => (c.title || 'صورة') + (c.creator ? ' — ' + c.creator : '') + (c.license ? ' (' + c.license.trim() + ')' : '')).join(' | ');
  return true;
}
async function serverRender(st) {
    let r;
    const file = $('file').files[0];
    const qs = '?text=' + encodeURIComponent($('text').value) + '&mood=' + encodeURIComponent($('mood').value) + '&quality=' + $('quality').value + '&maxSeconds=' + $('maxSeconds').value + '&imageSource=' + $('imageSource').value + '&queries=' + encodeURIComponent(JSON.stringify(wandQueries)) + (prepared ? '&preparedId=' + prepared.preparedId : '');
    if (file) {
      r = await fetch('/api/make-file' + qs, { method:'POST', headers:{'Content-Type': file.type || 'audio/mpeg'}, body: file });
    } else if ($('url').value.trim()) {
      r = await fetch('/api/make-url', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ url:$('url').value.trim(), text:$('text').value, mood:$('mood').value, quality:$('quality').value, maxSeconds:Number($('maxSeconds').value), queries: wandQueries, imageSource: $('imageSource').value, preparedId: prepared ? prepared.preparedId : null }) });
    } else { throw new Error('اختر ملف أغنية أو ضع رابط MP3.'); }
    let j = {};
    try { j = JSON.parse(await r.text()); } catch (e) { throw new Error('انقطع الاتصال بالخادم. جرّب مرة ثانية.'); }
    if (!r.ok) throw new Error(j.error || 'فشل بدء العمل.');
    const jobId = j.jobId;
    let fails = 0;
    while (true) {
      await new Promise(res => setTimeout(res, 2000));
      let jr, job;
      try {
        jr = await fetch('/api/job?id=' + jobId);
        job = JSON.parse(await jr.text());
      } catch (e) {
        fails++;
        if (fails > 30) throw new Error('انقطع الاتصال بالخادم. جرّب مرة ثانية.');
        st.textContent = 'انقطع الاتصال لحظة، عم أكمل المتابعة…';
        continue;
      }
      fails = 0;
      if (!jr.ok) throw new Error(job.error || 'ضاع العمل.');
      $('bar').style.width = (job.progress || 0) + '%';
      st.textContent = (job.stage || 'جارٍ العمل') + ' — ' + (job.progress || 0) + '% — مرّ ' + (job.elapsed || 0) + ' ثانية';
      if (job.status === 'done') {
        const p = $('player'); p.src = job.videoUrl; p.style.display='block';
        const dl = $('dl'); dl.href = job.videoUrl; dl.style.display='block';
        current = { videoUrl: job.videoUrl, theme: job.theme, duration: job.duration, title: $('text').value.slice(0, 40) };
        $('saveBtn').style.display='block';
        st.textContent = 'تم. نوع الصور: ' + job.theme + '، مدة الفيديو: ' + job.duration + ' ثانية.';
        $('credits').textContent = 'مصادر الصور: ' + (job.credits || []).map(c => (c.title || 'صورة') + (c.creator ? ' — ' + c.creator : '') + (c.license ? ' (' + c.license.trim() + ')' : '')).join(' | ');
        break;
      }
      if (job.status === 'error') throw new Error(job.error || 'فشل إنشاء الفيديو.');
    }
}
$('prepareBtn').onclick = async () => {
  const st = $('status'); st.className='';
  $('prepareBtn').disabled = true; $('make').disabled = true;
  try { await prepareImages(); } catch(e){ st.className='err'; st.textContent=e.message || 'حدث خطأ.'; }
  $('prepareBtn').disabled = false; $('make').disabled = false;
};
$('make').onclick = async () => {
  const st = $('status'); st.className=''; st.textContent='بدء العمل…';
  $('make').disabled = true; $('prepareBtn').disabled = true; $('player').style.display='none'; $('dl').style.display='none'; $('saveBtn').style.display='none'; $('credits').textContent='';
  $('barwrap').style.display='block'; $('bar').style.width='2%';
  try {
    if (!prepared) await prepareImages();
    let done = false;
    if ($('renderMode').value === 'phone' && window.VideoEncoder) { try { done = await browserRender(st); } catch (e) { done = false; st.textContent = 'تعذّرت الصناعة على الهاتف، أكمل على السيرفر…'; } }
    if (!done) await serverRender(st);
  } catch(e){ st.className='err'; st.textContent=e.message || 'حدث خطأ.'; }
  $('make').disabled = false; $('prepareBtn').disabled = false;
};
['text','mood','imageSource','maxSeconds'].forEach(id => { $(id).addEventListener('change', resetPrepared); });
$('text').addEventListener('input', resetPrepared);
</script>
</body>
</html>`;

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
async function readJSON(req) {
  const buf = await readBody(req, 1024 * 1024);
  return JSON.parse(buf.toString('utf8') || '{}');
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && u.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(PAGE); return;
    }
    if (req.method === 'GET' && u.pathname === '/api/health') { sendJSON(res, 200, { ok: true }); return; }
    if (req.method === 'GET' && u.pathname === '/api/video') {
      const id = (u.searchParams.get('id') || '').replace(/[^a-f0-9]/g, '');
      const file = path.join(os.tmpdir(), 'songvideo-' + id + '.mp4');
      if (!id || !fs.existsSync(file)) { sendJSON(res, 404, { error: 'الفيديو غير موجود.' }); return; }
      const stat = fs.statSync(file);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': stat.size, 'Content-Disposition': 'attachment; filename="song-video.mp4"' });
      fs.createReadStream(file).pipe(res); return;
    }
    if (req.method === 'POST' && u.pathname === '/api/wand') {
      const data = await readJSON(req);
      sendJSON(res, 200, wandExpand(data.text, data.mood));
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/job') {
      const job = jobs.get(u.searchParams.get('id') || '');
      if (!job) { sendJSON(res, 404, { error: 'العمل غير موجود.' }); return; }
      sendJSON(res, 200, { status: job.status, progress: job.progress, stage: job.stage, elapsed: Math.round((Date.now() - job.started) / 1000), videoUrl: job.videoUrl || null, theme: job.theme || null, credits: job.credits || [], duration: job.duration || null, error: job.error || null });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/make-url') {
      const data = await readJSON(req);
      if (!data.url) { sendJSON(res, 400, { error: 'ضع رابط الأغنية.' }); return; }
      const audioFile = path.join(os.tmpdir(), 'songaudio-' + crypto.randomBytes(6).toString('hex') + '.bin');
      await downloadToFile(new URL(data.url.trim()), audioFile, MAX_AUDIO_BYTES);
      const setU = data.preparedId ? preparedSets.get(data.preparedId) : null;
      const jobId = startJob(audioFile, data.text, data.mood, data.quality, data.maxSeconds, data.queries, data.imageSource, setU ? setU.images : null);
      sendJSON(res, 200, { jobId });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/make-file') {
      const audioFile = path.join(os.tmpdir(), 'songaudio-' + crypto.randomBytes(6).toString('hex') + '.bin');
      const buf = await readBody(req, MAX_AUDIO_BYTES);
      if (!buf.length) { sendJSON(res, 400, { error: 'لم يصل ملف الصوت.' }); return; }
      fs.writeFileSync(audioFile, buf);
      let given = null;
      try { given = JSON.parse(u.searchParams.get('queries') || 'null'); } catch (e) {}
      const setF = u.searchParams.get('preparedId') ? preparedSets.get(u.searchParams.get('preparedId')) : null;
      const jobId = startJob(audioFile, u.searchParams.get('text'), u.searchParams.get('mood'), u.searchParams.get('quality'), Number(u.searchParams.get('maxSeconds')), given, u.searchParams.get('imageSource'), setF ? setF.images : null);
      sendJSON(res, 200, { jobId });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/prepare') {
      const data = await readJSON(req);
      const theme = classify(data.text, data.mood);
      const queries = buildQueries(data.text, data.mood, data.queries);
      const count = Math.max(6, Math.min(20, Number(data.count) || 8));
      let images = [];
      if (data.imageSource === 'ai') images = await generateImagesAgnes(queries, count, null);
      if (data.imageSource === 'ai' && images.length >= 3 && images.length < count) { const base = images.slice(); while (images.length < count) images.push(base[images.length % base.length]); }
      if (images.length < 3) images = await searchImages(queries, count);
      if (images.length < 3) { sendJSON(res, 400, { error: 'لم أجد صورًا مناسبة. جرّب وصفًا آخر.' }); return; }
      const preparedId = crypto.randomBytes(8).toString('hex');
      preparedSets.set(preparedId, { images, theme: THEMES[theme].ar, created: Date.now() });
      for (const [k, v] of preparedSets) if (Date.now() - v.created > 30 * 60 * 1000) preparedSets.delete(k);
      sendJSON(res, 200, { preparedId, theme: THEMES[theme].ar, images: images.map(im => ({ src: im.b64 ? 'data:image/png;base64,' + im.b64 : '/api/img?u=' + encodeURIComponent(im.url), title: im.title || '', creator: im.creator || '', license: im.license || '' })) });
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/zip') {
      const set = preparedSets.get(u.searchParams.get('id') || '');
      if (!set) { sendJSON(res, 404, { error: 'الصور غير موجودة. جهّزها من جديد.' }); return; }
      const files = [];
      for (let i = 0; i < set.images.length; i++) {
        const im = set.images[i];
        let buf;
        if (im.b64) buf = Buffer.from(im.b64, 'base64');
        else {
          const r = await fetchFollow(new URL(im.url), { 'User-Agent': 'SongVideoSite/1.0 (Arabic song-to-video site; contact via GitHub yy0653563-alt)', 'Accept': 'image/*' });
          buf = await readBody(r, 15 * 1024 * 1024);
          if (r.statusCode !== 200) continue;
        }
        const ext = buf[0] === 0x89 ? 'png' : (buf.slice(0, 4).toString() === 'RIFF' ? 'webp' : 'jpg');
        files.push({ name: 'image' + (i + 1) + '.' + ext, data: buf });
      }
      if (!files.length) { sendJSON(res, 502, { error: 'تعذّر تجهيز ملف الصور.' }); return; }
      const zip = zipStore(files);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zip.length, 'Content-Disposition': 'attachment; filename="song-images.zip"' });
      res.end(zip); return;
    }
    if (req.method === 'GET' && u.pathname === '/api/img') {
      const target = new URL(u.searchParams.get('u') || '');
      const r = await fetchFollow(target, { 'User-Agent': 'SongVideoSite/1.0 (Arabic song-to-video site; contact via GitHub yy0653563-alt)', 'Accept': 'image/*' });
      const buf = await readBody(r, 15 * 1024 * 1024);
      if (r.statusCode !== 200) { sendJSON(res, 502, { error: 'تعذّر جلب الصورة.' }); return; }
      res.writeHead(200, { 'Content-Type': r.headers['content-type'] || 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=86400' });
      res.end(buf); return;
    }
    if (req.method === 'GET' && u.pathname === '/api/audio-proxy') {
      const target = new URL(u.searchParams.get('url') || '');
      const r = await fetchFollow(target, { 'User-Agent': 'SongVideoSite/1.0 (Arabic song-to-video site; contact via GitHub yy0653563-alt)', 'Accept': '*/*' });
      const buf = await readBody(r, MAX_AUDIO_BYTES);
      if (r.statusCode !== 200) { sendJSON(res, 502, { error: 'تعذّر جلب الأغنية.' }); return; }
      res.writeHead(200, { 'Content-Type': r.headers['content-type'] || 'audio/mpeg', 'Content-Length': buf.length });
      res.end(buf); return;
    }
    sendJSON(res, 404, { error: 'غير موجود.' });
  } catch (e) {
    if (!res.headersSent) sendJSON(res, 400, { error: e.message || 'حدث خطأ.' });
  }
});
server.listen(PORT, () => console.log('song-video-site listening on ' + PORT));
