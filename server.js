// Serveur Table JDR : fichiers statiques + upload + synchro WebSocket.
// Usage : node server.js   (PORT=8080 par défaut)
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { WebSocketServer } = require('ws');
const Shared = require('./public/shared.js');

const PORT = Number(process.env.PORT) || 8080;
const PUB = path.join(__dirname, 'public');
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const UP = path.join(DATA, 'uploads');
const STATE_FILE = path.join(DATA, 'state.json');
const MAX_UPLOAD = 80 * 1024 * 1024;
fs.mkdirSync(UP, { recursive: true });

// ---------- État persistant ----------
let saved = null;
try { saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (_) { /* premier lancement */ }
let state = Shared.migrate(saved);

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = STATE_FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(state), (err) => {
      if (!err) fs.rename(tmp, STATE_FILE, () => {});
    });
  }, 500);
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
};
const UPLOAD_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.ogg', '.wav', '.m4a']);

function sendFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': file.startsWith(UP) ? 'max-age=31536000' : 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- Export / import de scènes ----------
// Format : { format: 'table-jdr', version: 1, scenes: [...], media: { '/uploads/x.png': base64 } }
function collectMedia(obj, set) {
  if (typeof obj === 'string') { if (obj.startsWith('/uploads/')) set.add(obj); }
  else if (obj && typeof obj === 'object') for (const k in obj) collectMedia(obj[k], set);
  return set;
}
function rewriteMedia(obj, map) {
  if (typeof obj === 'string') return map[obj] || obj;
  if (Array.isArray(obj)) return obj.map((v) => rewriteMedia(v, map));
  if (obj && typeof obj === 'object') { const o = {}; for (const k in obj) o[k] = rewriteMedia(obj[k], map); return o; }
  return obj;
}
function exportScenes(ids) {
  const scenes = ids.map((id) => state.scenes[id]).filter(Boolean);
  const media = {};
  for (const url of collectMedia(scenes, new Set())) {
    const f = safeJoin(UP, url.slice('/uploads/'.length));
    try { media[url] = fs.readFileSync(f).toString('base64'); } catch (_) { /* fichier manquant */ }
  }
  return { format: 'table-jdr', version: 1, exportedAt: new Date().toISOString(), scenes, media };
}
function importScenes(data) {
  if (!data || data.format !== 'table-jdr' || !Array.isArray(data.scenes)) throw new Error('fichier non reconnu');
  const map = {};
  for (const url in data.media || {}) {
    const ext = path.extname(url).toLowerCase();
    if (!UPLOAD_EXT.has(ext)) continue;
    const base = path.basename(url, ext).replace(/^\d+_/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    const name = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${base}${ext}`;
    fs.writeFileSync(path.join(UP, name), Buffer.from(data.media[url], 'base64'));
    map[url] = '/uploads/' + name;
  }
  const added = [];
  for (const sc of data.scenes) {
    const scene = rewriteMedia(sc, map);
    scene.id = 'sc_' + Shared.uid();
    dispatch({ type: 'scene.import', scene });
    added.push(scene.name);
  }
  return added;
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('trop gros')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base + path.sep) ? p : null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);

  if (req.method === 'POST' && p === '/upload') {
    const orig = String(req.headers['x-filename'] || 'fichier');
    const ext = path.extname(orig).toLowerCase();
    if (!UPLOAD_EXT.has(ext)) { res.writeHead(400); return res.end('extension refusée'); }
    const base = path.basename(orig, ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    const name = `${Date.now()}_${base}${ext}`;
    const dest = path.join(UP, name);
    const out = fs.createWriteStream(dest);
    let size = 0, aborted = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_UPLOAD && !aborted) {
        aborted = true; out.destroy(); fs.unlink(dest, () => {});
        res.writeHead(413); res.end('fichier trop gros'); req.destroy();
      }
    });
    req.pipe(out);
    out.on('finish', () => {
      if (aborted) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ url: '/uploads/' + name }));
    });
    return;
  }

  if (req.method === 'GET' && p === '/export') {
    const ids = url.searchParams.get('scene') ? [url.searchParams.get('scene')] : state.sceneOrder;
    const data = exportScenes(ids);
    const nom = ids.length === 1 && state.scenes[ids[0]] ? state.scenes[ids[0]].name : 'campagne';
    const fname = 'table-jdr_' + nom.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) + '.json';
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${fname}"` });
    return res.end(JSON.stringify(data));
  }
  if (req.method === 'POST' && p === '/import') {
    readBody(req, 400 * 1024 * 1024)
      .then((buf) => {
        const added = importScenes(JSON.parse(buf.toString('utf8')));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ added }));
      })
      .catch((e) => { res.writeHead(400); res.end(e.message); });
    return;
  }
  if (req.method === 'POST' && p === '/api/pdf') return handlePdf(req, res);
  if (req.method === 'POST' && p === '/api/discard') {
    readBody(req, 1e6).then((b) => {
      for (const u of JSON.parse(b.toString()).urls || []) {
        if (typeof u !== 'string' || !u.startsWith('/uploads/')) continue;
        if (JSON.stringify(state).includes(u)) continue; // encore utilisé
        const f = safeJoin(UP, u.slice('/uploads/'.length)); if (f) fs.unlink(f, () => {});
      }
      res.writeHead(204); res.end();
    }).catch(() => { res.writeHead(400); res.end(); });
    return;
  }
  if (req.method === 'POST' && p === '/api/walls') return handleWalls(req, res);
  if (req.method === 'GET' && p === '/api/perf') return handlePerf(req, res);
  if (req.method === 'GET' && p === '/api/screen') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(screenStatus));
  }
  if (req.method === 'POST' && p === '/api/grid') {
    readBody(req, 1e5).then(async (b) => {
      const { url } = JSON.parse(b.toString());
      const f = typeof url === 'string' && url.startsWith('/uploads/') && safeJoin(UP, url.slice('/uploads/'.length));
      if (!f) throw new Error('image inconnue');
      const [grid] = await detectGrids([f]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ grid }));
    }).catch((e) => { res.writeHead(400); res.end(e.message); });
    return;
  }
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (p === '/') { res.writeHead(302, { Location: '/mj' }); return res.end(); }
  if (p === '/table') return sendFile(res, path.join(PUB, 'table.html'));
  if (p === '/mj' || p === '/prep') return sendFile(res, path.join(PUB, 'mj.html'));
  if (p.startsWith('/uploads/')) {
    const f = safeJoin(UP, p.slice('/uploads/'.length));
    return f ? sendFile(res, f) : (res.writeHead(403), res.end());
  }
  const f = safeJoin(PUB, p.slice(1));
  return f ? sendFile(res, f) : (res.writeHead(403), res.end());
});

// ---------- Import PDF : extrait les images (cartes) d'un PDF avec pdfimages (poppler) ----------
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, Object.assign({ timeout: 180000, maxBuffer: 64 * 1024 * 1024 }, opts), (err, out, errOut) => {
      if (err) {
        if (err.code === 'ENOENT') return reject(new Error(`outil « ${cmd} » absent sur le Pi (voir README)`));
        return reject(new Error((errOut || err.message).toString().slice(0, 300)));
      }
      resolve(out.toString());
    });
  });
}
// Détection de grille côté Pi (Python + OpenCV) : même résultat quel que soit le navigateur
async function detectGrids(files) {
  const out = await run('python3', [path.join(__dirname, 'tools', 'grid.py'), ...files]);
  return JSON.parse(out);
}
async function handlePdf(req, res) {
  let tmp;
  try {
    const body = await readBody(req, 300 * 1024 * 1024);
    // dossier temporaire sur le même disque que les uploads (/tmp est en mémoire sur le Pi : rename impossible)
    fs.mkdirSync(path.join(DATA, 'tmp'), { recursive: true });
    tmp = fs.mkdtempSync(path.join(DATA, 'tmp', 'pdf-'));
    const pdf = path.join(tmp, 'in.pdf');
    fs.writeFileSync(pdf, body);
    const list = await run('pdfimages', ['-list', pdf]);
    const rows = list.split('\n').slice(2).map((l) => l.trim().split(/\s+/)).filter((c) => c.length > 11);
    // -all : garde les JPEG tels quels (pas de réencodage) -> quasi instantané
    await run('pdfimages', ['-all', pdf, path.join(tmp, 'img')]);
    const files = fs.readdirSync(tmp).filter((f) => f.startsWith('img-'));
    const fileFor = (num) => files.find((f) => f.startsWith('img-' + String(num).padStart(3, '0') + '.'));
    // une image présente sur 3 pages ou plus = fond de page / décor -> décochée par défaut
    const pagesPerObj = {};
    for (const c of rows) if (c[2] === 'image') (pagesPerObj[c[10]] = pagesPerObj[c[10]] || new Set()).add(c[0]);
    const seen = new Set(), out = [];
    const base = String(req.headers['x-filename'] || 'pdf').replace(/\.pdf$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30);
    for (const c of rows) {
      const [page, num, type, w, h] = c, obj = c[10], f = fileFor(num);
      if (type !== 'image' || Math.min(+w, +h) < 500 || seen.has(obj) || !f) continue;
      const ext = path.extname(f).toLowerCase();
      if (!['.jpg', '.png'].includes(ext)) continue; // formats exotiques (jp2, ccitt…) ignorés
      seen.add(obj);
      const name = `${Date.now()}_${base}_p${page}_${num}${ext}`;
      try { fs.renameSync(path.join(tmp, f), path.join(UP, name)); }
      catch (_) { fs.copyFileSync(path.join(tmp, f), path.join(UP, name)); } // autre disque : copie
      out.push({ url: '/uploads/' + name, w: +w, h: +h, page: +page, repeated: pagesPerObj[obj].size >= 3 });
    }
    // grilles détectées en une seule passe Python
    try {
      const grids = await detectGrids(out.map((o) => path.join(UP, o.url.slice('/uploads/'.length))));
      out.forEach((o, i) => { o.grid = grids[i]; });
    } catch (e) { console.warn('grille PDF', e.message); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ images: out }));
  } catch (e) {
    res.writeHead(400); res.end(e.message);
  } finally {
    if (tmp) fs.rm(tmp, { recursive: true, force: true }, () => {});
  }
}

// ---------- Détection des murs (script Python + OpenCV) ----------
async function handleWalls(req, res) {
  try {
    const { sceneId } = JSON.parse((await readBody(req, 1e5)).toString());
    const sc = state.scenes[sceneId];
    if (!sc || !sc.map) throw new Error('pas de carte dans cette scène');
    const file = safeJoin(UP, sc.map.url.slice('/uploads/'.length));
    const g = sc.grid;
    const out = await run('python3', [path.join(__dirname, 'tools', 'walls.py'), file, String(g.size), String(g.offX), String(g.offY)]);
    const r = JSON.parse(out);
    const walls = r.walls.map((w, i) => ({ id: 'w' + i, x1: w[0], y1: w[1], x2: w[2], y2: w[3], t: 'wall' }))
      .concat(r.doors.map((w, i) => ({ id: 'd' + i, x1: w[0], y1: w[1], x2: w[2], y2: w[3], t: 'door', open: false })));
    dispatch({ type: 'walls.set', sceneId, walls });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ style: r.style, walls: r.walls.length, doors: r.doors.length }));
  } catch (e) { res.writeHead(400); res.end(e.message); }
}

// ---------- Résolution de l'écran de la table (réglage « Résolution de la TV » dans l'application) ----------
// 'native' : résolution maximale de l'écran ; '1080' : 1920x1080 ; 'auto' : 1080p si la carte n'a pas besoin de plus.
// Le serveur pilote l'écran du Pi avec wlr-randr (bureau Wayland labwc/wayfire). Sans wlr-randr, le réglage est ignoré.
const WL_ENV = { XDG_RUNTIME_DIR: `/run/user/${process.getuid ? process.getuid() : 1000}`, WAYLAND_DISPLAY: 'wayland-0' };
function wlrRandr(args) {
  return new Promise((ok) => execFile('wlr-randr', args, { timeout: 5000, env: Object.assign({}, process.env, WL_ENV) },
    (e, out) => ok(e ? null : String(out))));
}
async function screenInfo() {
  const out = await wlrRandr([]);
  if (!out) return null;
  const name = out.split('\n')[0].split(' ')[0];
  const modes = [...out.matchAll(/(\d+)x(\d+) px, ([\d.]+) Hz([^\n]*)/g)].map((m) => ({
    w: +m[1], h: +m[2], hz: +m[3], preferred: m[4].includes('preferred'), current: m[4].includes('current'),
  }));
  return name && modes.length ? { name, modes } : null;
}
let screenTimer = null, screenStatus = { mode: null, note: 'pas encore appliqué' };
function scheduleScreen() { clearTimeout(screenTimer); screenTimer = setTimeout(() => applyScreen().catch(() => {}), 1200); }
async function applyScreen() {
  const want = state.settings.screenMode || 'native';
  const info = await screenInfo();
  if (!info) { screenStatus = { mode: null, note: 'wlr-randr indisponible (pas de bureau Wayland ?)' }; return; }
  const near60 = (list) => list.sort((a, b) => Math.abs(a.hz - 60) - Math.abs(b.hz - 60))[0];
  const native = info.modes.find((m) => m.preferred) || info.modes.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0];
  const hd = near60(info.modes.filter((m) => m.w === 1920 && m.h === 1080)) || native;
  let target = native;
  if (want === '1080') target = hd;
  else if (want === 'auto') {
    // 1080p suffit si, sur un écran 1080p, la carte est déjà affichée à sa taille réelle ou agrandie
    const sc = state.scenes[state.activeSceneId], map = sc && sc.map;
    if (map) {
      const rot = (sc.view && sc.view.rot) || 0, mw = rot % 2 ? map.h : map.w, mh = rot % 2 ? map.w : map.h;
      const scale = Math.min(hd.w / mw, hd.h / mh) * ((sc.view && sc.view.zoom) || 1);
      target = scale >= 0.9 ? hd : native;
    }
  }
  const cur = info.modes.find((m) => m.current);
  screenStatus = { mode: `${target.w}x${target.h}`, note: want };
  if (cur && cur.w === target.w && cur.h === target.h) return;
  await wlrRandr(['--output', info.name, '--mode', `${target.w}x${target.h}@${target.hz}`]);
  console.log(`Écran de la table : ${target.w}x${target.h} (${want})`);
}

// ---------- Mesures de performance (envoyées par l'écran TV) ----------
let lastPerf = null;
const perfMJ = []; // délais aller-retour mesurés par le téléphone
async function handlePerf(req, res) {
  const os = require('os');
  const sh = (cmd, args, env) => new Promise((ok) => execFile(cmd, args, { timeout: 3000, env: Object.assign({}, process.env, env) }, (e, out) => ok(e ? null : String(out).trim())));
  const uid = process.getuid ? process.getuid() : 1000;
  const wl = { XDG_RUNTIME_DIR: `/run/user/${uid}`, WAYLAND_DISPLAY: 'wayland-0' };
  let temp = null;
  try { temp = (Number(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8')) / 1000).toFixed(1) + ' °C'; } catch (_) {}
  let stateKo = null;
  try { stateKo = Math.round(fs.statSync(STATE_FILE).size / 1024); } catch (_) {}
  const [throttled, randr, gpuMem, chromium] = await Promise.all([
    sh('vcgencmd', ['get_throttled']), sh('wlr-randr', [], wl), sh('vcgencmd', ['get_mem', 'gpu']),
    sh('sh', ['-c', 'ps -eo pcpu,rss,args --sort=-pcpu | grep -i chrom | grep -v grep | head -5']),
  ]);
  const report = {
    pi: {
      charge_1_5_15min: os.loadavg().map((v) => +v.toFixed(2)), coeurs: os.cpus().length,
      memoire_libre_Mo: Math.round(os.freemem() / 1048576), temperature: temp,
      bridage: throttled, memoire_gpu: gpuMem, taille_state_json_Ko: stateKo,
      chromium_cpu_rss: chromium, ecrans: randr,
    },
    telephone: perfMJ.length ? perfMJ : 'Pas encore de mesure : déplacez un pion depuis le téléphone pendant quelques secondes.',
    tv: lastPerf || 'Pas encore de mesure : la page /table doit être ouverte depuis au moins 5 s (et à jour : Ctrl+F5 ou redémarrage du Pi).',
  };
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(report, null, 2));
}

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2 * 1024 * 1024 });

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'state', state }));
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (_) { return; }
    if (msg.type === 'perf') { lastPerf = { recu: new Date().toISOString(), ...msg.data }; return; }
    if (msg.type === 'perfmj') { perfMJ.push(msg.data); if (perfMJ.length > 12) perfMJ.shift(); return; }
    if (msg.type !== 'action' || !msg.action || typeof msg.action.type !== 'string') return;
    dispatch(msg.action);
  });
});

// Applique une action, la diffuse à tous les écrans et programme la sauvegarde
function dispatch(a) {
  if (!a.sceneId) a.sceneId = state.activeSceneId; // tout le monde applique à la même scène
  let ok = false;
  try { ok = Shared.applyAction(state, a); } catch (e) { console.error('action', a.type, e.message); }
  if (!ok) return false;
  const out = JSON.stringify({ type: 'action', action: a });
  for (const c of wss.clients) if (c.readyState === 1) c.send(out);
  if (!Shared.TRANSIENT.has(a.type)) scheduleSave();
  if (a.type === 'table.hello' || a.type === 'scene.activate' || a.type === 'map.set' || a.type === 'view.rotate' || a.type === 'view.default'
    || (a.type === 'settings.set' && a.settings && 'screenMode' in a.settings)) scheduleScreen();
  return true;
}

server.listen(PORT, () => {
  console.log(`Table JDR prête : http://<ip>:${PORT}/table (TV)  |  /mj (téléphone)  |  /prep (préparation sur PC)`);
});
