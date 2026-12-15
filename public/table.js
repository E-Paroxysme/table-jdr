// Écran de la table (TV + cadre IR). Affiche la carte et gère le tactile.
/* global Shared, Link, Renderer */

const canvas = document.getElementById('c');
const R = new Renderer(canvas, 'table');
R.calmHalos = true; // halos fixes sur la TV (pas de redessin plein écran pour les faire vaciller)
let ROOT = null; // état partagé complet (toutes les scènes)
let S = null;    // vue de la scène projetée
const refresh = () => { S = ROOT ? Shared.sceneView(ROOT) : null; };

// Animation regroupement / dispersion du groupe (≈ 0,6 s)
const partyAnim = { t0: 0, ghosts: [], split: [], pending: null };
const PARTY_MS = 650;
const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
function partyBefore(a, st) {
  if (a.type !== 'party.explore' && a.type !== 'party.tactic') return;
  const sc = st.scenes[a.sceneId || st.activeSceneId];
  if (!sc || (a.sceneId && a.sceneId !== st.activeSceneId)) return;
  if (a.type === 'party.explore') {
    partyAnim.pending = { kind: 'merge', from: Shared.partyMembers(sc).map((t) => ({ id: t.id, x: t.x, y: t.y, color: t.color, size: t.size || 1 })) };
  } else if (sc.tokens.grp) {
    partyAnim.pending = { kind: 'split', gx: sc.tokens.grp.x, gy: sc.tokens.grp.y, ids: sc.tokens.grp.members || [] };
  }
}
function partyAfter() {
  const p = partyAnim.pending; partyAnim.pending = null;
  if (!p || !S) return;
  partyAnim.t0 = performance.now();
  if (p.kind === 'merge' && S.tokens.grp) {
    partyAnim.ghosts = p.from.map((f) => Object.assign(f, { tx: S.tokens.grp.x, ty: S.tokens.grp.y }));
    partyAnim.split = [];
  } else if (p.kind === 'split') {
    partyAnim.split = p.ids.filter((id) => S.tokens[id]).map((id) => ({ id, fx: p.gx, fy: p.gy }));
    partyAnim.ghosts = [];
  }
}
function partyTick(ctx) {
  const u = Math.min(1, (performance.now() - partyAnim.t0) / PARTY_MS), e = ease(u);
  for (const sp of partyAnim.split) {
    const t = S.tokens[sp.id];
    if (!t || u >= 1) { delete overrides[sp.id]; continue; }
    overrides[sp.id] = { x: sp.fx + (t.x - sp.fx) * e, y: sp.fy + (t.y - sp.fy) * e, anim: true };
  }
  if (u >= 1) partyAnim.split = [];
  if (!ctx) return;
  if (u >= 1) { partyAnim.ghosts = []; return; }
  for (const gh of partyAnim.ghosts) {
    const [x, y] = R.toScreen(gh.x + (gh.tx - gh.x) * e, gh.y + (gh.ty - gh.y) * e);
    const r = Shared.tokenRadius(S, gh) * R.cam.scale * (1 - 0.45 * e);
    ctx.save(); ctx.globalAlpha = 1 - 0.7 * e;
    ctx.fillStyle = gh.color; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
}

const link = new Link({
  onBefore: partyBefore,
  onState(st) { ROOT = st; stateVer++; refresh(); hello(); audio.sync(S); },
  onAction(a, st) {
    ROOT = st; refresh();
    if (a.type !== 'token.move') stateVer++; // un déplacement de pion ne redessine que le pion
    if (a.type === 'party.explore' || a.type === 'party.tactic') { partyAfter(); for (const c of contacts.values()) if (c.mode === 'physical') c.mode = 'ignored'; }
    const here = !a.sceneId || a.sceneId === ROOT.activeSceneId; // action sur la scène affichée ?
    if (a.type === 'ping') { if (here) { R.addPing(a.x, a.y, a.color); audio.ping(a.x, a.y); } }
    else if (a.type === 'sound.play') { if (here) audio.playOnce(a.url, a.x, a.y, a.vol); }
    else if (a.type === 'ruler.show') { if (here) ruler.show = { a: a.a, b: a.b, until: performance.now() + 5000 }; }
    else if (a.type === 'calib.start') calib.start();
    else if (a.type === 'calib.cancel') calib.stop();
    else if (a.type === 'scene.activate') { for (const k in overrides) delete overrides[k]; contacts.clear(); audio.sync(S); }
    else if (a.type.startsWith('sound.') || a.type === 'map.set' || a.type.startsWith('scene.')) audio.sync(S);
  },
  onStatus(ok) {
    document.getElementById('status').style.display = ok ? 'none' : 'block';
    if (ok) hello();
  },
});

function hello() {
  if (S) link.send({ type: 'table.hello', w: R.W, h: R.H });
}

window.addEventListener('resize', () => { R.resize(); hello(); });
R.resize();

// =====================================================================
// Son spatialisé (stéréo gauche/droite + atténuation par distance)
// Écouteur = centre de la vue affichée sur la table.
// =====================================================================
const audio = {
  ctx: null, buffers: {}, voices: {},
  ensure() {
    if (!this.ctx) {
      try { this.ctx = new AudioContext(); } catch (_) { return null; }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
      if (this.ctx.state === 'suspended') document.getElementById('audio').style.display = 'flex';
    }
    return this.ctx;
  },
  async buffer(url) {
    if (!this.buffers[url]) {
      this.buffers[url] = fetch(url).then((r) => r.arrayBuffer()).then((b) => this.ctx.decodeAudioData(b));
    }
    return this.buffers[url];
  },
  spatial(x, y, radius) {
    const cam = R.cam;
    const halfW = R.W / 2 / cam.scale;
    const dx = (R.toScreen(x, y)[0] - R.W / 2) / cam.scale; // gauche/droite telles que vues sur la TV
    const pan = Math.max(-1, Math.min(1, dx / halfW));
    const att = radius > 0 ? Math.max(0, 1 - Math.hypot(x - cam.cx, y - cam.cy) / radius) : 1;
    return { pan, att };
  },
  async sync(st) {
    if (!st || !this.ensure()) return;
    for (const id in this.voices) {
      const so = st.sounds[id], v = this.voices[id];
      if (!so || !so.playing || so.url !== v.url) { try { v.src.stop(); } catch (_) {} delete this.voices[id]; }
    }
    for (const id in st.sounds) {
      const so = st.sounds[id];
      if (!so.playing || !so.url || this.voices[id]) continue;
      const v = { url: so.url, pending: true };
      this.voices[id] = v;
      try {
        const buf = await this.buffer(so.url);
        if (this.voices[id] !== v) continue; // arrêté entre-temps
        const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        const pan = this.ctx.createStereoPanner(), gain = this.ctx.createGain();
        gain.gain.value = 0;
        src.connect(gain).connect(pan).connect(this.ctx.destination);
        src.start();
        Object.assign(v, { src, pan, gain, pending: false });
      } catch (e) { console.warn('son', so.url, e); delete this.voices[id]; }
    }
  },
  update() {
    if (!this.ctx || !S) return;
    const t = this.ctx.currentTime;
    for (const id in this.voices) {
      const v = this.voices[id], so = S.sounds[id];
      if (v.pending || !so) continue;
      const { pan, att } = this.spatial(so.x, so.y, so.radius * S.grid.size);
      v.pan.pan.setTargetAtTime(pan, t, 0.1);
      v.gain.gain.setTargetAtTime(att * so.vol, t, 0.1);
    }
  },
  ping(x, y) {
    if (!this.ensure()) return;
    const c = this.ctx, t = c.currentTime;
    const { pan } = this.spatial(x, y, 0);
    const o = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner();
    o.frequency.setValueAtTime(880, t); o.frequency.exponentialRampToValueAtTime(1320, t + 0.08);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    p.pan.value = pan;
    o.connect(g).connect(p).connect(c.destination); o.start(t); o.stop(t + 0.4);
  },
  async playOnce(url, x, y, vol = 1) {
    if (!this.ensure() || !url) return;
    try {
      const buf = await this.buffer(url);
      const { pan } = this.spatial(x, y, 0);
      const src = this.ctx.createBufferSource(); src.buffer = buf;
      const p = this.ctx.createStereoPanner(), g = this.ctx.createGain();
      p.pan.value = pan; g.gain.value = vol;
      src.connect(g).connect(p).connect(this.ctx.destination); src.start();
    } catch (e) { console.warn(e); }
  },
};
document.getElementById('audio').addEventListener('pointerdown', () => {
  audio.ensure(); document.getElementById('audio').style.display = 'none'; audio.sync(S);
});

// =====================================================================
// Calibration 4 points
// =====================================================================
const calib = {
  active: false, step: 0, pts: [], timer: null,
  targets: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
  start() {
    this.active = true; this.step = 0; this.pts = [];
    clearTimeout(this.timer); this.timer = setTimeout(() => this.stop(), 60000);
  },
  stop() { this.active = false; clearTimeout(this.timer); },
  record(x, y) {
    this.pts.push([x, y]); this.step++;
    if (this.step < 4) return;
    const tg = this.targets.map(([u, v]) => [u * R.W, v * R.H]);
    const m = solveAffine(this.pts, tg);
    if (m) link.send({ type: 'settings.set', settings: { calib: m } });
    this.stop();
  },
  draw(ctx) {
    if (!this.active) return;
    ctx.fillStyle = 'rgba(0,0,0,.85)'; ctx.fillRect(0, 0, R.W, R.H);
    const [u, v] = this.targets[this.step];
    const x = u * R.W, y = v * R.H;
    ctx.strokeStyle = '#ff0'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x - 40, y); ctx.lineTo(x + 40, y); ctx.moveTo(x, y - 40); ctx.lineTo(x, y + 40); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 18, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '28px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`Calibration : touchez le centre de la croix (${this.step + 1}/4)`, R.W / 2, R.H / 2);
  },
};

// Moindres carrés : trouve X = a x + b y + c, Y = d x + e y + f
function solveAffine(src, dst) {
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
  for (let i = 0; i < src.length; i++) {
    const r = [src[i][0], src[i][1], 1];
    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 3; k++) M[j][k] += r[j] * r[k];
      bx[j] += r[j] * dst[i][0]; by[j] += r[j] * dst[i][1];
    }
  }
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
    - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  if (Math.abs(D) < 1e-9) return null;
  const solve = (b) => [0, 1, 2].map((c) => det(M.map((row, i) => row.map((v, j) => (j === c ? b[i] : v)))) / D);
  return solve(bx).concat(solve(by));
}

// =====================================================================
// Entrées tactiles : transformation, filtrage, interprétation
// =====================================================================
const contacts = new Map();
const overrides = {}; // positions locales des pions en cours de déplacement

// Coordonnées brutes -> écran, avant calibration affine
function preCalib(rx, ry) {
  const st = S.settings;
  let nx = rx / R.W, ny = ry / R.H;
  if (st.swapXY) [nx, ny] = [ny, nx];
  if (st.invertX) nx = 1 - nx;
  if (st.invertY) ny = 1 - ny;
  return [nx * R.W, ny * R.H];
}
function transform(rx, ry) {
  const [x, y] = preCalib(rx, ry);
  const c = S.settings.calib;
  return c ? [c[0] * x + c[1] * y + c[2], c[3] * x + c[4] * y + c[5]] : [x, y];
}

function tokenAt(mx, my, filter) {
  let best = null, bd = Infinity;
  for (const id in S.tokens) {
    const t = S.tokens[id];
    if (t.stowed || !filter(t)) continue;
    const d = Math.hypot(t.x - mx, t.y - my);
    if (d < Shared.tokenRadius(S, t) * 1.3 && d < bd) { best = t; bd = d; }
  }
  return best;
}

function sizeRejected(e) {
  const st = S.settings, size = Math.max(e.width || 0, e.height || 0);
  if (size <= 1) return false; // le cadre ne remonte pas la taille
  return (st.minContact > 0 && size < st.minContact) || (st.maxContact > 0 && size > st.maxContact);
}

canvas.addEventListener('pointerdown', (e) => {
  if (!S) return;
  audio.ensure();
  canvas.setPointerCapture?.(e.pointerId);

  if (calib.active) { const [x, y] = preCalib(e.clientX, e.clientY); calib.record(x, y); return; }

  const [x, y] = transform(e.clientX, e.clientY);
  const st = S.settings, m = st.deadMargin;
  // widgets : test sur les coordonnées calibrées (le cadre peut être inversé)
  const hitW = widgetAt(x, y);
  if (hitW && st.frameEnabled) {
    contacts.set(e.pointerId, { id: e.pointerId, mode: 'ignored', x, y, x0: x, y0: y, raw: [e.clientX, e.clientY], size: 0 });
    if (hitW === 'ruler') ruler.armed = !ruler.armed;
    if (hitW === 'party') {
      const el = wEl.querySelector('.wg-party');
      for (const b of el ? el.children : []) {
        const r = b.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top - 10 && y <= r.bottom + 10 && b.dataset.m !== ((S.party || {}).mode || 'tactic')) {
          link.send({ type: 'party.' + b.dataset.m });
        }
      }
    }
    if (hitW === 'init') link.send({ type: 'widget.set', id: 'init', patch: { collapsed: !ROOT.widgets.init.collapsed } });
    return;
  }
  if (ruler.armed && st.frameEnabled && S.map) {
    const [mx, my] = R.toMap(x, y), p = Shared.cellCenter(S, mx, my);
    contacts.set(e.pointerId, { id: e.pointerId, mode: 'ruler', x, y, x0: x, y0: y, raw: [e.clientX, e.clientY], size: 0, a: p, b: p });
    ruler.armed = false;
    return;
  }
  const c = { id: e.pointerId, t0: performance.now(), x0: x, y0: y, x, y, raw: [e.clientX, e.clientY],
              size: Math.max(e.width || 0, e.height || 0), mode: 'pending', moved: false, lastSend: 0 };
  contacts.set(e.pointerId, c);

  if (!st.frameEnabled || x < m || y < m || x > R.W - m || y > R.H - m || sizeRejected(e) || !S.map) { c.mode = 'ignored'; return; }

  const [mx, my] = R.toMap(x, y);
  const tok = st.tableMoveTokens && tokenAt(mx, my, (t) => !t.physical && t.visible !== false);
  if (tok) { c.mode = 'token'; c.tokenId = tok.id; c.dx = tok.x - mx; c.dy = tok.y - my; return; }
  if (st.tableDraw) { c.mode = 'draw'; c.stroke = { pts: [[mx, my]], color: '#ffd400', w: 4 / R.cam.scale }; return; }
});

canvas.addEventListener('pointermove', (e) => {
  const c = contacts.get(e.pointerId);
  if (!c || !S) return;
  const [nx, ny] = transform(e.clientX, e.clientY);
  const k = S.settings.smoothing;
  c.x += (nx - c.x) * (1 - k); c.y += (ny - c.y) * (1 - k);
  c.raw = [e.clientX, e.clientY];
  if (Math.hypot(c.x - c.x0, c.y - c.y0) > S.settings.moveTol) c.moved = true;
  const [mx, my] = R.toMap(c.x, c.y);
  const now = performance.now();

  if (c.mode === 'ruler') { c.b = Shared.cellCenter(S, mx, my); return; }
  if (c.mode === 'token' || c.mode === 'physical') {
    const tx = mx + (c.dx || 0), ty = my + (c.dy || 0);
    overrides[c.tokenId] = { x: tx, y: ty };
    if (now - c.lastSend > 40) { link.send({ type: 'token.move', id: c.tokenId, x: tx, y: ty }); c.lastSend = now; }
  } else if (c.mode === 'draw') {
    const last = c.stroke.pts[c.stroke.pts.length - 1];
    if (Math.hypot(mx - last[0], my - last[1]) * R.cam.scale > 3) c.stroke.pts.push([mx, my]);
  } else if (c.mode === 'pending' && c.moved) {
    c.mode = 'ignored'; // un doigt qui glisse sans but : ignoré
  }
});

// Défilement pendant qu'on déplace un pion sur la TV : la carte se décale pour montrer ce que le
// personnage voit devant lui (sa zone de vision, arrêtée par les murs), et toujours près des bords
let lastEdgeAt = 0;
function edgeScroll() {
  const now = performance.now(), dt = Math.min(50, now - (lastEdgeAt || now)); lastEdgeAt = now;
  const c = [...contacts.values()].find((k) => k.mode === 'token');
  if (!c || !S.map) return;
  const S0 = Math.min(R.W, R.H), pad = 12;
  // mouvement du doigt depuis l'image précédente : la vision ne fait défiler la carte que quand on avance
  const fdx = c.x - (c.px ?? c.x), fdy = c.y - (c.py ?? c.y); c.px = c.x; c.py = c.y;
  let need = [0, 0]; // décalage d'écran souhaité (px), + = vers la droite / le bas
  // 1) la vision du pion : sa zone vue, limitée à 40 % de l'écran (ou à sa lumière dans le noir)
  const vis = visState.vis, v = vis && vis.viewers.find((w) => w.t.id === c.tokenId);
  if (v) {
    const [tx, ty] = R.toScreen(v.t.x, v.t.y);
    let Rpx = 0.4 * S0;
    if (vis.ambient === 0 && v.senses !== 'dark') {
      const L = v.t.light ? ((v.t.light.bright || 0) + (v.t.light.dim || 0)) * S.grid.size * R.cam.scale : 0;
      Rpx = Math.min(Rpx, Math.max(L, Shared.tokenRadius(S, v.t) * R.cam.scale * 2));
    }
    let x0 = tx, x1 = tx, y0 = ty, y1 = ty;
    for (const [px, py] of v.poly) {
      let [sx, sy] = R.toScreen(px, py);
      const d = Math.hypot(sx - tx, sy - ty);
      if (d > Rpx) { sx = tx + ((sx - tx) * Rpx) / d; sy = ty + ((sy - ty) * Rpx) / d; }
      if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
    }
    const fit = (lo, hi, max) => { // ce qui dépasse d'un côté (si la zone tient dans l'écran)
      const over = Math.max(0, hi - (max - pad)), under = Math.max(0, pad - lo);
      return over && under ? 0 : over - under;
    };
    // au plus 1,5 fois le déplacement du doigt dans la même direction : doigt immobile = carte immobile
    const lim = (n, f) => (n > 0 ? Math.min(n, Math.max(0, f) * 1.5) : Math.max(n, Math.min(0, f) * 1.5));
    need = [lim(fit(x0, x1, R.W), fdx), lim(fit(y0, y1, R.H), fdy)];
  }
  // 2) filet de sécurité : le doigt arrive dans la bande de 12 % le long d'un bord
  const m = S0 * 0.12;
  const edge = (val, max) => (val < m ? -(m - val) : val > max - m ? val - (max - m) : 0);
  const ex = edge(c.x, R.W), ey = edge(c.y, R.H);
  if (Math.abs(ex) > Math.abs(need[0])) need[0] = ex;
  if (Math.abs(ey) > Math.abs(need[1])) need[1] = ey;
  if (!need[0] && !need[1]) return;
  // déplacement doux : on rattrape au plus 1,2 hauteur d'écran par seconde
  const fromEdge = need[0] === ex && ex !== 0 || need[1] === ey && ey !== 0;
  const maxStep = 1.2 * S0 * (dt / 1000), len = Math.hypot(need[0], need[1]), k = fromEdge ? Math.min(1, maxStep / len, 0.25) : 1;
  const [ax, ay] = R.toMap(R.W / 2, R.H / 2), [bx, by] = R.toMap(R.W / 2 + need[0] * k, R.H / 2 + need[1] * k);
  R.cam = Object.assign({}, R.cam, {
    cx: Math.max(0, Math.min(S.map.w, R.cam.cx + bx - ax)), cy: Math.max(0, Math.min(S.map.h, R.cam.cy + by - ay)),
  });
  c.scrolled = true;
  // le pion reste sous le doigt pendant que la carte défile
  const [mx, my] = R.toMap(c.x, c.y), tx = mx + (c.dx || 0), ty = my + (c.dy || 0);
  overrides[c.tokenId] = { x: tx, y: ty };
  if (now - c.lastSend > 40) { link.send({ type: 'token.move', id: c.tokenId, x: tx, y: ty }); c.lastSend = now; }
}

function endContact(e) {
  const c = contacts.get(e.pointerId);
  if (!c) return;
  contacts.delete(e.pointerId);
  lastEdgeAt = 0;
  if (!S) return;
  // la carte a défilé et rien ne suit la caméra : on garde ce cadrage plutôt que de revenir en arrière
  if (c.scrolled && !S.view.follow) link.send({ type: 'view.set', view: { cx: R.cam.cx, cy: R.cam.cy } });
  const [mx, my] = R.toMap(c.x, c.y);
  if (c.mode === 'ruler') { ruler.show = { a: c.a, b: c.b, until: performance.now() + 5000 }; return; }
  if (c.mode === 'token' || c.mode === 'physical') {
    const o = overrides[c.tokenId];
    if (o) link.send({ type: 'token.move', id: c.tokenId, x: o.x, y: o.y });
    delete overrides[c.tokenId];
    if (c.mode === 'physical') link.send({ type: 'token.upsert', token: { id: c.tokenId, lifted: true } });
  } else if (c.mode === 'draw') {
    if (c.stroke.pts.length > 1) link.send({ type: 'draw.add', stroke: c.stroke });
  } else if (c.mode === 'pending' && !c.moved && S.settings.tapPing) {
    link.send({ type: 'ping', x: mx, y: my, color: '#ffd400' });
  }
}
canvas.addEventListener('pointerup', endContact);
canvas.addEventListener('pointercancel', endContact);

// Un contact immobile assez longtemps = pion physique posé
function checkHolds() {
  if (!S) return;
  const now = performance.now(), st = S.settings;
  for (const c of contacts.values()) {
    if (!st.physicalPions || (S.party && S.party.mode === 'explore') || c.mode !== 'pending' || c.moved || now - c.t0 < st.holdMs) continue;
    const [mx, my] = R.toMap(c.x, c.y);
    // Pion physique soulevé à proximité ? on le reprend (même identité)
    let best = null, bd = st.reattachDist / R.cam.scale;
    for (const id in S.tokens) {
      const t = S.tokens[id];
      if (!t.physical || !t.lifted) continue;
      const d = Math.hypot(t.x - mx, t.y - my);
      if (d < bd) { best = t; bd = d; }
    }
    if (best) {
      link.send({ type: 'token.upsert', token: { id: best.id, x: mx, y: my, lifted: false } });
      c.tokenId = best.id;
    } else {
      const n = Object.values(S.tokens).filter((t) => t.physical).length + 1;
      const id = 'p_' + Shared.uid();
      link.send({ type: 'token.upsert', token: { id, name: 'P' + n, x: mx, y: my, size: 1, color: '#40c0ff',
        vision: st.physicalVision, physical: true, lifted: false } });
      c.tokenId = id;
    }
    c.mode = 'physical'; c.dx = 0; c.dy = 0;
  }
}

// =====================================================================
// Boucle d'affichage
// =====================================================================
// =====================================================================
// Widgets (initiative, règle) et mesure
// =====================================================================
let camScene = null;
const ruler = { armed: false, show: null };
const wEl = document.getElementById('widgets');
let wSig = '';
const RULER_SVG = '<svg viewBox="0 0 24 24"><path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/></svg>';
function renderWidgets() {
  const W = ROOT.widgets, list = (S.initiative || []).map((id) => S.tokens[id]).filter((t) => t && t.visible !== false && !t.stowed);
  const pmode = (S.party || {}).mode || 'tactic', pshow = Shared.partyMembers(S).length >= 2 || pmode === 'explore';
  const sig = JSON.stringify([W, list.map((t) => [t.id, t.name, t.color]), ruler.armed, R.W, R.H, !!S.map, pmode, pshow]);
  if (sig === wSig) return;
  wSig = sig; wEl.innerHTML = '';
  const place = (el, w) => {
    el.style.left = (w.x * R.W) + 'px'; el.style.top = (w.y * R.H) + 'px';
    el.style.transform = `rotate(${w.rot || 0}deg) scale(${w.scale || 1})`;
  };
  if (W.init.show && list.length && S.map) {
    const el = document.createElement('div');
    el.className = 'wg wg-init' + (W.init.collapsed ? ' collapsed' : '');
    el.dataset.w = 'init';
    el.innerHTML = `<header><span>Initiative</span>${W.init.collapsed ? '▸' : '▾'}</header>` + (W.init.collapsed ? '' :
      list.map((t, i) => `<div class="wg-row"><b>${i + 1}</b><i style="background:${t.color}"></i>${escapeHtml(t.name)}</div>`).join(''));
    place(el, W.init); wEl.append(el);
  }
  if (W.ruler.show && S.map && S.kind !== 'lieu') {
    const el = document.createElement('div');
    el.className = 'wg wg-ruler' + (ruler.armed ? ' armed' : '');
    el.dataset.w = 'ruler'; el.innerHTML = RULER_SVG;
    place(el, W.ruler); wEl.append(el);
  }
  if (W.party && W.party.show && S.map && pshow) {
    const el = document.createElement('div');
    el.className = 'wg wg-party'; el.dataset.w = 'party';
    el.innerHTML = `<b data-m="explore" class="${pmode === 'explore' ? 'on' : ''}">Exploration</b><b data-m="tactic" class="${pmode === 'tactic' ? 'on' : ''}">Tactique</b>`;
    place(el, W.party); wEl.append(el);
  }
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function widgetAt(x, y) {
  for (const el of wEl.children) {
    const r = el.getBoundingClientRect(), pad = 10;
    if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return el.dataset.w;
  }
  return null;
}
function drawRuler(ctx) {
  let seg = null;
  for (const c of contacts.values()) if (c.mode === 'ruler') seg = { a: c.a, b: c.b };
  if (!seg && ruler.show && performance.now() < ruler.show.until) seg = ruler.show;
  if (!seg || !S.map) return;
  const [ax, ay] = R.toScreen(seg.a[0], seg.a[1]), [bx, by] = R.toScreen(seg.b[0], seg.b[1]);
  const d = Shared.pf2Distance(S, seg.a, seg.b);
  ctx.save();
  ctx.strokeStyle = '#ffd23f'; ctx.fillStyle = '#ffd23f'; ctx.lineWidth = 5; ctx.setLineDash([14, 8]);
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
  for (const [x, y] of [[ax, ay], [bx, by]]) { ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill(); }
  const label = `${String(d.dist).replace('.', ',')} ${d.unit}  ·  ${d.cases} c`;
  ctx.translate((ax + bx) / 2, (ay + by) / 2);
  ctx.rotate(((ROOT.widgets.ruler.rot || 0) * Math.PI) / 180);
  ctx.font = 'bold 30px system-ui, sans-serif';
  const w = ctx.measureText(label).width + 28;
  ctx.fillStyle = 'rgba(15,15,20,.88)'; ctx.beginPath(); ctx.roundRect(-w / 2, -60, w, 46, 12); ctx.fill();
  ctx.fillStyle = '#ffd23f'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, 0, -37);
  ctx.restore();
}

// =====================================================================
// Vision automatique : calcul de ce que voit le groupe + mémoire d'exploration
// (la TV fait autorité : elle envoie les zones explorées au serveur)
// =====================================================================
const visState = { key: null, vis: null, masks: null, last: 0, explored: {}, lightsSent: {}, envKey: null };
// Scène envoyée au calcul de vision : les pions en cours de déplacement sont pris sous le doigt
function visionScene() {
  const tokens = {};
  for (const id in S.tokens) { const t = S.tokens[id], o = overrides[id]; tokens[id] = o ? Object.assign({}, t, { x: o.x, y: o.y }) : t; }
  return { map: { w: S.map.w, h: S.map.h }, grid: { size: S.grid.size }, walls: S.walls || [], lights: S.lights || [], light: S.light, tokens };
}
function visionKey(sc) {
  const q = (S.grid.size || 70) / 4; // la vue n'est recalculée que tous les quarts de case
  const pcs = Object.values(sc.tokens).filter((t) => t.visible !== false)
    .map((t) => [t.id, Math.round(t.x / q), Math.round(t.y / q), t.senses || '', t.light ? t.light.bright + '/' + t.light.dim : '', t.pc, t.lifted, t.stowed ? 1 : 0]);
  return JSON.stringify([S.sceneId, envKey(), pcs]);
}
function envKey() { // tout ce qui change la géométrie de la vue, hors position des pions
  const doors = (S.walls || []).filter((w) => w.t !== 'wall').map((w) => (w.open ? 1 : 0)).join('');
  return [S.sceneId, (S.walls || []).length, doors, S.light, JSON.stringify(S.lights || []), S.map && S.map.url].join('|');
}
// Le calcul (lancer de rayons) se fait dans un Worker : l'affichage n'est jamais bloqué
let visWorker = null;
try {
  visWorker = new Worker('/vision-worker.js');
  visWorker.onmessage = (e) => {
    const { id, vis, err } = e.data, req = visState.pending;
    visState.busy = false;
    if (!req || req.id !== id) return;
    if (err || !vis) { console.warn('vision (worker)', err); visState.noWorker = true; visState.key = null; return; }
    if (!S || req.sceneId !== S.sceneId) { visState.key = null; return; }
    applyVision(vis, req);
  };
  visWorker.onerror = (e) => { console.warn('vision worker', e.message); visState.noWorker = true; visState.busy = false; visState.key = null; };
} catch (_) { visState.noWorker = true; }

function updateVision() {
  if (!S.map || S.fogMode !== 'auto' || !S.fog.enabled) {
    if (visState.vis) { visState.vis = null; visState.masks = null; visState.ver = (visState.ver || 0) + 1; }
    visState.key = null; return;
  }
  const now = performance.now();
  if (visState.busy || now - visState.last < 60) return;
  const sc = visionScene(), key = visionKey(sc);
  if (key === visState.key) return;
  visState.key = key; visState.last = now;
  const req = { id: (visState.reqId = (visState.reqId || 0) + 1), sceneId: S.sceneId, t0: now };
  visState.pending = req;
  if (visWorker && !visState.noWorker) { visState.busy = true; visWorker.postMessage({ id: req.id, scene: sc }); }
  else applyVision(computeVisionData(sc), req);
}
function applyVision(data, req) {
  const tv0 = req.t0;
  const vis = attachVision(data);
  // masques de vision en basse résolution (1024 px max) : l'ombre est douce, et c'est bien plus léger pour le Pi
  const k = Math.min(1, 1024 / Math.max(S.map.w, S.map.h)), W = Math.max(1, Math.round(S.map.w * k)), H = Math.max(1, Math.round(S.map.h * k));
  const mk = (name) => {
    const c = visState[name] || (visState[name] = document.createElement('canvas'));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } // pas de réallocation à chaque mise à jour
    return c;
  };
  const bright = mk('brightCv'), dim = mk('dimCv');
  drawVisionMasks(vis, S, k, bright, dim);
  visState.vis = vis; visState.masks = { bright, dim, ver: (visState.ver = (visState.ver || 0) + 1) };
  if (typeof perf !== 'undefined') { const d = performance.now() - tv0, w = perf.win; w.vis += d; w.visN++; w.visMax = Math.max(w.visMax, d); }
  exploreFrom(vis);
}
function exploreFrom(vis) {
  const g = S.grid.size || 70, env = envKey();
  if (env !== visState.envKey) { visState.envKey = env; visState.explored = {}; visState.lightsSent = {}; }
  const send = (pts) => {
    const simp = simplifyPoly(pts, g * 0.1).map(([x, y]) => [Math.round(x), Math.round(y)]);
    if (simp.length > 2) link.send({ type: 'fog.add', op: { t: 'p', pts: simp, m: 'reveal' } });
  };
  for (const v of vis.viewers) {
    const t = v.t, last = visState.explored[t.id];
    if (last && Math.hypot(last[0] - t.x, last[1] - t.y) < g) continue; // tous les 1 case au plus
    visState.explored[t.id] = [t.x, t.y];
    let R0 = Infinity;
    if (vis.ambient === 0 && v.senses !== 'dark') R0 = t.light ? ((t.light.bright || 0) + (t.light.dim || 0)) * g : 0;
    R0 = Math.min(R0, 60 * g);
    if (R0 <= 0) continue;
    send(v.poly.map(([x, y]) => {
      const d = Math.hypot(x - t.x, y - t.y);
      return d > R0 ? [t.x + ((x - t.x) * R0) / d, t.y + ((y - t.y) * R0) / d] : [x, y];
    }));
  }
  // lumières fixes aperçues de loin dans l'obscurité : leur zone éclairée est explorée
  if (vis.ambient === 0) for (const l of vis.lights) {
    if (!l.poly || !l.id.startsWith('L') || visState.lightsSent[l.id]) continue;
    if (vis.seenAt(l.x, l.y) > 0) {
      visState.lightsSent[l.id] = true;
      send(l.poly.map(([x, y]) => { const d = Math.hypot(x - l.x, y - l.y); return d > l.rd ? [l.x + ((x - l.x) * l.rd) / d, l.y + ((y - l.y) * l.rd) / d] : [x, y]; }));
    }
  }
}

function frame() {
  const t0 = performance.now();
  refresh();
  if (S) {
    const target = R.tableCam(S, R.W, R.H);
    const dragging = [...contacts.values()].some((c) => c.mode === 'token');
    if (camScene !== S.sceneId || !R.cam.scale || (R.cam.rot || 0) !== target.rot) { R.cam = target; camScene = S.sceneId; }
    else if (dragging) edgeScroll(); // caméra figée sous le doigt, sauf près des bords : la carte défile vers où l'on va
    else { // glissement doux vers la vue cible (suivi de pion, changements de vue)
      const k = 0.18;
      const close = Math.abs(target.cx - R.cam.cx) * target.scale < 0.3 && Math.abs(target.cy - R.cam.cy) * target.scale < 0.3 && Math.abs(target.scale / R.cam.scale - 1) < 0.0005;
      if (close) R.cam = target; // arrivé : caméra figée, les calques en cache restent valides
      else R.cam = { cx: R.cam.cx + (target.cx - R.cam.cx) * k, cy: R.cam.cy + (target.cy - R.cam.cy) * k,
        scale: R.cam.scale * Math.pow(target.scale / R.cam.scale, k), rot: target.rot };
    }
    renderWidgets();
    checkHolds();
    audio.update();
    const live = [...contacts.values()].find((c) => c.mode === 'draw');
    partyTick(null);
    updateVision();
    const plan = planDraw(live);
    if (plan.skip) { perfCount('skip'); }
    else R.draw(S, {
      clip: plan.clip,
      vis: visState.vis, visMasks: visState.masks,
      tokenOverrides: overrides,
      liveStroke: live && live.stroke,
      after(ctx) {
        if (S.settings.debugTouches) {
          ctx.font = '14px monospace'; ctx.fillStyle = '#0f0';
          for (const c of contacts.values()) {
            ctx.strokeStyle = { token: '#0f0', physical: '#0af', draw: '#ff0', pending: '#fff', ignored: '#f44' }[c.mode];
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(c.x, c.y, 25, 0, Math.PI * 2); ctx.stroke();
            ctx.fillText(`${c.mode} raw(${c.raw[0] | 0},${c.raw[1] | 0}) taille ${c.size | 0}`, c.x + 30, c.y);
          }
          ctx.fillText(`contacts: ${contacts.size}  écran ${R.W}x${R.H}`, 10, 20);
        }
        partyTick(ctx);
        drawRuler(ctx);
        calib.draw(ctx);
      },
    });
  }
    perfFrame(t0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);


// ---------- Rendu à la demande : tout l'écran seulement quand c'est nécessaire,
// sinon uniquement les rectangles autour des pions qui bougent (et des flammes animées)
let stateVer = 0;
const drawn = { cam: '', ver: -1, visVer: -1, fog: '', toks: {}, lastFull: 0, lastFlame: 0 };
function tokenBoxes() {
  const out = {};
  for (const id in S.tokens) {
    const t = S.tokens[id];
    if (t.stowed) continue;
    const p = overrides[id] || t, [sx, sy] = R.toScreen(p.x, p.y);
    out[id] = [Math.round(sx), Math.round(sy), Math.round(Shared.tokenRadius(S, t) * R.cam.scale * (t.isGroup ? 1.15 : 1)), t.light && (t.light.bright || t.light.dim) ? 1 : 0];
  }
  return out;
}
function planDraw(live) {
  const now = performance.now();
  if (typeof perf !== 'undefined' && Object.keys(overrides).length) perf.win.drag = true;
  const camKey = [R.cam.cx, R.cam.cy, R.cam.scale, R.cam.rot || 0, R.W, R.H].join();
  const fogKey = S.fog ? [S.fog.rev, S.fog.ops.length, S.fog.enabled].join() : '';
  if (ruler.show && now > ruler.show.until) { ruler.show = null; R.dirty = true; }
  const animating = partyAnim.ghosts.length || partyAnim.split.length || R.pings.length || calib.active || S.settings.debugTouches || live || ruler.show
    || [...contacts.values()].some((c) => c.mode === 'ruler');
  const boxes = tokenBoxes();
  const full = R.dirty || animating || camKey !== drawn.cam || stateVer !== drawn.ver || (visState.ver || 0) !== drawn.visVer
    || fogKey !== drawn.fog || now - drawn.lastFull > 1000;
  if (full) {
    Object.assign(drawn, { cam: camKey, ver: stateVer, visVer: visState.ver || 0, fog: fogKey, toks: boxes, lastFull: now, lastFlame: now });
    R.dirty = false; perfCount('full');
    return { clip: null };
  }
  const clip = [];
  // rectangles en pixels entiers : un bord de découpe à cheval sur un pixel laisserait un liseré
  const box = ([x, y, r]) => { const p = Math.ceil(r * 1.9 + 12); clip.push([Math.floor(x - p), Math.floor(y - p), 2 * p, 2 * p]); };
  for (const id in boxes) {
    const a = boxes[id], b = drawn.toks[id];
    if (!b || a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) { box(a); if (b) box(b); }
  }
  for (const id in drawn.toks) if (!boxes[id]) box(drawn.toks[id]);
  if (now - drawn.lastFlame > 60) { // flammes : ~16 images/s suffisent
    let any = false;
    for (const id in boxes) if (boxes[id][3]) { box(boxes[id]); any = true; }
    if (any) drawn.lastFlame = now;
  }
  drawn.toks = boxes;
  if (!clip.length) return { skip: true };
  perfCount('part');
  return { clip };
}
// ---------- Compactage du brouillard : quand la liste d'opérations s'allonge, la TV en fait une image
// (noir = caché) qui remplace toutes ces opérations. Plus léger à sauvegarder, à charger et à rejouer.
let compacting = false;
setInterval(() => {
  if (compacting || !S || !S.map || !S.fog || S.fog.ops.length < 200) return;
  if (contacts.size || Object.keys(overrides).length) return; // pas pendant qu'on joue au doigt
  const f = R.fog;
  if (f.key !== (S.sceneId || '') + '|' + S.map.url + '|' + S.map.w + 'x' + S.map.h || f.rev !== S.fog.rev || f.applied !== S.fog.ops.length || f.pendingImg) return;
  const n = S.fog.ops.length, rev = S.fog.rev, sceneId = S.sceneId, old = S.fog.ops[0].t === 'img' ? S.fog.ops[0].url : null;
  compacting = true;
  f.canvas.toBlob(async (blob) => {
    try {
      if (!blob) return;
      const url = await uploadFile(new File([blob], 'brouillard.png', { type: 'image/png' }));
      link.send({ type: 'fog.compact', sceneId, url, n, rev });
      // nettoyage : l'ancienne image, et la nouvelle si le compactage a été refusé (le serveur ne supprime
      // jamais un fichier encore utilisé)
      setTimeout(() => {
        const sc = ROOT && ROOT.scenes[sceneId], used = sc && sc.fog.ops[0] && sc.fog.ops[0].url === url;
        const urls = [old, used ? null : url].filter(Boolean);
        if (urls.length) fetch('/api/discard', { method: 'POST', body: JSON.stringify({ urls }) }).catch(() => {});
      }, 5000);
    } catch (e) { console.warn('compactage du brouillard', e); } finally { compacting = false; }
  }, 'image/png');
}, 15000);

// ---------- Mesures de performance, envoyées au serveur toutes les 5 s (lisibles sur /api/perf)
const perf = { win: newWin(), hist: [], gpu: gpuInfo() };
function newWin() { return { t0: performance.now(), frames: 0, gaps: [], js: 0, jsMax: 0, vis: 0, visN: 0, visMax: 0, prof: {}, full: 0, part: 0, skip: 0 }; }
function perfCount(k) { if (typeof perf !== 'undefined') perf.win[k]++; }
R.prof = perf.win.prof;
let lastFrameAt = 0;
function perfFrame(t0) {
  const now = performance.now(), w = perf.win;
  if (lastFrameAt) w.gaps.push(now - lastFrameAt);
  lastFrameAt = now; w.frames++;
  const js = now - t0; w.js += js; w.jsMax = Math.max(w.jsMax, js);
  if (now - w.t0 < 5000) return;
  const g = w.gaps.sort((a, b) => a - b), q = (p) => +(g[Math.min(g.length - 1, Math.floor(g.length * p))] || 0).toFixed(1);
  const r1 = (v) => +v.toFixed(2), sec = (now - w.t0) / 1000;
  const rep = {
    heure: new Date().toLocaleTimeString('fr-FR'),
    boucles_par_s: r1(w.frames / sec),
    dessins_par_s: { ecran_complet: r1(w.full / sec), partiels: r1(w.part / sec), rien_a_redessiner: r1(w.skip / sec) },
    ecart_images_ms: { median: q(0.5), p95: q(0.95), max: q(1) },
    js_par_image_ms: { moyen: r1(w.js / Math.max(1, w.frames)), max: r1(w.jsMax) },
    detail_dessin_ms_par_dessin: Object.fromEntries(Object.entries(w.prof).filter(([k]) => !k.startsWith('repaint_')).map(([k, v]) => [k, r1(v / Math.max(1, w.full + w.part))])),
    calques_redessines: Object.fromEntries(Object.entries(w.prof).filter(([k]) => k.startsWith('repaint_')).map(([k, v]) => [k.slice(8), v])),
    vision: { calculs: w.visN, delai_moyen_ms: r1(w.vis / Math.max(1, w.visN)), delai_max_ms: r1(w.visMax), en_arriere_plan: !!visWorker && !visState.noWorker },
    pions_deplaces: !!w.drag,
  };
  perf.hist.push(rep); if (perf.hist.length > 24) perf.hist.shift();
  perf.win = newWin(); R.prof = perf.win.prof;
  const sc = S || {};
  link.sendRaw && link.sendRaw({ type: 'perf', data: {
    ecran: { css: `${R.W}x${R.H}`, devicePixelRatio: window.devicePixelRatio, canvas: `${R.canvas.width}x${R.canvas.height}`, screen: `${screen.width}x${screen.height}` },
    gpu: perf.gpu, navigateur: navigator.userAgent,
    scene: sc.map ? { carte: `${sc.map.w}x${sc.map.h}`, murs: (sc.walls || []).length, pions: Object.keys(sc.tokens || {}).length, lumieres: (sc.lights || []).length,
      operations_brouillard: (sc.fog && sc.fog.ops.length) || 0, vision: sc.fogMode, eclairage: sc.light } : null,
    historique: perf.hist,
  } });
}
function gpuInfo() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return 'WebGL indisponible (rendu logiciel probable)';
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  } catch (_) { return 'inconnu'; }
}
