// Calmly 用サーバー (Node.js 18 以上 / 追加パッケージ不要)
//  - public/ の画面を配信
//  - tracks/ にある曲の一覧を返す
//  - 足りない曲を AI Music API (aimusicapi.org) で裏で自動生成して tracks/ に保存
//
// 起動:  node server.js   →  http://localhost:8080 を Chrome で開く
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = __dirname, PUB = path.join(ROOT, 'public'), TRK = path.join(ROOT, 'tracks');
fs.mkdirSync(TRK, { recursive: true });

// ---- .env を読み込む (APIキーはここ) ----
try {
  for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch (e) {}
const KEY = process.env.AIMUSIC_API_KEY || '';               // ★ AI Music API の APIキー (.env に書く)
const BASE = (process.env.AIMUSIC_URL || 'https://aimusicapi.org').replace(/\/$/, '');
const MODEL = process.env.AIMUSIC_MODEL || 'chirp-v6-mini';  // chirp-v6-mini=10クレジット / chirp-v6, chirp-v6-wild=12クレジット
const FEED_PATH = process.env.AIMUSIC_FEED_PATH || '/api/v2/feed'; // 結果の問い合わせ先 (公式ドキュメントの Task Status)
const PORT = +process.env.PORT || 8080;
const PER = +process.env.TRACKS_PER_BUCKET || 1;          // 曲タイプごとに揃える曲数
const MAXDAY = +process.env.MAX_GENERATIONS_PER_DAY || 30; // 1日の生成回数の上限(料金対策)

// ---- 曲タイプ(アプリ側の7種類)ごとのプロンプト ----
const PROMPTS = {
  'reset-0': 'Slow ambient instrumental, soft felt piano and warm pad, very calm and meditative, no drums, around 60 bpm, spacious reverb, gentle swells like slow breathing',
  'reset-1': 'Deep ambient instrumental, low warm pad and soft ocean wave texture, no drums, extremely slow and soothing, sleepy, gentle',
  'reset-2': 'Gentle ambient morning instrumental, soft bright pad with sparse bell-like arpeggios, no drums, hopeful and peaceful, slow',
  'tune-0': 'Lo-fi hip hop instrumental, warm Rhodes electric piano chords and melody, soft laid-back drums, light rain ambience, 72 bpm, cozy',
  'tune-1': 'Lo-fi chill instrumental, expressive electric piano, deep round bass, crisp snare, 84 bpm, late-night city mood',
  'tune-2': 'Slow jazzy lo-fi instrumental, tender Rhodes electric piano, brushed drums, subtle vinyl crackle, 64 bpm, relaxing',
  'tune-3': 'Upbeat swinging lo-fi instrumental, bouncy Rhodes electric piano with a catchy melody, light drums, 90 bpm, positive and friendly'
};
const VAR = ['', 'Use a different melody.', 'Use a different chord progression.'];

// ---- 1日の生成回数カウンタ ----
const CF = path.join(ROOT, 'counter.json');
const day = () => new Date().toISOString().slice(0, 10);
let counter = { day: day(), n: 0 };
try { const c = JSON.parse(fs.readFileSync(CF, 'utf8')); if (c.day === day()) counter = c; } catch (e) {}
const bump = () => { if (counter.day !== day()) counter = { day: day(), n: 0 }; counter.n++; fs.writeFileSync(CF, JSON.stringify(counter)); };

// ---- 曲の管理と裏での生成 ----
const files = () => fs.readdirSync(TRK).filter(f => /^(reset|tune)-\d_[\w-]+\.mp3$/.test(f));
const count = b => files().filter(f => f.startsWith(b + '_')).length;
const want = [];
let generating = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- 利用記録(称号・ふりかえり)の保存: data.json。どのブラウザ(Chrome/Firefox)から開いても同じ記録になる ----
const DATA = path.join(ROOT, 'data.json');
function readData() { try { return JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (e) { return {}; } }
function mergeData(a, b) {
  const C = Math.max(a.C || 0, b.C || 0), m = new Map();
  [...(a.H || []), ...(b.H || [])].forEach(x => { if (x && x.t > C) m.set(x.t, x); });
  const E = {};
  [a.E || {}, b.E || {}].forEach(src => Object.entries(src).forEach(([k, v]) => { if (v > C && (!E[k] || v < E[k])) E[k] = v; }));
  const D = (b.C || 0) > (a.C || 0) ? (b.D || []) : (a.C || 0) > (b.C || 0) ? (a.D || []) : [...new Set([...(a.D || []), ...(b.D || [])])];
  return { H: [...m.values()].sort((x, y) => x.t - y.t), E, D, C };
}

function nextBucket() {
  while (want.length) { const b = want.shift(); if (count(b) < PER + 2) return b; }
  return Object.keys(PROMPTS).find(b => count(b) < PER);
}
/* 応答のどこにあっても audio_url を拾う (応答の形が多少違っても動くように) */
function findTracks(o, out = []) {
  if (Array.isArray(o)) o.forEach(x => findTracks(x, out));
  else if (o && typeof o === 'object') {
    if (typeof o.audio_url === 'string' && o.audio_url) out.push({ url: o.audio_url, status: String(o.status || '').toLowerCase() });
    Object.values(o).forEach(v => { if (v && typeof v === 'object') findTracks(v, out); });
  }
  return out;
}
async function gen(b) {
  const prompt = PROMPTS[b] + ' ' + VAR[count(b) % VAR.length];
  console.log('[生成開始]', b, MODEL);
  // 1) 生成を依頼 (Inspiration Mode: 説明文だけで曲を作る。歌なし)
  const r = await fetch(BASE + '/api/v2/generate', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, gpt_description_prompt: prompt, make_instrumental: true })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.code && j.code !== 200)) throw new Error('generate ' + r.status + ' ' + JSON.stringify(j).slice(0, 300));
  const id = j.workId || (j.data && j.data.task_id);
  if (!id) throw new Error('workId が返りませんでした: ' + JSON.stringify(j).slice(0, 300));
  bump();   // 依頼した時点でクレジットを使うので、1日の回数に数える
  // 2) できあがるまで8秒ごとに問い合わせ (最大6分)
  const deadline = Date.now() + 6 * 60000;
  let first = true;
  while (Date.now() < deadline) {
    await sleep(8000);
    const f = await fetch(BASE + FEED_PATH + '?workId=' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + KEY } });
    const text = await f.text();
    if (first) { console.log('[結果の問い合わせ 初回応答]', f.status, text.slice(0, 300)); first = false; }
    let fj; try { fj = JSON.parse(text); } catch (e) { continue; }
    if (/"(status|type)"\s*:\s*"(fail|failed|error)"/i.test(text)) throw new Error('生成に失敗しました: ' + text.slice(0, 300));
    const succ = /"type"\s*:\s*"success"/i.test(text);
    const urls = [...new Set(findTracks(fj).filter(x => x.status === 'complete' || (succ && x.url)).map(x => x.url))];
    if (!urls.length) continue;
    // 3) 返ってくるURLは一時的なので、すぐ tracks/ に保存 (通常は1回で2曲できる)
    let saved = 0;
    for (const [k, u] of urls.entries()) {
      try {
        const d = await fetch(u);
        if (!d.ok) throw new Error('download ' + d.status);
        const buf = Buffer.from(await d.arrayBuffer());
        if (buf.length < 10000) throw new Error('ファイルが小さすぎます');
        fs.writeFileSync(path.join(TRK, b + '_' + Date.now() + k + '.mp3'), buf);
        saved++;
        console.log('[生成完了]', b, (buf.length / 1e6).toFixed(1) + 'MB', `(今日 ${counter.n}/${MAXDAY} 回)`);
      } catch (e) { console.error('[保存エラー]', e.message); }
    }
    if (saved) return;
  }
  throw new Error('6分待っても完成しませんでした (workId=' + id + ')');
}
(async function worker() {
  if (!KEY) console.log('※ AIMUSIC_API_KEY が未設定です。.env に書くと曲の自動生成が始まります。');
  for (;;) {
    if (!KEY) { await sleep(30000); continue; }
    if (counter.day !== day()) counter = { day: day(), n: 0 };
    if (counter.n >= MAXDAY) { await sleep(600000); continue; }
    const b = nextBucket();
    if (!b) { await sleep(3000); continue; }
    generating = b;
    try { await gen(b); } catch (e) { console.error('[生成エラー]', e.message); await sleep(60000); }
    generating = null;
  }
})();

// ---- Webサーバー ----
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.mp3': 'audio/mpeg', '.png': 'image/png' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/tracks') {
    const tracks = files().map(f => ({ bucket: f.split('_')[0], url: '/tracks/' + f }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ tracks, generating, keySet: !!KEY, today: counter.n }));
  }
  if (u.pathname === '/api/data') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', d => { body += d; if (body.length > 1000000) req.destroy(); });
      req.on('end', () => {
        let out = readData();
        try { const o = JSON.parse(body); if (o && Array.isArray(o.H)) { out = mergeData(readData(), o); fs.writeFileSync(DATA, JSON.stringify(out)); } } catch (e) {}
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(out));
      });
      return;
    }
    const d = readData();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(d.H ? d : { H: [], E: {}, D: [], C: 0 }));
  }
  if (u.pathname === '/api/want' && req.method === 'POST') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      try { const b = JSON.parse(body).bucket; if (PROMPTS[b] && !want.includes(b)) want.push(b); } catch (e) {}
      res.writeHead(204); res.end();
    });
    return;
  }
  let file = null;
  if (u.pathname === '/' || u.pathname === '/index.html') file = path.join(PUB, 'index.html');
  else if (/^\/tracks\/(reset|tune)-\d_[\w-]+\.mp3$/.test(u.pathname)) file = path.join(TRK, path.basename(u.pathname));
  if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': file.endsWith('.mp3') ? 'public, max-age=86400' : 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log('Calmly: http://localhost:' + PORT));
