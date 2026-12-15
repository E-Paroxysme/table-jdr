// Connexion WebSocket + moteur de rendu, partagés entre la table et le MJ.
/* global Shared */

// ---------- Connexion ----------
class Link {
  constructor(handlers) {
    this.h = handlers; // {onState, onAction, onStatus}
    this.state = null;
    this.connect();
  }
  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws.onopen = () => this.h.onStatus && this.h.onStatus(true);
    this.ws.onclose = () => {
      this.h.onStatus && this.h.onStatus(false);
      setTimeout(() => this.connect(), 1500);
    };
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'state') {
        this.state = m.state;
        this.h.onState && this.h.onState(this.state);
      } else if (m.type === 'action' && this.state) {
        if (this.h.onBefore) this.h.onBefore(m.action, this.state);
        Shared.applyAction(this.state, m.action);
        this.h.onAction && this.h.onAction(m.action, this.state);
      }
    };
  }
  sendRaw(msg) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }
  send(action) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: 'action', action }));
  }
}

async function uploadFile(file) {
  const r = await fetch('/upload', { method: 'POST', headers: { 'x-filename': file.name }, body: file });
  if (!r.ok) throw new Error(await r.text());
  return (await r.json()).url;
}

// ---------- Rendu ----------
class Renderer {
  constructor(canvas, mode) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mode = mode; // 'table' | 'mj'
    this.images = {};
    this.fog = { canvas: document.createElement('canvas'), key: null, applied: 0, rev: -1 };
    this.pings = [];
    this.W = 0; this.H = 0;
    this.cam = { cx: 0, cy: 0, scale: 1 };
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.W = this.canvas.clientWidth; this.H = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.dpr = dpr;
  }

  image(url) {
    let im = this.images[url];
    if (!im) { im = new Image(); im.onload = () => { this.dirty = true; }; im.src = url; this.images[url] = im; }
    return im.complete && im.naturalWidth ? im : null;
  }

  fitScale(map, W, H) {
    return map ? Math.min(W / map.w, H / map.h) : 1;
  }

  // Caméra de la table (dérivée de state.view et de la taille écran de la table)
  // rot = nombre de quarts de tour (sens horaire) de la carte à l'écran
  tableCam(state, W, H) {
    const rot = state.view.rot || 0, base = rot % 2 ? this.fitScale(state.map, H, W) : this.fitScale(state.map, W, H);
    return { cx: state.view.cx, cy: state.view.cy, scale: base * state.view.zoom, rot };
  }

  toScreen(x, y, cam = this.cam) {
    let dx = (x - cam.cx) * cam.scale, dy = (y - cam.cy) * cam.scale;
    switch (cam.rot || 0) { case 1: [dx, dy] = [-dy, dx]; break; case 2: [dx, dy] = [-dx, -dy]; break; case 3: [dx, dy] = [dy, -dx]; break; }
    return [dx + this.W / 2, dy + this.H / 2];
  }
  toMap(sx, sy, cam = this.cam) {
    let dx = sx - this.W / 2, dy = sy - this.H / 2;
    switch (cam.rot || 0) { case 1: [dx, dy] = [dy, -dx]; break; case 2: [dx, dy] = [-dx, -dy]; break; case 3: [dx, dy] = [-dy, dx]; break; }
    return [dx / cam.scale + cam.cx, dy / cam.scale + cam.cy];
  }
  // Place le contexte en coordonnées carte (pour l'image, la grille et le brouillard)
  mapSpace(ctx, cam = this.cam) {
    ctx.translate(this.W / 2, this.H / 2);
    ctx.rotate(((cam.rot || 0) * Math.PI) / 2);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-cam.cx, -cam.cy);
  }

  addPing(x, y, color) {
    this.pings.push({ x, y, color: color || '#ff3b3b', t: performance.now() });
  }

  // --- Fog of war : canvas hors-écran en coordonnées carte ---
  updateFog(state) {
    const f = this.fog, map = state.map;
    if (!map) return;
    const key = (state.sceneId || '') + '|' + map.url + '|' + map.w + 'x' + map.h;
    if (f.key !== key || f.rev !== state.fog.rev || f.applied > state.fog.ops.length) {
      const k = Math.min(1, 2048 / Math.max(map.w, map.h));
      f.canvas.width = Math.max(1, Math.round(map.w * k));
      f.canvas.height = Math.max(1, Math.round(map.h * k));
      f.k = k; f.key = key; f.rev = state.fog.rev; f.applied = 0; f.pendingImg = null;
    }
    const c = f.canvas.getContext('2d');
    const ops = state.fog.ops;
    for (; f.applied < ops.length; f.applied++) {
      const op = ops[f.applied], k = f.k;
      if (op.t === 'img') { // brouillard compacté : une image (noir = caché, transparent = découvert)
        c.globalCompositeOperation = 'source-over';
        const im = this.image(op.url);
        if (!im) { // en attendant l'image, tout reste caché ; on reprendra ici à l'image suivante
          if (f.pendingImg !== op.url) { f.pendingImg = op.url; c.fillStyle = '#000'; c.fillRect(0, 0, f.canvas.width, f.canvas.height); }
          break;
        }
        f.pendingImg = null;
        c.clearRect(0, 0, f.canvas.width, f.canvas.height);
        c.drawImage(im, 0, 0, f.canvas.width, f.canvas.height);
        continue;
      }
      if (op.t === 'reset') {
        c.globalCompositeOperation = 'source-over';
        c.clearRect(0, 0, f.canvas.width, f.canvas.height);
        if (op.m === 'hide') { c.fillStyle = '#000'; c.fillRect(0, 0, f.canvas.width, f.canvas.height); }
        continue;
      }
      c.globalCompositeOperation = op.m === 'reveal' ? 'destination-out' : 'source-over';
      if (op.t === 'c') {
        const x = op.x * k, y = op.y * k, r = op.r * k;
        const g = c.createRadialGradient(x, y, r * 0.75, x, y, r);
        g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = op.m === 'reveal' ? g : '#000';
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      } else if (op.t === 'p' && op.pts && op.pts.length > 2) {
        c.fillStyle = '#000'; c.beginPath();
        op.pts.forEach(([x, y], i) => (i ? c.lineTo(x * k, y * k) : c.moveTo(x * k, y * k)));
        c.closePath(); c.fill();
      } else if (op.t === 'r') {
        c.fillStyle = '#000';
        c.fillRect(op.x * k, op.y * k, op.w * k, op.h * k);
      }
    }
    c.globalCompositeOperation = 'source-over';
  }

  // Halo chaud et légèrement vacillant autour des sources de lumière, arrêté par les murs
  drawHalos(ctx, vis) {
    const now = performance.now() / 1000;
    const TINT = { fire: [255, 150, 60], magic: [120, 170, 255], eerie: [120, 255, 150] };
    for (const l of vis.lights) {
      if (!l.poly || !l.rd) continue;
      const [r, g, b] = TINT[l.tint] || TINT.fire;
      const seed = (l.id.charCodeAt(1) || 0) * 1.7;
      let flick = l.tint === 'fire' || !l.tint ? 0.85 + 0.1 * Math.sin(now * 7.3 + seed) + 0.05 * Math.sin(now * 17.1 + seed * 2) : 0.95 + 0.05 * Math.sin(now * 2 + seed);
      if (this.calmHalos) flick = 0.9; // halo fixe : évite de redessiner tout l'écran à chaque image
      const [cx, cy] = this.toScreen(l.x, l.y), R0 = l.rd * this.cam.scale * (0.97 + 0.03 * flick);
      ctx.save();
      ctx.beginPath();
      l.poly.forEach(([x, y], i) => { const [sx, sy] = this.toScreen(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      ctx.closePath(); ctx.clip();
      const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, R0);
      const a0 = l.tint === 'fire' || !l.tint ? 0.28 : 0.38;
      grd.addColorStop(0, `rgba(${r},${g},${b},${a0 * flick})`);
      grd.addColorStop(0.5, `rgba(${r},${g},${b},${a0 * 0.45 * flick})`);
      grd.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(cx, cy, R0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  // Calque mis en cache à la taille de l'écran : redessiné seulement quand sa clé change
  // (la caméra ne bouge pas pendant qu'on déplace un pion : on ne recopie alors qu'une image)
  layer(name, key, paint) {
    const L = (this.layers || (this.layers = {}))[name] || (this.layers[name] = { cv: document.createElement('canvas'), key: null });
    const cw = this.canvas.width, ch = this.canvas.height;
    if (L.cv.width !== cw || L.cv.height !== ch) { L.cv.width = cw; L.cv.height = ch; L.key = null; }
    if (L.key !== key) {
      const c = L.cv.getContext('2d');
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cw, ch);
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      paint(c); L.key = key;
      if (this.prof) this.prof['repaint_' + name] = (this.prof['repaint_' + name] || 0) + 1;
    }
    const ctx = this.ctx;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.drawImage(L.cv, 0, 0); ctx.restore();
  }

  // extra.clip = [[x, y, w, h], …] : ne redessine que ces rectangles (le reste de l'image est conservé)
  draw(state, extra = {}) {
    if (!extra.clip) return this.drawAll(state, extra);
    const ctx = this.ctx;
    const d = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    ctx.beginPath(); // découpe en pixels physiques entiers (pas de bord anticrénelé)
    for (const [x, y, w, h] of extra.clip) {
      const x0 = Math.floor(x * d), y0 = Math.floor(y * d);
      ctx.rect(x0, y0, Math.ceil((x + w) * d) - x0, Math.ceil((y + h) * d) - y0);
    }
    ctx.clip();
    this.drawAll(state, extra);
    ctx.restore();
  }

  drawAll(state, extra = {}) {
    const ctx = this.ctx, cam = this.cam, s = cam.scale;
    // mesure facultative du temps de chaque étape (this.prof = {} pour l'activer)
    const pf = this.prof; let pt = pf ? performance.now() : 0;
    const lap = pf ? (k) => { const n = performance.now(); pf[k] = (pf[k] || 0) + n - pt; pt = n; } : () => {};
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.W, this.H);
    if (!state) return;
    const map = state.map;
    const isMJ = this.mode === 'mj';

    if (map) {
      const im = this.image(map.url);
      const g = extra.gridPreview ? Object.assign({}, state.grid, extra.gridPreview) : state.grid;
      const showGrid = (g.show || extra.gridPreview) && g.size * s > 4;
      // la carte est dessinée directement, en une seule passe : l'image d'origine fait office de « carte prête »
      // (plus de copie à la taille de l'écran à refaire à chaque mouvement de caméra)
      const c = ctx;
      c.save(); this.mapSpace(c);
      if (im) c.drawImage(im, 0, 0, map.w, map.h);
      if (showGrid) { // grille
        c.strokeStyle = g.color; c.globalAlpha = g.alpha; c.lineWidth = 1 / s;
        c.beginPath();
        for (let x = ((g.offX % g.size) + g.size) % g.size; x <= map.w; x += g.size) { c.moveTo(x, 0); c.lineTo(x, map.h); }
        for (let y = ((g.offY % g.size) + g.size) % g.size; y <= map.h; y += g.size) { c.moveTo(0, y); c.lineTo(map.w, y); }
        c.stroke();
      }
      c.restore();
    }

    // Dessins
    const strokes = state.drawings.concat(extra.liveStroke ? [extra.liveStroke] : []);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const st of strokes) {
      if (!st.pts || st.pts.length < 2) continue;
      ctx.strokeStyle = st.color; ctx.lineWidth = Math.max(1, st.w * s);
      ctx.beginPath();
      st.pts.forEach((p, i) => { const [x, y] = this.toScreen(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
    }

    lap('carte');
    if (extra.vis && extra.vis.ambient < 2 && !isMJ) this.drawHalos(ctx, extra.vis);
    lap('halos');

    // Pions (sous le fog : les pions cachés dans le brouillard restent invisibles côté table)
    // En vision auto sur la TV, les PJ sont dessinés AU-DESSUS du brouillard : les joueurs voient toujours leurs pions.
    const overrides = extra.tokenOverrides || {};
    const pcOnTop = !isMJ && !!extra.vis;
    const drawToken = (id, t, pos) => {
      const [x, y] = this.toScreen(pos.x, pos.y);
      const r = Math.max(6, Shared.tokenRadius(state, t) * s);
      ctx.save();
      ctx.globalAlpha = t.visible === false ? 0.45 : t.lifted ? 0.4 : 1;
      if (t.isGroup) {
        // pion Groupe : disque sombre cerclé d'or, une pastille par membre
        const members = (t.members || []).map((mid) => state.tokens[mid]).filter(Boolean);
        ctx.fillStyle = '#1b1b22'; ctx.strokeStyle = '#e0b030'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, r * 1.15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        members.forEach((m, i) => {
          const a = -Math.PI / 2 + (i / Math.max(1, members.length)) * Math.PI * 2;
          ctx.fillStyle = m.color; ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.28, 0, Math.PI * 2); ctx.fill();
        });
      } else if (t.physical) {
        ctx.setLineDash([6, 5]); ctx.lineWidth = 3; ctx.strokeStyle = t.color;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      } else {
        ctx.fillStyle = t.color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#000'; ctx.font = `bold ${Math.round(r * 0.8)}px sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText((t.name || '?').slice(0, 2), x, y + 1);
      }
      if (t.light && (t.light.bright || t.light.dim)) drawFlame(ctx, x + r * 0.75, y - r * 0.75, Math.max(5, r * 0.42), id);
      if (isMJ && extra.selected === id) {
        ctx.setLineDash([]); ctx.strokeStyle = '#4af'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, r + 5, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    };
    const later = [];
    for (const id in state.tokens) {
      const t = state.tokens[id];
      if (t.stowed) continue; // rangé dans le pion Groupe
      if (!isMJ && t.visible === false) continue;
      const pos = overrides[id] || t;
      if (pcOnTop && isPC(t)) { later.push([id, t, pos]); continue; }
      // vision auto : sur la TV, un monstre n'apparaît que si le groupe le voit
      if (!isMJ && extra.vis && extra.vis.seenAt(pos.x, pos.y) === 0) continue;
      drawToken(id, t, pos);
    }

    lap('pions');
    // Fog
    if (map && state.fog.enabled && !extra.noFog) {
      this.updateFog(state);
      // vision auto : zones explorées mais hors de vue = assombries ; pénombre = un peu assombrie
      if (extra.visMasks && !isMJ) {
        const { bright, dim, ver } = extra.visMasks, sh = this.shade || (this.shade = document.createElement('canvas'));
        if (this.shadeVer !== ver) { // l'ombre n'est recalculée que quand la vision change, pas à chaque image
          this.shadeVer = ver;
          if (sh.width !== bright.width || sh.height !== bright.height) { sh.width = bright.width; sh.height = bright.height; }
          const c = sh.getContext('2d');
          c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.fillStyle = '#000'; c.fillRect(0, 0, sh.width, sh.height);
          c.globalCompositeOperation = 'destination-out';
          c.globalAlpha = 0.5; c.drawImage(dim, 0, 0);
          c.globalAlpha = 1; c.drawImage(bright, 0, 0);
          c.globalCompositeOperation = 'source-over';
        }
      }
      // ombre + brouillard réunis dans une image à l'échelle de la carte (refaite seulement quand la vision
      // ou le brouillard changent), puis posée en une seule passe, quelle que soit la position de la caméra
      const useShade = !!(extra.visMasks && !isMJ), alpha = isMJ ? state.settings.fogOpacityMJ : 1;
      const fc = this.fogComp || (this.fogComp = document.createElement('canvas'));
      const fkey = [useShade && this.shadeVer, this.fog.key, this.fog.rev, this.fog.applied, this.fog.pendingImg, alpha].join('|');
      if (this.fogCompKey !== fkey) {
        this.fogCompKey = fkey;
        if (fc.width !== this.fog.canvas.width || fc.height !== this.fog.canvas.height) { fc.width = this.fog.canvas.width; fc.height = this.fog.canvas.height; }
        const c = fc.getContext('2d');
        c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.clearRect(0, 0, fc.width, fc.height);
        if (useShade) { c.globalAlpha = 0.65; c.drawImage(this.shade, 0, 0, fc.width, fc.height); }
        c.globalAlpha = alpha; c.drawImage(this.fog.canvas, 0, 0);
        c.globalAlpha = 1;
        if (this.prof) this.prof.repaint_fog = (this.prof.repaint_fog || 0) + 1;
      }
      ctx.save(); this.mapSpace(ctx); ctx.drawImage(fc, 0, 0, map.w, map.h); ctx.restore();
    }

    lap('brouillard');
    for (const [id, t, pos] of later) drawToken(id, t, pos);

    // Sons (MJ uniquement)
    if (isMJ) {
      for (const id in state.sounds) {
        const so = state.sounds[id];
        const [x, y] = this.toScreen(so.x, so.y);
        ctx.save();
        if (so.radius > 0) {
          ctx.setLineDash([4, 6]); ctx.strokeStyle = so.playing ? '#6f6' : '#888';
          ctx.beginPath(); ctx.arc(x, y, so.radius * state.grid.size * s, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.fillStyle = so.playing ? '#2a2' : '#555';
        ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '14px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('♪', x, y + 1);
        ctx.restore();
      }
    }

    // Pings animés
    const now = performance.now();
    this.pings = this.pings.filter((p) => now - p.t < 2000);
    for (const p of this.pings) {
      const k = (now - p.t) / 2000;
      const [x, y] = this.toScreen(p.x, p.y);
      ctx.save();
      ctx.strokeStyle = p.color; ctx.lineWidth = 4;
      for (let i = 0; i < 3; i++) {
        const kk = (k + i / 3) % 1;
        ctx.globalAlpha = 1 - kk;
        ctx.beginPath(); ctx.arc(x, y, 10 + kk * 80, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1 - k; ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    lap('pions');
    if (extra.after) extra.after(ctx);
    lap('reste');
  }
}

// ---------- Détection automatique de la grille ----------
// Cherche des lignes fines qui se répètent régulièrement (autocorrélation des profils),
// puis affine la période et le décalage. Renvoie null si aucune grille fiable.
function detectGrid(img) {
  const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.round(img.naturalWidth * k), H = Math.round(img.naturalHeight * k);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0, W, H);
  const d = cx.getImageData(0, 0, W, H).data;
  const g = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];

  // profil : écart au flou local (5 px) perpendiculairement aux lignes cherchées
  function profile(vertical) {
    const n = vertical ? W : H, m = vertical ? H : W, p = new Float32Array(n);
    for (let a = 0; a < n; a++) {
      let s = 0;
      for (let b = 0; b < m; b++) {
        const at = (u) => (vertical ? g[b * W + u] : g[u * W + b]);
        const lo = Math.max(0, a - 2), hi = Math.min(n - 1, a + 2);
        let mean = 0; for (let u = lo; u <= hi; u++) mean += at(u);
        mean /= hi - lo + 1;
        s += Math.abs(at(a) - mean);
      }
      p[a] = s / m;
    }
    // retire les variations lentes (fenêtre de 61)
    const q = new Float32Array(n);
    for (let a = 0; a < n; a++) {
      const lo = Math.max(0, a - 30), hi = Math.min(n - 1, a + 30);
      let s = 0; for (let u = lo; u <= hi; u++) s += p[u];
      q[a] = p[a] - s / (hi - lo + 1);
    }
    return q;
  }
  function autocorr(p, lo, hi) {
    const n = p.length; let m = 0; for (const v of p) m += v; m /= n;
    const c = Array.from(p, (v) => v - m);
    let e0 = 0; for (const v of c) e0 += v * v;
    const ac = new Float32Array(hi + 2);
    for (let l = lo - 1; l <= hi + 1; l++) { let s = 0; for (let i = 0; i + l < n; i++) s += c[i] * c[i + l]; ac[l] = s / (e0 + 1e-9); }
    let lag = lo; for (let l = lo; l <= hi; l++) if (ac[l] > ac[lag]) lag = l;
    for (const div of [2, 3]) {
      const i = Math.round(lag / div);
      if (i >= lo && Math.max(ac[i - 1], ac[i], ac[i + 1]) > 0.8 * ac[lag]) { lag = i; break; }
    }
    return { lag, score: ac[lag] };
  }
  function folded(p, per, nb = 64) {
    const bins = new Float32Array(nb), cnt = new Float32Array(nb);
    for (let i = 0; i < p.length; i++) { const b = Math.floor(((i % per) / per) * nb); bins[b] += p[i]; cnt[b]++; }
    for (let b = 0; b < nb; b++) bins[b] /= Math.max(1, cnt[b]);
    return bins;
  }
  const median = (a) => Float32Array.from(a).sort()[a.length >> 1];
  function refine(p, lag) {
    let best = [-Infinity, lag, 0];
    for (let per = lag - 1.5; per <= lag + 1.5; per += 0.02) {
      const f = folded(p, per); let mx = 0; for (let b = 1; b < f.length; b++) if (f[b] > f[mx]) mx = b;
      const kk = f[mx] - median(f);
      if (kk > best[0]) best = [kk, per, (mx / f.length) * per];
    }
    return best;
  }
  function halve(p, per, off) {
    while (per / 2 >= 12) {
      const f = folded(p, per), nb = f.length, med = median(f);
      const i0 = Math.floor((off / per) * nb) % nb, i1 = (i0 + nb / 2) % nb;
      const pick = (i, r) => { let m = -Infinity; for (let d = -r; d <= r; d++) m = Math.max(m, f[(i + d + nb) % nb]); return m - med; };
      if (pick(i1, 2) > 0.45 * pick(i0, 1)) { const r = refine(p, per / 2); per = r[1]; off = r[2]; } else break;
    }
    return [per, off];
  }
  const px = profile(true), py = profile(false);
  const ax = autocorr(px, 12, Math.min(250, Math.floor(W / 3))), ay = autocorr(py, 12, Math.min(250, Math.floor(H / 3)));
  let [, perx, offx] = refine(px, ax.lag), [, pery, offy] = refine(py, ay.lag);
  [perx, offx] = halve(px, perx, offx); [pery, offy] = halve(py, pery, offy);
  const conf = Math.min(ax.score, ay.score);
  // netteté : une vraie grille donne un pic étroit dans le profil plié (lignes fines)
  const sharp = (p, per) => {
    const f = folded(p, per), med = median(f); let mx = -Infinity; for (const v of f) mx = Math.max(mx, v);
    let n = 0; for (const v of f) if (v - med > 0.5 * (mx - med)) n++;
    return n / f.length;
  };
  // largeur du pic en pixels : une ligne de grille fait quelques pixels, un motif de décor bien plus
  const width = Math.max(sharp(px, perx) * perx, sharp(py, pery) * pery);
  if (window.DBG) console.log(JSON.stringify({ conf, perx, pery, width }));
  const ok = conf > 0.3 && Math.abs(perx - pery) < 0.03 * perx && width < 7;
  if (!ok) return null;
  const size = (perx + pery) / 2 / k;
  return { size, offX: (offx / k) % size, offY: (offy / k) % size, conf };
}

// Réduit une image trop grande (côté max) avant envoi ; renvoie {file, w, h, img}
async function prepareImage(file, maxSide = 4096) {
  const img = await new Promise((res, rej) => {
    const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('image illisible'));
    im.src = URL.createObjectURL(file);
  });
  const w0 = img.naturalWidth, h0 = img.naturalHeight, k = Math.min(1, maxSide / Math.max(w0, h0));
  if (k === 1) return { file, w: w0, h: h0, img, resized: false };
  const w = Math.round(w0 * k), h = Math.round(h0 * k);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(img, 0, 0, w, h);
  const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.9));
  const out = new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  const img2 = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = URL.createObjectURL(out); });
  return { file: out, w, h, img: img2, resized: true, from: [w0, h0] };
}

// ---------- Vision : polygone de visibilité (murs + portes fermées) ----------
// Lancer de rayons vers chaque extrémité de mur, accéléré par une grille de « seaux ».
class VisionIndex {
  constructor(scene) {
    const W = scene.map.w, H = scene.map.h;
    this.W = W; this.H = H;
    const segs = [], gs = scene.grid.size || 70;
    // chaque segment est légèrement prolongé pour boucher les micro-interstices entre murs détectés
    // (les portes un peu plus, pour rejoindre les murs de part et d'autre)
    const ext = (x1, y1, x2, y2, e) => {
      const L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = ((x2 - x1) / L) * e, uy = ((y2 - y1) / L) * e;
      return [x1 - ux, y1 - uy, x2 + ux, y2 + uy];
    };
    for (const w of scene.walls || []) {
      if (w.t !== 'wall' && w.open) continue; // porte ouverte : laisse passer la vue
      segs.push(ext(w.x1, w.y1, w.x2, w.y2, w.t === 'wall' ? 2 : gs * 0.25));
    }
    segs.push([0, 0, W, 0], [W, 0, W, H], [W, H, 0, H], [0, H, 0, 0]); // bords de la carte
    this.segs = segs;
    this.B = Math.max(64, (scene.grid.size || 70) * 3);
    this.cols = Math.ceil(W / this.B) + 1; this.rows = Math.ceil(H / this.B) + 1;
    this.buckets = new Map();
    segs.forEach((s, i) => {
      const c0 = Math.floor(Math.min(s[0], s[2]) / this.B), c1 = Math.floor(Math.max(s[0], s[2]) / this.B);
      const r0 = Math.floor(Math.min(s[1], s[3]) / this.B), r1 = Math.floor(Math.max(s[1], s[3]) / this.B);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const k = r * this.cols + c; let b = this.buckets.get(k); if (!b) this.buckets.set(k, (b = [])); b.push(i);
      }
    });
    const pts = new Map();
    for (const s of segs) for (const [x, y] of [[s[0], s[1]], [s[2], s[3]]]) pts.set(Math.round(x) + ',' + Math.round(y), [x, y]);
    this.points = [...pts.values()];
    this.stamp = new Int32Array(segs.length); this.tick = 0;
  }
  // distance au premier mur le long d'un rayon (dx, dy unitaire)
  cast(ox, oy, dx, dy, maxD) {
    const B = this.B, segs = this.segs;
    let c = Math.floor(ox / B), r = Math.floor(oy / B);
    const stepC = dx > 0 ? 1 : -1, stepR = dy > 0 ? 1 : -1;
    const tDeltaX = dx !== 0 ? Math.abs(B / dx) : Infinity, tDeltaY = dy !== 0 ? Math.abs(B / dy) : Infinity;
    let tMaxX = dx !== 0 ? ((dx > 0 ? (c + 1) * B - ox : ox - c * B) / Math.abs(dx)) : Infinity;
    let tMaxY = dy !== 0 ? ((dy > 0 ? (r + 1) * B - oy : oy - r * B) / Math.abs(dy)) : Infinity;
    let best = maxD;
    const tk = ++this.tick;
    for (let guard = 0; guard < 4000; guard++) {
      const b = this.buckets.get(r * this.cols + c);
      if (b) for (const i of b) {
        if (this.stamp[i] === tk) continue;
        this.stamp[i] = tk;
        if (this.ignore && this.ignore[i]) continue;
        const s = segs[i];
        const ex = s[2] - s[0], ey = s[3] - s[1];
        const den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-12) continue;
        const qx = s[0] - ox, qy = s[1] - oy;
        const t = (qx * ey - qy * ex) / den, u = (qx * dy - qy * dx) / den;
        if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9 && t < best) best = t;
      }
      const tExit = Math.min(tMaxX, tMaxY);
      if (best <= tExit || tExit > maxD) break;
      if (tMaxX < tMaxY) { tMaxX += tDeltaX; c += stepC; } else { tMaxY += tDeltaY; r += stepR; }
      if (c < -1 || r < -1 || c > this.cols || r > this.rows) break;
    }
    return best;
  }
  // polygone visible depuis (ox, oy), limité à maxD (Infinity = sans limite)
  // ignoreR > 0 : ignore les murs à moins de ignoreR du point (pion posé sur un obstacle)
  polygon(ox, oy, maxD = Infinity, ignoreR = 0) {
    this.ignore = null;
    if (ignoreR > 0) {
      this.ignore = new Uint8Array(this.segs.length);
      this.segs.forEach((sg, i) => {
        const ex = sg[2] - sg[0], ey = sg[3] - sg[1], L = ex * ex + ey * ey || 1;
        const t = Math.max(0, Math.min(1, ((ox - sg[0]) * ex + (oy - sg[1]) * ey) / L));
        if (Math.hypot(ox - (sg[0] + t * ex), oy - (sg[1] + t * ey)) < ignoreR && i < this.segs.length - 4) this.ignore[i] = 1;
      });
    }
    const lim = Math.min(maxD, Math.hypot(this.W, this.H));
    const angles = [];
    for (const [x, y] of this.points) {
      const d = Math.hypot(x - ox, y - oy);
      if (d > lim + 1) continue;
      const a = Math.atan2(y - oy, x - ox);
      angles.push(a - 1e-4, a, a + 1e-4);
    }
    const n = isFinite(maxD) ? 64 : 16; // pour suivre l'arc du cercle de portée
    for (let i = 0; i < n; i++) angles.push(-Math.PI + (i / n) * 2 * Math.PI);
    angles.sort((a, b) => a - b);
    const out = [];
    for (const a of angles) {
      const dx = Math.cos(a), dy = Math.sin(a);
      const t = this.cast(ox, oy, dx, dy, lim);
      out.push([ox + dx * t, oy + dy * t]);
    }
    return out;
  }
}
function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// simplification (Ramer-Douglas-Peucker) pour alléger les zones explorées envoyées au serveur
function simplifyPoly(pts, eps) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1;
    let md = -1, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Calcul de ce que voit le groupe (personnages joueurs) selon les règles PF2e
// Lumière : 2 = vive, 1 = faible, 0 = obscurité.
const SENSES = { normal: 'Normale', lowlight: 'Vision nocturne', dark: 'Vision dans le noir' };
// Vision complète (données + fonctions de test)
function computeVision(scene) { return attachVision(computeVisionData(scene)); }
// Partie lourde, sans fonctions : peut tourner dans un Worker (vision-worker.js)
function computeVisionData(scene) {
  const g = scene.grid.size || 70, idx = new VisionIndex(scene);
  const ambient = { bright: 2, dim: 1, dark: 0 }[scene.light || 'bright'];
  // sources : lumières fixes + pions qui portent une lumière
  const lights = [];
  for (const l of scene.lights || []) lights.push({ x: l.x, y: l.y, rb: (l.bright || 0) * g, rd: ((l.bright || 0) + (l.dim || 0)) * g, id: 'L' + l.id, tint: l.tint || 'fire' });
  for (const t of Object.values(scene.tokens)) {
    if (t.light && (t.light.bright || t.light.dim) && t.visible !== false && !t.lifted && !t.stowed) {
      lights.push({ x: t.x, y: t.y, rb: (t.light.bright || 0) * g, rd: ((t.light.bright || 0) + (t.light.dim || 0)) * g, id: 'T' + t.id, tint: 'fire' });
    }
  }
  if (ambient < 2) for (const l of lights) l.poly = l.rd > 0 ? idx.polygon(l.x, l.y, l.rd) : null;
  const pcs = Object.values(scene.tokens).filter((t) => isPC(t) && t.visible !== false && !t.lifted && !t.stowed);
  const area = (p) => Math.abs(p.reduce((a, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return a + x * y2 - x2 * y; }, 0) / 2);
  const viewers = pcs.map((t) => {
    let poly = idx.polygon(t.x, t.y);
    // pion posé sur un obstacle (gravats, mur détecté de travers) : on ignore les murs qui le touchent
    if (area(poly) < 2 * g * g) poly = idx.polygon(t.x, t.y, Infinity, g * 1.5);
    return { t: { id: t.id, x: t.x, y: t.y, light: t.light || null }, senses: t.senses || 'normal', poly };
  });
  return { ambient, lights, viewers };
}
// Ajoute lightAt / seenAt aux données de vision
function attachVision(vis) {
  const { ambient, lights, viewers } = vis;
  const lightAt = (x, y) => {
    let lv = ambient;
    if (lv === 2) return 2;
    for (const l of lights) {
      if (!l.poly) continue;
      const d = Math.hypot(x - l.x, y - l.y);
      if (d > l.rd || !pointInPoly(x, y, l.poly)) continue;
      lv = Math.max(lv, d <= l.rb ? 2 : 1);
      if (lv === 2) break;
    }
    return lv;
  };
  // niveau vu en (x, y) : 2 = net, 1 = pénombre, 0 = non vu
  const seenAt = (x, y) => {
    let best = 0;
    for (const v of viewers) {
      if (!pointInPoly(x, y, v.poly)) continue;
      if (v.senses === 'dark') return 2;
      const lv = lightAt(x, y);
      const s = lv === 2 ? 2 : lv === 1 ? (v.senses === 'lowlight' ? 2 : 1) : 0;
      if (s > best) best = s;
      if (best === 2) return 2;
    }
    return best;
  };
  return { ambient, lights, viewers, lightAt, seenAt };
}
// personnage joueur : marqué comme tel, ou pion physique, ou (ancien format) pion avec une vision
function isPC(t) { return t.isGroup === true || t.pc === true || t.physical === true || (t.pc === undefined && (t.vision || 0) > 0); }

// Dessine les masques « vu net » et « vu en pénombre » sur deux canvas (coordonnées carte * k)
function drawVisionMasks(vis, scene, k, brightCv, dimCv) {
  const g = scene.grid.size || 70;
  for (const cv of [brightCv, dimCv]) { const c = cv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); }
  const B = brightCv.getContext('2d'), D = dimCv.getContext('2d');
  const path = (c, poly) => { c.beginPath(); poly.forEach(([x, y], i) => (i ? c.lineTo(x * k, y * k) : c.moveTo(x * k, y * k))); c.closePath(); };
  for (const v of vis.viewers) {
    for (const [c, lvl] of [[B, 2], [D, 1]]) {
      c.save(); path(c, v.poly); c.clip(); c.fillStyle = '#fff';
      const full = vis.ambient === 2 || v.senses === 'dark' || (vis.ambient === 1 && (lvl === 1 || v.senses === 'lowlight'));
      if (full) { c.fillRect(0, 0, c.canvas.width, c.canvas.height); c.restore(); continue; }
      for (const l of vis.lights) {
        if (!l.poly) continue;
        c.save(); path(c, l.poly); c.clip(); c.beginPath();
        const r = lvl === 2 && v.senses !== 'lowlight' ? l.rb : l.rd;
        if (r > 0) { c.arc(l.x * k, l.y * k, r * k, 0, Math.PI * 2); c.fill(); }
        c.restore();
      }
      c.restore();
    }
  }
  return g;
}

// Petite flamme animée (pion qui porte une torche)
function drawFlame(ctx, x, y, size, seedStr) {
  const t = performance.now() / 1000, seed = String(seedStr).length * 1.3;
  const k = 1 + 0.12 * Math.sin(t * 9 + seed) + 0.06 * Math.sin(t * 23 + seed);
  const h = size * 1.6 * k, w = size * 0.9;
  ctx.save();
  ctx.setLineDash([]); ctx.globalAlpha = 1;
  // manche de la torche : petit bâton incliné sous la flamme
  ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2.5, size * 0.38);
  ctx.strokeStyle = 'rgba(0,0,0,.6)';
  ctx.beginPath(); ctx.moveTo(x - size * 0.05, y + size * 0.45); ctx.lineTo(x - size * 0.55, y + size * 1.75); ctx.stroke();
  ctx.lineWidth = Math.max(1.6, size * 0.26); ctx.strokeStyle = '#8a5a2b';
  ctx.beginPath(); ctx.moveTo(x - size * 0.05, y + size * 0.45); ctx.lineTo(x - size * 0.55, y + size * 1.75); ctx.stroke();
  const grd = ctx.createLinearGradient(x, y + size * 0.6, x, y - h * 0.6);
  grd.addColorStop(0, '#e8551f'); grd.addColorStop(0.6, '#f4a623'); grd.addColorStop(1, '#ffe27a');
  ctx.fillStyle = grd;
  ctx.beginPath();
  ctx.moveTo(x, y + size * 0.6);
  ctx.quadraticCurveTo(x - w, y, x, y - h * 0.6);
  ctx.quadraticCurveTo(x + w, y, x, y + size * 0.6);
  ctx.fill();
  ctx.restore();
}
