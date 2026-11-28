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
  night: { ar: 'ليل', queries: ['night city lights', 'moon stars sky', 'street lights night'] }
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
  for (const [theme, words] of KEYWORDS) {
    if (words.some(w => t.includes(w))) return theme;
  }
  return 'nature';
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
async function searchImages(theme, count) {
  const queries = THEMES[theme].queries;
  const found = [];
  const seen = new Set();
  for (const q of queries) {
    if (found.length >= count) break;
    const u = new URL('https://commons.wikimedia.org/w/api.php');
    u.searchParams.set('action', 'query');
    u.searchParams.set('format', 'json');
    u.searchParams.set('generator', 'search');
    u.searchParams.set('gsrsearch', q + ' filetype:bitmap');
    u.searchParams.set('gsrnamespace', '6');
    u.searchParams.set('gsrlimit', '20');
    u.searchParams.set('prop', 'imageinfo');
    u.searchParams.set('iiprop', 'url|size|mime|extmetadata');
    u.searchParams.set('iiurlwidth', '1280');
    try {
      const j = await fetchJSON(u);
      const pages = Object.values((j.query && j.query.pages) || {});
      for (const p of pages) {
        const ii = (p.imageinfo && p.imageinfo[0]) || {};
        const url = ii.thumburl || ii.url;
        if (!url || seen.has(url)) continue;
        if (!['image/jpeg', 'image/png'].includes(ii.mime || '')) continue;
        if ((ii.width || 0) < 640) continue;
        seen.add(url);
        const meta = ii.extmetadata || {};
        const clean = v => String((v && v.value) || '').replace(/<[^>]*>/g, '').trim();
        found.push({ url, title: String(p.title || '').replace(/^File:/, ''), creator: clean(meta.Artist), license: clean(meta.LicenseShortName), source: ii.descriptionurl || '' });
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

async function buildVideo(audioFile, text, mood, quality, maxSeconds) {
  const theme = classify(text, mood);
  let duration = await probeDuration(audioFile);
  if (!duration || duration < 3) throw new Error('تعذّرت قراءة مدة الصوت.');
  duration = Math.min(duration, Math.max(10, Math.min(maxSeconds || MAX_SECONDS, MAX_SECONDS)));
  const imageCount = Math.max(5, Math.min(14, Math.round(duration / 18)));
  const images = await searchImages(theme, imageCount);
  if (images.length < 3) throw new Error('لم أجد صورًا مناسبة. جرّب وصفًا آخر.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songvid-'));
  const size = quality === '720' ? [1280, 720] : [854, 480];
  const segDur = duration / images.length;
  const segments = [];
  const credits = [];
  for (let i = 0; i < images.length; i++) {
    const raw = path.join(dir, 'img' + i + '.bin');
    const seg = path.join(dir, 'seg' + i + '.mp4');
    try {
      await downloadToFile(new URL(images[i].url), raw, 15 * 1024 * 1024);
      const fadeOutStart = Math.max(0, segDur - 0.6);
      await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-loop', '1', '-t', String(segDur), '-i', raw,
        '-vf', 'scale=' + size[0] + ':' + size[1] + ':force_original_aspect_ratio=increase,crop=' + size[0] + ':' + size[1] + ',fps=25,fade=t=in:st=0:d=0.5,fade=t=out:st=' + fadeOutStart + ':d=0.5,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-an', seg]);
      segments.push(seg);
      credits.push(images[i]);
    } catch (e) {}
  }
  if (segments.length < 3) throw new Error('تعذّر تجهيز الصور.');
  const listFile = path.join(dir, 'list.txt');
  fs.writeFileSync(listFile, segments.map(s => "file '" + s.replace(/'/g, "'\\''") + "'").join('\n'));
  const silent = path.join(dir, 'silent.mp4');
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', silent]);
  const id = crypto.randomBytes(8).toString('hex');
  const outFile = path.join(os.tmpdir(), 'songvideo-' + id + '.mp4');
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-i', silent, '-t', String(duration), '-i', audioFile,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', outFile]);
  return { id, theme: THEMES[theme].ar, credits, duration: Math.round(duration) };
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
h1{margin:0 0 8px;font-size:26px}.sub{color:#a9b8d8;line-height:1.7}
label{display:block;margin:14px 0 6px;color:#cfe0ff}
input,textarea,select{width:100%;box-sizing:border-box;background:#0b1220;color:#fff;border:1px solid #2a3f6e;border-radius:12px;padding:12px;font-size:16px}
button{width:100%;margin-top:16px;background:#2563eb;color:#fff;border:0;border-radius:14px;padding:14px;font-size:18px}
button:disabled{opacity:.5}
#status{margin-top:12px;line-height:1.7}.err{color:#ff9a9a}
video{width:100%;margin-top:14px;border-radius:14px;display:none}
a.dl{display:none;margin-top:12px;background:#16a34a;color:#fff;text-align:center;padding:13px;border-radius:12px;text-decoration:none}
.credits{font-size:13px;color:#9fb2d8;line-height:1.8;margin-top:10px}
</style>
</head>
<body>
<div class="card">
<h1>🎬 مِشهد الأغنية</h1>
<div class="sub">ضع أغنية واكتب موضوعها أو كلمات منها، وسيختار الموقع صورًا مناسبة من الويب ويصنع مقطع فيديو مرتبًا مع الصوت.</div>
<label>ملف الأغنية من هاتفك</label>
<input id="file" type="file" accept="audio/*">
<label>أو رابط MP3 مباشر</label>
<input id="url" placeholder="https://...mp3">
<label>موضوع الأغنية أو كلمات منها</label>
<textarea id="text" rows="3" placeholder="مثال: أغنية حب وفراق، ليل ومطر وحنين"></textarea>
<label>نوع الصور</label>
<select id="mood">
<option value="">تلقائي من النص</option><option value="love">حب</option><option value="separation">فراق</option><option value="enthusiasm">حماس</option><option value="religious">ديني</option><option value="homeland">وطن</option><option value="sad">حزين</option><option value="happy">فرح</option><option value="nature">طبيعة</option><option value="night">ليل</option>
</select>
<label>المدة</label>
<select id="maxSeconds"><option value="30">تجربة 30 ثانية</option><option value="240" selected>حتى 4 دقائق</option></select>
<label>الجودة</label>
<select id="quality"><option value="480" selected>480p أسرع وأصغر</option><option value="720">720p أوضح</option></select>
<button id="make">اصنع الفيديو</button>
<div id="status"></div>
<video id="player" controls playsinline></video>
<a id="dl" class="dl" download="song-video.mp4">⬇️ تنزيل الفيديو</a>
<div id="credits" class="credits"></div>
</div>
<script>
const $ = id => document.getElementById(id);
$('make').onclick = async () => {
  const st = $('status'); st.className=''; st.textContent='جارٍ اختيار الصور وصناعة الفيديو… قد يستغرق دقيقة أو أكثر.';
  $('make').disabled = true; $('player').style.display='none'; $('dl').style.display='none'; $('credits').textContent='';
  try {
    let r;
    const file = $('file').files[0];
    const qs = '?text=' + encodeURIComponent($('text').value) + '&mood=' + encodeURIComponent($('mood').value) + '&quality=' + $('quality').value + '&maxSeconds=' + $('maxSeconds').value;
    if (file) {
      r = await fetch('/api/make-file' + qs, { method:'POST', headers:{'Content-Type': file.type || 'audio/mpeg'}, body: file });
    } else if ($('url').value.trim()) {
      r = await fetch('/api/make-url', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ url:$('url').value.trim(), text:$('text').value, mood:$('mood').value, quality:$('quality').value, maxSeconds:Number($('maxSeconds').value) }) });
    } else { throw new Error('اختر ملف أغنية أو ضع رابط MP3.'); }
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'فشل إنشاء الفيديو.');
    const p = $('player'); p.src = j.videoUrl; p.style.display='block';
    const dl = $('dl'); dl.href = j.videoUrl; dl.style.display='block';
    st.textContent = 'تم. نوع الصور: ' + j.theme + '، مدة الفيديو: ' + j.duration + ' ثانية.';
    $('credits').textContent = 'مصادر الصور: ' + (j.credits || []).map(c => (c.title || 'صورة') + (c.creator ? ' — ' + c.creator : '') + (c.license ? ' (' + c.license.trim() + ')' : '')).join(' | ');
  } catch(e){ st.className='err'; st.textContent=e.message || 'حدث خطأ.'; }
  $('make').disabled = false;
};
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
    if (req.method === 'POST' && u.pathname === '/api/make-url') {
      const data = await readJSON(req);
      if (!data.url) { sendJSON(res, 400, { error: 'ضع رابط الأغنية.' }); return; }
      const audioFile = path.join(os.tmpdir(), 'songaudio-' + crypto.randomBytes(6).toString('hex') + '.bin');
      await downloadToFile(new URL(data.url.trim()), audioFile, MAX_AUDIO_BYTES);
      const out = await buildVideo(audioFile, data.text, data.mood, data.quality, data.maxSeconds);
      sendJSON(res, 200, { videoUrl: '/api/video?id=' + out.id, theme: out.theme, credits: out.credits, duration: out.duration });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/make-file') {
      const audioFile = path.join(os.tmpdir(), 'songaudio-' + crypto.randomBytes(6).toString('hex') + '.bin');
      const buf = await readBody(req, MAX_AUDIO_BYTES);
      if (!buf.length) { sendJSON(res, 400, { error: 'لم يصل ملف الصوت.' }); return; }
      fs.writeFileSync(audioFile, buf);
      const out = await buildVideo(audioFile, u.searchParams.get('text'), u.searchParams.get('mood'), u.searchParams.get('quality'), Number(u.searchParams.get('maxSeconds')));
      sendJSON(res, 200, { videoUrl: '/api/video?id=' + out.id, theme: out.theme, credits: out.credits, duration: out.duration });
      return;
    }
    sendJSON(res, 404, { error: 'غير موجود.' });
  } catch (e) {
    if (!res.headersSent) sendJSON(res, 400, { error: e.message || 'حدث خطأ.' });
  }
});
server.listen(PORT, () => console.log('song-video-site listening on ' + PORT));
