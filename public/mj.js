// Télécommande MJ (téléphone / tablette).
/* global Shared, Link, Renderer, uploadFile */
const $ = (s) => document.querySelector(s);
// append() ignore les éléments absents (null) au lieu d'afficher « null »
const nativeAppend = Element.prototype.append;
Element.prototype.append = function (...kids) { return nativeAppend.apply(this, kids.flat(Infinity).filter((k) => k != null && k !== false)); };
const canvas = $('#c');
const R = new Renderer(canvas, 'mj');
const PREP = location.pathname.startsWith('/prep'); // mise en page PC pour préparer les scènes
let ROOT = null; // état complet (toutes les scènes)
let S = null;    // vue de la scène affichée ici

const ui = {
  tool: 'play', prevTool: 'play', selected: null, selSound: null, sheet: null, editScene: null, rulerArmed: false,
  fogMode: 'reveal', fogShape: 'brush', brush: 2, drawColor: '#ff5d5d',
};
let liveStroke = null, liveRect = null, gridPreview = null, measureBox = null;
const overrides = {};
let camInit = false, lastSig = '';

// ===================================================================== Icônes
const I = {
  play: '<circle cx="12" cy="5.5" r="2.8"/><path d="M9.5 9.5h5l1.2 8h-7.4z"/><path d="M7 20.5h10"/>',
  fog: '<path d="M7 17h10.5a3.5 3.5 0 0 0 .4-7A6 6 0 0 0 6.3 11 3 3 0 0 0 7 17z"/><path d="M5 20.5h14"/>',
  draw: '<path d="M4 20l1-4L16.5 4.5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  sound: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8.5 20.5h7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r=".6"/><circle cx="3.5" cy="12" r=".6"/><circle cx="3.5" cy="18" r=".6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  circle: '<circle cx="12" cy="12" r="7"/>',
  rect: '<rect x="5" y="6" width="14" height="12" rx="1"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  ruler: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>',
  init: '<path d="M10 6h11M10 12h11M10 18h11"/><path d="M4 5l1.5-1v5M3.5 12.5a1.5 1.5 0 1 1 2.5 1.2L3.5 16H6.5M3.5 18.5h2.2a1.2 1.2 0 0 1 0 2.4H3.5"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24">${I[n]}</svg>`;

// ===================================================================== Mini-DOM
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e[k] = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
const pill = (content, onclick, cls = '') =>
  h('button', { class: 'pill ' + cls, onclick, html: I[content] ? icon(content) : null }, I[content] ? null : content);
const sep = () => h('span', { class: 'sep' });
const btn = (label, onclick, cls = '') => h('button', { class: 'btn ' + cls, onclick }, label);
function field(label, sub, ...right) {
  return h('div', { class: 'field' }, h('label', {}, label, sub ? h('small', {}, sub) : null), ...right);
}
function toggle(label, val, onChange, sub) {
  const inp = h('input', { type: 'checkbox' }); inp.checked = !!val;
  inp.onchange = () => onChange(inp.checked);
  return field(label, sub, h('span', { class: 'sw' }, inp, h('span')));
}
function slider(label, val, min, max, step, onInput, fmt = (v) => v) {
  const out = h('span', { class: 'val' }, String(fmt(val)));
  const inp = h('input', { type: 'range', min, max, step, value: val });
  inp.oninput = () => { const v = Number(inp.value); out.textContent = fmt(v); onInput(v); };
  return h('div', { class: 'field' }, h('label', {}, label), inp, out);
}
function number(label, val, step, onChange, sub) {
  const inp = h('input', { type: 'number', step, value: val, inputmode: 'decimal' });
  inp.onchange = () => { const v = parseFloat(inp.value); if (!isNaN(v)) onChange(v); };
  return field(label, sub, inp);
}
function throttle(fn, ms) {
  let last = 0, timer = null, args = null;
  return (...a) => {
    args = a; const now = Date.now();
    clearTimeout(timer);
    if (now - last >= ms) { last = now; fn(...args); }
    else timer = setTimeout(() => { last = Date.now(); fn(...args); }, ms - (now - last));
  };
}
let toastTimer;
function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ===================================================================== Unités
const U = () => S.grid;
const round1 = (v) => Math.round(v * 10) / 10;
function fmtCases(n) {
  if (!n) return '—';
  const g = U();
  return `${round1(n)} c · ${round1(n * g.unit)} ${g.unitName}`;
}

// ===================================================================== Connexion
// Sur le téléphone : on agit toujours sur la scène projetée.
// En préparation (PC) : on agit sur la scène sélectionnée, projetée ou non.
function curSceneId() {
  if (!ROOT) return null;
  if (PREP && ROOT.scenes[ui.editScene]) return ui.editScene;
  return ROOT.activeSceneId;
}
function sync() { S = ROOT ? Shared.sceneView(ROOT, curSceneId()) : null; }
const send = (a) => link.send(Object.assign({ sceneId: curSceneId() }, a));
const link = new Link({
  onState(st) {
    ROOT = st;
    if (PREP && !ROOT.scenes[ui.editScene]) ui.editScene = ROOT.activeSceneId;
    sync(); camInit = false; fitCam(); refresh(true); renderScenes();
    if (PREP) goStep(ui.step);
  },
  onAction(a) {
    if (a.type === 'token.move') noteMoveEcho(a);
    const before = S && S.sceneId;
    sync();
    const here = a.sceneId === S.sceneId;
    if (a.type === 'ping' && here) R.addPing(a.x, a.y, a.color);
    if (a.type === 'map.set' && here) { fitCam(); if (!PREP) closeSheet(); }
    if (S.sceneId !== before) { camInit = false; fitCam(); closeSheet(); if (PREP) goStep(ui.step); }
    if (a.type.startsWith('scene.') || a.type === 'map.set' || a.type === 'token.upsert' || a.type === 'token.remove') renderScenes();
    refresh(a.type === 'map.set' || a.type.startsWith('scene.'));
  },
  onStatus(ok) { $('#conn').classList.toggle('off', !ok); if (!ok) toast('Connexion perdue, reconnexion…'); },
});

// Rafraîchit la barre contextuelle seulement si quelque chose de structurel a changé
function signature() {
  if (!S) return '';
  const t = Object.values(S.tokens).map((x) => x.id + x.name + x.visible + x.physical + x.stowed + x.party + x.pc).join();
  const so = Object.values(S.sounds).map((x) => x.id + x.name + x.playing).join();
  return [S.sceneId, S.kind, S.view.follow, JSON.stringify(ROOT.widgets), (S.initiative || []).join(), !!S.map, t, so, S.view.zoom.toFixed(2), S.view.rot, S.grid.measured, S.fog.enabled, S.fogMode, (S.party || {}).mode, ui.tool].join('|');
}
function refresh(force) {
  if (!S) return;
  $('#empty').style.display = S.map ? 'none' : 'flex';
  if (!PREP) $('#sceneTitle').textContent = S.name || '';
  $('#warn').style.display = S.map && S.kind !== 'lieu' && !S.grid.measured && ui.tool !== 'measure' ? 'block' : 'none';
  const sig = signature();
  if (!force && sig === lastSig) return;
  lastSig = sig;
  buildCtx();
  renderSteps();
  if (ui.sheet === 'token' && !S.tokens[ui.selected]) closeSheet();
  else if (ui.sheet === 'sound' && !S.sounds[ui.selSound]) closeSheet();
  else if (ui.sheet === 'tokens' || ui.sheet === 'sounds') renderSheet();
}

// ===================================================================== Caméra MJ
new ResizeObserver(() => { R.resize(); if (S && !camInit) fitCam(); }).observe(canvas);
R.resize();
function fitCam() {
  if (!S || !S.map || !R.W) return;
  R.cam = { cx: S.map.w / 2, cy: S.map.h / 2, scale: R.fitScale(S.map, R.W, R.H - (PREP ? 120 : 150)) * 0.95 };
  camInit = true;
}
function tableRect() {
  const ts = S.tableScreen, sc = R.fitScale(S.map, ts.w, ts.h) * S.view.zoom;
  const hw = ts.w / 2 / sc, hh = ts.h / 2 / sc;
  return { x0: S.view.cx - hw, y0: S.view.cy - hh, x1: S.view.cx + hw, y1: S.view.cy + hh };
}
const zoomFor1to1 = () => Shared.zoom1to1(ROOT, S);
// Écran de la TV (pixels, sens de la TV) <-> carte, en tenant compte de la rotation de la carte
const ROTS = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]]; // carte -> écran : [a, b, c, d] : (a·dx + b·dy, c·dx + d·dy)
function tvToMap(px, py) {
  const tv = S.tvScreen, sc = R.fitScale(S.map, S.tableScreen.w, S.tableScreen.h) * S.view.zoom;
  const [a, b, c, d] = ROTS[S.view.rot || 0], sx = (px - tv.w / 2) / sc, sy = (py - tv.h / 2) / sc;
  return [S.view.cx + a * sx + c * sy, S.view.cy + b * sx + d * sy]; // matrice inverse = transposée
}
function mapDeltaToTv(dx, dy) { const [a, b, c, d] = ROTS[S.view.rot || 0]; return [a * dx + b * dy, c * dx + d * dy]; }

// ===================================================================== Dock
const TOOLS = [['play', 'Jeu'], ['fog', 'Brouillard'], ['draw', 'Dessin'], ['sound', 'Sons'], ['tv', 'Table']]
  .filter(([id]) => !(PREP && id === 'draw')) // le dessin sert en partie, pas en préparation
  .filter(([id]) => PREP || id !== 'sound'); // les sons d'ambiance se placent en préparation
for (const [id, label] of TOOLS) {
  $('#dock').append(h('button', { 'data-tool': id, onclick: () => setTool(id), html: icon(id) + `<span>${label}</span>` }));
}
function setTool(t) {
  if (t !== 'measure') ui.prevTool = t;
  ui.tool = t;
  for (const b of $('#dock').children) b.classList.toggle('on', b.dataset.tool === t);
  if (ui.sheet && ui.sheet !== 'settings') closeSheet();
  refresh(true);
}
$('#btnSettings').innerHTML = icon('gear');
$('#btnSettings').onclick = () => openSheet('settings');
$('#warn').onclick = autoGrid;
$('#emptyLoad').onclick = pickMap;
$('#sheetClose').innerHTML = icon('close');
$('#sheetClose').onclick = closeSheet;

// ===================================================================== Barre contextuelle
const COLORS = ['#ff5d5d', '#ffd23f', '#3ddc84', '#4ea8ff', '#c084fc', '#ffffff'];
function buildCtx() {
  const c = $('#ctx'); c.innerHTML = '';
  if (!S || !S.map) return;
  const add = (...els) => c.append(...els);
  switch (ui.tool) {
    case 'play': {
      const n = Object.values(S.tokens).filter((t) => !t.stowed).length;
      const members = Shared.partyMembers(S), mode = (S.party || {}).mode || 'tactic';
      if (members.length >= 2 || mode === 'explore') {
        add(h('span', { class: 'seg' },
          pill('Exploration', () => mode !== 'explore' && send({ type: 'party.explore' }), mode === 'explore' ? 'on' : ''),
          pill('Tactique', () => mode !== 'tactic' && send({ type: 'party.tactic' }), mode === 'tactic' ? 'on' : '')), sep());
      }
      add(pill('+ Joueur', () => addToken(false)), pill('+ Monstre', () => addToken(true)), sep(),
        h('button', { class: 'pill', onclick: () => openSheet('tokens'), html: icon('list') + (n ? ` ${n}` : '') }),
        pill('init', () => openSheet('initiative'), 'icon'),
        pill('ruler', () => { ui.rulerArmed = !ui.rulerArmed; if (ui.rulerArmed) toast('Glissez sur la carte pour mesurer', 1500); buildCtx(); },
          'icon' + (ui.rulerArmed ? ' on' : '')));
      break;
    }
    case 'fog': {
      const seg = (opts, cur, set) => h('span', { class: 'seg' },
        opts.map(([k, l]) => pill(l, () => { set(k); buildCtx(); }, (cur === k ? 'on ' : '') + (I[l] ? 'icon' : ''))));
      if (S.fogMode === 'auto' && !ui.fogHand) {
        add(pill(ui.placeLight ? 'Touchez la carte…' : '+ Lumière', () => { ui.placeLight = !ui.placeLight; buildCtx(); }, ui.placeLight ? 'on' : ''),
          pill('✎ Corriger à la main', () => { ui.fogHand = true; ui.placeLight = false; buildCtx(); }),
          sep(), pill('more', () => openSheet('fogMore'), 'icon'));
        break;
      }
      if (S.fogMode === 'auto') add(pill('✓ Fini', () => { ui.fogHand = false; buildCtx(); }, 'on'), sep());
      add(seg([['reveal', 'Dévoiler'], ['hide', 'Recouvrir']], ui.fogMode, (k) => (ui.fogMode = k)), sep(),
        pill(ui.fogShape === 'brush' ? 'circle' : 'rect', () => {
          ui.fogShape = ui.fogShape === 'brush' ? 'rect' : 'brush';
          toast(ui.fogShape === 'brush' ? 'Pinceau' : 'Zone rectangulaire', 1000); buildCtx();
        }, 'icon'));
      if (ui.fogShape === 'brush') {
        const sizes = [1, 2, 4, 8];
        add(pill(ui.brush + ' c', () => {
          ui.brush = sizes[(sizes.indexOf(ui.brush) + 1) % sizes.length];
          toast(`Rayon du pinceau : ${fmtCases(ui.brush)}`, 1200); buildCtx();
        }));
      }
      add(sep(), pill('undo', () => send({ type: 'fog.undo' }), 'icon'), pill('more', () => openSheet('fogMore'), 'icon'));
      break;
    }
    case 'draw':
      add(...COLORS.map((col) => h('button', { class: 'dot' + (ui.drawColor === col ? ' on' : ''), style: `background:${col}`,
        onclick: () => { ui.drawColor = col; buildCtx(); } })), sep(),
      pill('undo', () => send({ type: 'draw.undo' }), 'icon'),
      pill('trash', () => confirm('Effacer tous les dessins ?') && send({ type: 'draw.clear' }), 'icon danger'));
      break;
    case 'sound': {
      const list = Object.values(S.sounds);
      add(pill('+ Son', addSound));
      if (list.length) add(sep(), ...list.map((so) => pill((so.playing ? '▶ ' : '') + so.name,
        () => { ui.selSound = so.id; openSheet('sound'); buildCtx(); }, ui.selSound === so.id ? 'on' : '')));
      break;
    }
    case 'tv': {
      const z = S.view.zoom;
      const setZ = (v) => send({ type: 'view.set', view: { zoom: v } });
      add(pill('minus', () => setZ(z / 1.25), 'icon'), h('span', { class: 'pill' }, '×' + z.toFixed(2)),
        pill('plus', () => setZ(z * 1.25), 'icon'), sep(),
        pill('Défaut', () => send({ type: 'view.default' })),
        pill('↻ ' + ((S.view.rot || 0) * 90) + '°', () => send({ type: 'view.rotate' })),
        pill('Suivre le groupe', () => send({ type: 'view.follow', follow: S.view.follow === 'party' ? null : 'party' }),
          S.view.follow === 'party' ? 'on' : ''),
        pill('Widgets', () => openSheet('widgets')),
        pill('fit', () => send({ type: 'view.set', view: { cx: S.map.w / 2, cy: S.map.h / 2, zoom: 1 } }), 'icon'),
        pill('1:1', () => {
          if (!S.grid.measured) toast('Définissez d\'abord l\'échelle de la carte');
          send({ type: 'view.set', view: { zoom: zoomFor1to1() } });
        }),
        pill('phone', () => {
          const ts = S.tableScreen, base = R.fitScale(S.map, ts.w, ts.h);
          const z2 = Math.min((R.W / R.cam.scale) / (ts.w / base), (R.H / R.cam.scale) / (ts.h / base));
          send({ type: 'view.set', view: { cx: R.cam.cx, cy: R.cam.cy, zoom: 1 / z2 } });
        }, 'icon'));
      break;
    }
    case 'measure':
      add(h('span', { class: 'pill' }, 'Tracez un rectangle sur des cases'), pill('Annuler', endMeasure, 'danger'));
      break;
  }
}

// ===================================================================== Feuilles
function openSheet(kind) {
  ui.sheet = kind;
  $('#sheetBody').scrollTop = 0;
  renderSheet();
  $('#sheet').classList.add('open');
}
function closeSheet() {
  if (ui.sheet === 'token') ui.selected = null;
  if (ui.sheet === 'measureConfirm') { measureBox = null; gridPreview = null; endMeasure(); }
  ui.sheet = null;
  $('#sheet').classList.remove('open');
}
function renderSheet() {
  const body = $('#sheetBody'), scroll = body.scrollTop;
  body.innerHTML = '';
  const def = SHEETS[ui.sheet];
  if (!def || !S) return;
  $('#sheetTitle').textContent = typeof def.title === 'function' ? def.title() : def.title;
  def.build(body);
  body.scrollTop = scroll;
}

const SHEETS = {
  token: {
    title: () => (S.tokens[ui.selected] || {}).name || 'Pion',
    build(b) {
      const t = S.tokens[ui.selected];
      const up = (o) => send({ type: 'token.upsert', token: Object.assign({ id: t.id }, o) });
      const name = h('input', { type: 'text', value: t.name, style: 'flex:1' });
      name.onchange = () => { up({ name: name.value }); $('#sheetTitle').textContent = name.value; };
      const colors = ['#e0b030', '#c0392b', '#4ea8ff', '#3ddc84', '#c084fc', '#ff8c42', '#40c0ff', '#dddddd'];
      const colorRow = h('div', { class: 'chips' }, colors.map((c) => h('button', {
        class: 'dot' + (t.color === c ? ' on' : ''), style: `background:${c}`,
        onclick: () => { up({ color: c }); setTimeout(renderSheet, 60); } })));
      const sizes = h('div', { class: 'chips' }, [0.5, 1, 2, 3, 4].map((n) =>
        pill(n === 0.5 ? '½' : String(n), () => { up({ size: n }); setTimeout(renderSheet, 60); }, (t.size || 1) === n ? 'on icon' : 'icon')));
      b.append(
        h('div', { class: 'field' }, name),
        h('div', { class: 'field' }, colorRow),
        field('Taille', 'en cases', sizes),
        t.physical ? null : toggle('Personnage joueur', isPC(t), (v) => { up({ pc: v }); setTimeout(renderSheet, 80); },
          'Ses yeux révèlent le brouillard (mode vision auto)'),
        isPC(t) && !t.physical && !t.isGroup ? toggle('Membre du groupe', t.party !== false, (v) => { up({ party: v }); setTimeout(renderSheet, 80); },
          'Fusionne dans le pion Groupe en mode Exploration') : null,
        t.isGroup ? h('p', { class: 'hint' }, 'Pion Groupe : il voit avec les meilleurs sens et la meilleure lumière de ses membres. Repassez en « Tactique » pour séparer les personnages.') : null,
        isPC(t) ? field('Vision', null, h('span', { class: 'seg' }, Object.entries(SENSES).map(([k, l]) =>
          pill(l, () => { up({ senses: k }); setTimeout(renderSheet, 80); }, (t.senses || 'normal') === k ? 'on' : '')))) : null,
        field('Lumière portée', t.light && t.light.bright ? `${fmtCases(t.light.bright)} vive + ${fmtCases(t.light.dim)} faible` : 'aucune',
          h('span', { class: 'seg' }, [['Aucune', null], ['Torche', { bright: 4, dim: 4 }], ['Grande', { bright: 12, dim: 12 }]].map(([l, v]) =>
            pill(l, () => { up({ light: v }); setTimeout(renderSheet, 80); },
              JSON.stringify(t.light || null) === JSON.stringify(v) ? 'on' : '')))),
        S.fogMode !== 'auto' && isPC(t) ? slider('Rayon révélé (mode manuel)', t.vision || 0, 0, 20, 0.5, throttle((v) => up({ vision: v }), 80), fmtCases) : null,
        t.physical ? null : toggle('Visible des joueurs', t.visible !== false, (v) => up({ visible: v })),
        toggle('Suivi par la caméra de la TV', S.view.follow === t.id,
          (v) => send({ type: 'view.follow', follow: v ? t.id : null }), 'La vue se recentre quand le pion approche du bord'),
        h('div', { class: 'btns' },
          btn('Centrer la TV dessus', () => send({ type: 'view.set', view: { cx: t.x, cy: t.y } })),
          btn('Supprimer', () => { send({ type: 'token.remove', id: t.id }); closeSheet(); }, 'danger')),
      );
    },
  },
  initiative: {
    title: 'Initiative',
    build(b) {
      const order = (S.initiative || []).filter((id) => S.tokens[id]);
      const setO = (o) => { send({ type: 'init.set', order: o }); setTimeout(renderSheet, 80); };
      b.append(h('p', { class: 'hint' }, 'Ordre affiché sur la TV. Les pions cachés n\'y apparaissent qu\'une fois révélés.'));
      order.forEach((id, i) => {
        const t = S.tokens[id];
        b.append(h('div', { class: 'list-row' },
          h('span', { class: 'dot', style: `background:${t.color}` }),
          h('span', { class: 'name' }, `${i + 1}. ${t.name}`),
          h('span', { class: 'tag' }, t.visible === false ? 'caché' : ''),
          pill('↑', () => { if (i > 0) { [order[i - 1], order[i]] = [order[i], order[i - 1]]; setO(order); } }, 'icon'),
          pill('↓', () => { if (i < order.length - 1) { [order[i + 1], order[i]] = [order[i], order[i + 1]]; setO(order); } }, 'icon'),
          pill('close', () => setO(order.filter((x) => x !== id)), 'icon')));
      });
      const rest = Object.values(S.tokens).filter((t) => !order.includes(t.id));
      if (rest.length) {
        b.append(h('p', { class: 'hint' }, 'Ajouter :'));
        for (const t of rest) {
          b.append(h('div', { class: 'list-row', onclick: () => setO(order.concat(t.id)) },
            h('span', { class: 'dot', style: `background:${t.color}` }), h('span', { class: 'name' }, t.name),
            h('span', { class: 'tag' }, t.visible === false ? 'caché' : ''), pill('plus', null, 'icon')));
        }
      }
      b.append(h('div', { class: 'btns' },
        btn('Ajouter tous', () => setO(order.concat(rest.map((t) => t.id)))),
        order.length ? btn('Vider', () => setO([]), 'danger') : null));
    },
  },
  widgets: {
    title: 'Widgets de la TV',
    build(b) {
      const W = ROOT.widgets;
      const up = (id, patch) => { send({ type: 'widget.set', id, patch }); setTimeout(renderSheet, 80); };
      b.append(h('p', { class: 'hint' }, 'Dans l\'outil Table, glissez les cadres bleus sur la carte pour placer les widgets.'));
      for (const [id, label] of [['init', 'Initiative'], ['ruler', 'Règle de mesure'], ['party', 'Exploration / Tactique']]) {
        const w = W[id];
        b.append(
          h('h3', { style: 'margin:14px 0 2px;font-size:15px;color:#a9bcff' }, label),
          toggle('Afficher', w.show, (v) => up(id, { show: v })),
          id === 'init' ? toggle('Réduit', w.collapsed, (v) => up(id, { collapsed: v }), 'Un toucher sur le titre, sur la TV, fait aussi basculer') : null,
          field('Taille', '×' + (w.scale || 1).toFixed(2),
            h('span', { class: 'seg' },
              pill('minus', () => up(id, { scale: Math.max(0.5, (w.scale || 1) / 1.2) }), 'icon'),
              pill('plus', () => up(id, { scale: Math.min(3, (w.scale || 1) * 1.2) }), 'icon'))),
          field('Orientation', ['lisible depuis le bas', 'lisible depuis la gauche', 'lisible depuis le haut', 'lisible depuis la droite'][((w.rot || 0) / 90) % 4],
            pill('⟳ 90°', () => up(id, { rot: ((w.rot || 0) + 90) % 360 }))),
        );
      }
    },
  },
  tokens: {
    title: 'Pions',
    build(b) {
      const list = Object.values(S.tokens);
      if (!list.length) b.append(h('p', { class: 'hint' }, 'Aucun pion. Ajoutez-en avec « + Joueur » ou « + Monstre ».'));
      for (const t of list) {
        b.append(h('div', { class: 'list-row', onclick: () => {
          if (t.stowed) return toast('Ce personnage est dans le pion Groupe (mode Exploration)');
          ui.selected = t.id; R.cam = Object.assign({}, R.cam, { cx: t.x, cy: t.y }); openSheet('token');
        } }, h('span', { class: 'dot', style: `background:${t.color}` }), h('span', { class: 'name' }, t.name),
        h('span', { class: 'tag' }, t.stowed ? 'dans le groupe' : t.isGroup ? 'groupe' : t.physical ? 'physique' : t.visible === false ? 'caché' : '')));
      }
      if (list.some((t) => t.physical)) {
        b.append(h('div', { class: 'btns' }, btn('Retirer les pions physiques', () => send({ type: 'tokens.clearPhysical' }), 'danger')));
      }
    },
  },
  sound: {
    title: () => (S.sounds[ui.selSound] || {}).name || 'Son',
    build(b) {
      const so = S.sounds[ui.selSound];
      const up = (o) => send({ type: 'sound.upsert', sound: Object.assign({ id: so.id }, o) });
      b.append(
        h('p', { class: 'hint' }, 'Touchez la carte pour déplacer la source. Le son est réparti gauche/droite selon sa position sur la TV.'),
        toggle('Lecture en boucle', so.playing, (v) => up({ playing: v })),
        slider('Portée', so.radius, 0, 40, 1, throttle((v) => up({ radius: v }), 80), (v) => (v ? fmtCases(v) : 'partout')),
        slider('Volume', so.vol, 0, 1, 0.05, throttle((v) => up({ vol: v }), 80), (v) => Math.round(v * 100) + ' %'),
        h('div', { class: 'btns' },
          btn('Jouer une fois', () => send({ type: 'sound.play', url: so.url, x: so.x, y: so.y, vol: so.vol })),
          btn('Supprimer', () => { send({ type: 'sound.remove', id: so.id }); closeSheet(); }, 'danger')),
      );
    },
  },
  light: {
    title: 'Source de lumière',
    build(b) {
      const l = (S.lights || []).find((x) => x.id === ui.selLight);
      if (!l) { b.append(h('p', { class: 'hint' }, 'Lumière supprimée.')); return; }
      const up = (o) => send({ type: 'light.upsert', light: Object.assign({ id: l.id }, o) });
      b.append(
        h('p', { class: 'hint' }, 'Glissez le soleil sur la carte (outil Brouillard) pour la déplacer.'),
        h('div', { class: 'btns' }, ...[['Bougie', 0, 2], ['Torche', 4, 4], ['Brasero', 6, 6], ['Grand feu', 10, 10]].map(([n, br, dm]) =>
          btn(n, () => { up({ bright: br, dim: dm }); setTimeout(renderSheet, 80); }))),
        field('Teinte du halo', null, h('span', { class: 'seg' }, [['fire', 'Feu'], ['magic', 'Magique'], ['eerie', 'Étrange']].map(([k, n]) =>
          pill(n, () => { up({ tint: k }); setTimeout(renderSheet, 80); }, (l.tint || 'fire') === k ? 'on' : '')))),
        slider('Lumière vive', l.bright, 0, 30, 1, throttle((v) => up({ bright: v }), 80), fmtCases),
        slider('Puis lumière faible', l.dim, 0, 30, 1, throttle((v) => up({ dim: v }), 80), fmtCases),
        h('div', { class: 'btns' }, btn('Supprimer', () => { send({ type: 'light.remove', id: l.id }); closeSheet(); }, 'danger')),
      );
    },
  },
  fogMore: {
    title: 'Brouillard',
    build(b) {
      visionControls(b);
      b.append(
        toggle('Brouillard actif', S.fog.enabled, (v) => send({ type: 'fog.enable', enabled: v })),
        slider('Opacité sur ce téléphone', S.settings.fogOpacityMJ, 0.1, 0.9, 0.05,
          throttle((v) => send({ type: 'settings.set', settings: { fogOpacityMJ: v } }), 80), (v) => Math.round(v * 100) + ' %'));
      if (S.fogMode !== 'auto') b.append(h('div', { class: 'btns' },
        btn('Tout dévoiler', () => confirm('Dévoiler toute la carte ?') && send({ type: 'fog.reset', m: 'reveal' })),
        btn('Tout recouvrir', () => confirm('Recouvrir toute la carte ?') && send({ type: 'fog.reset', m: 'hide' }), 'danger')));
    },
  },
  gridCheck: {
    title: 'Grille détectée',
    build(b) {
      const g = S.grid;
      const setSize = (size) => {
        send({ type: 'grid.set', grid: { size, offX: g.offX % size, offY: g.offY % size, measured: true, show: true } });
        setTimeout(() => { send({ type: 'view.default' }); renderSheet(); }, 80);
      };
      b.append(
        h('p', { class: 'hint' }, `Une case ≈ ${round1(g.size)} px. Vérifiez que la grille affichée tombe sur celle de l'image (zoomez si besoin).`),
        h('div', { class: 'btns' },
          btn('✓ C\'est bon', closeSheet, 'pri'),
          btn('½ (cases 2× plus petites)', () => setSize(g.size / 2)),
          btn('×2', () => setSize(g.size * 2))),
        h('div', { class: 'btns' },
          btn('Ajuster à la main', startMeasure),
          btn('Pas de grille : scène « lieu »', () => {
            send({ type: 'scene.kind', kind: 'lieu' }); send({ type: 'grid.set', grid: { measured: false } });
            setTimeout(() => send({ type: 'view.default' }), 80); closeSheet();
          })),
      );
    },
  },
  measureConfirm: {
    title: 'Combien de cases ?',
    build(b) {
      const box = measureBox;
      const prev = () => {
        const sx = box.w / box.nx, sy = box.h / box.ny, size = (sx + sy) / 2;
        gridPreview = { size, offX: ((box.x % size) + size) % size, offY: ((box.y % size) + size) % size };
        info.textContent = `1 case ≈ ${round1(size)} px sur cette carte`;
      };
      const info = h('p', { class: 'hint' });
      b.append(
        h('p', { class: 'hint' }, 'Indiquez combien de cases de la carte tient votre rectangle. La grille en aperçu doit tomber sur celle de l\'image.'),
        number('En largeur', box.nx, 1, (v) => { box.nx = Math.max(1, v); prev(); }),
        number('En hauteur', box.ny, 1, (v) => { box.ny = Math.max(1, v); prev(); }),
        info,
        h('div', { class: 'btns' },
          btn('Valider', () => {
            send({ type: 'grid.set', grid: Object.assign({}, gridPreview, { measured: true, show: true }) });
            setTimeout(() => send({ type: 'view.default' }), 80);
            measureBox = null; gridPreview = null; ui.sheet = null; $('#sheet').classList.remove('open'); endMeasure();
            toast('Échelle enregistrée');
          }, 'pri'),
          btn('Recommencer', () => { measureBox = null; gridPreview = null; ui.sheet = null; $('#sheet').classList.remove('open'); })),
      );
      prev();
    },
  },
  settings: {
    title: 'Réglages',
    build(b) {
      const st = S.settings, g = S.grid;
      const set = (k, v) => send({ type: 'settings.set', settings: { [k]: v } });
      const setT = throttle(set, 80);
      const setGrid = throttle((o) => send({ type: 'grid.set', grid: o }), 60);
      const sec = (title, open, ...kids) => h('details', { open }, h('summary', {}, title), h('div', {}, ...kids));

      b.append(...[
        PREP ? null : sec('Scènes', false,
          h('p', { class: 'hint' }, 'Touchez une scène pour la projeter sur la TV. Pour les préparer confortablement, ouvrez ' + location.origin + '/prep sur un PC.'),
          ROOT.sceneOrder.map((id) => {
            const sc = ROOT.scenes[id], on = id === ROOT.activeSceneId;
            return h('div', { class: 'list-row', onclick: () => {
              if (on) return;
              if (confirm(`Projeter « ${sc.name} » sur la TV ?`)) { send({ type: 'scene.activate', id }); closeSheet(); }
            } }, h('span', { class: 'name' }, sc.name), h('span', { class: 'tag' }, on ? '▶ projetée' : ''));
          })),
        PREP || !Object.keys(S.sounds).length ? null : sec('Sons d\'ambiance', true,
          h('p', { class: 'hint' }, 'Placés pendant la préparation. Coupez ou relancez-les ici.'),
          Object.values(S.sounds).map((so) => toggle(so.name, !!so.playing,
            (v) => send({ type: 'sound.upsert', sound: { id: so.id, playing: v } })))),
        sec('Carte et échelle', true,
          h('div', { class: 'btns' }, btn('Charger une carte…', pickMap, 'pri'),
            S.map ? btn('Détecter la grille', autoGrid) : null, S.map ? btn('Mesurer à la main', startMeasure) : null),
          field('Type de scène', S.kind === 'lieu' ? 'Carte entière, sans grille' : 'Grille, échelle 1:1 par défaut',
            h('span', { class: 'seg' }, [['combat', 'Combat'], ['lieu', 'Lieu']].map(([k, l]) => pill(l, () => {
              send({ type: 'scene.kind', kind: k }); setTimeout(() => { send({ type: 'view.default' }); renderSheet(); }, 80);
            }, S.kind === k ? 'on' : '')))),
          h('p', { class: 'hint' }, g.measured
            ? `1 case = ${round1(g.size)} px sur cette carte.`
            : 'Échelle non mesurée : les tailles de pions et de vision sont approximatives.'),
          h('div', { class: 'field' }, h('label', {}, '1 case ='),
            (() => { const i = h('input', { type: 'number', step: 0.5, value: g.unit }); i.onchange = () => setGrid({ unit: parseFloat(i.value) || 1 }); return i; })(),
            (() => { const i = h('input', { type: 'text', value: g.unitName, style: 'width:60px' }); i.onchange = () => setGrid({ unitName: i.value }); return i; })()),
          toggle('Afficher la grille', g.show, (v) => setGrid({ show: v })),
          slider('Opacité de la grille', g.alpha, 0.05, 1, 0.05, (v) => setGrid({ alpha: v }), (v) => Math.round(v * 100) + ' %'),
          sec('Ajustement fin', false,
            slider('Taille de case (px)', g.size, 10, 400, 0.5, (v) => setGrid({ size: v })),
            slider('Décalage X', g.offX, 0, g.size, 0.5, (v) => setGrid({ offX: v })),
            slider('Décalage Y', g.offY, 0, g.size, 0.5, (v) => setGrid({ offY: v })))),

        sec('Écran de la table', false,
          field('Résolution de la TV', { native: 'Résolution maximale de l\'écran : le plus net, mais plus lourd pour le Pi',
            1080: '1920 × 1080 : bien plus fluide sur un Pi 4', auto: 'Selon la carte : 1080p si la carte n\'a pas besoin de plus, sinon native' }[st.screenMode || 'native'],
            h('span', { class: 'seg' }, [['auto', 'Selon la carte'], ['1080', '1080p'], ['native', 'Native']].map(([k, l]) =>
              pill(l, (e) => { // pas de re-rendu de la fiche : la section reste ouverte
                set('screenMode', k);
                for (const b of e.currentTarget.parentNode.children) b.classList.toggle('on', b === e.currentTarget);
              }, (st.screenMode || 'native') === k ? 'on' : '')))),
          h('p', { class: 'hint' }, 'Changer de résolution coupe l\'image de la TV une ou deux secondes. En mode « Selon la carte », cela peut arriver au changement de scène.'),
          number('Diagonale de la TV', st.tvDiagonal, 1, (v) => set('tvDiagonal', v), 'en pouces'),
          number('Case en taille réelle', st.cellMm, 1, (v) => set('cellMm', v), 'en mm, pour le zoom 1:1 (socle 25 mm)'),
          h('p', { class: 'hint' }, `Résolution actuelle de la table : ${(S.tvScreen || S.tableScreen).w} × ${(S.tvScreen || S.tableScreen).h}`)),

        sec('Cadre tactile', false,
          toggle('Utiliser le cadre tactile', st.frameEnabled, (v) => { set('frameEnabled', v); setTimeout(renderSheet, 80); },
            'Désactivé : la table ne réagit à aucun toucher, tout se pilote d\'ici'),
          st.frameEnabled ? [
            toggle('Déplacer les pions au doigt', st.tableMoveTokens, (v) => set('tableMoveTokens', v)),
            toggle('Détecter les pions physiques', st.physicalPions, (v) => set('physicalPions', v), 'Un objet immobile devient un pion'),
            toggle('Tap court = ping', st.tapPing, (v) => set('tapPing', v)),
            toggle('Dessiner au doigt', st.tableDraw, (v) => set('tableDraw', v)),
            sec('Calibration et orientation', false,
              h('div', { class: 'btns' },
                btn('Calibrer (4 points)', () => { send({ type: 'calib.start' }); closeSheet(); toast('Touchez les 4 croix sur la TV'); }, 'pri'),
                btn('Réinitialiser', () => set('calib', null), 'danger')),
              toggle('Inverser X', st.invertX, (v) => set('invertX', v)),
              toggle('Inverser Y', st.invertY, (v) => set('invertY', v)),
              toggle('Permuter X / Y', st.swapXY, (v) => set('swapXY', v)),
              toggle('Afficher les contacts (debug)', st.debugTouches, (v) => set('debugTouches', v))),
            sec('Détection avancée', false,
              slider('Zone morte des bords', st.deadMargin, 0, 200, 1, (v) => setT('deadMargin', v), (v) => v + ' px'),
              slider('Lissage', st.smoothing, 0, 0.9, 0.05, (v) => setT('smoothing', v), (v) => Math.round(v * 100) + ' %'),
              slider('Tolérance d\'immobilité', st.moveTol, 2, 60, 1, (v) => setT('moveTol', v), (v) => v + ' px'),
              slider('Délai de détection d\'un pion', st.holdMs, 100, 3000, 50, (v) => setT('holdMs', v), (v) => v + ' ms'),
              slider('Rayon de reprise d\'un pion', st.reattachDist, 20, 600, 10, (v) => setT('reattachDist', v), (v) => v + ' px'),
              slider('Vision des pions physiques', st.physicalVision, 0, 20, 0.5, (v) => setT('physicalVision', v), fmtCases),
              slider('Taille min. d\'un contact', st.minContact, 0, 100, 1, (v) => setT('minContact', v), (v) => (v ? v + ' px' : 'off')),
              slider('Taille max. d\'un contact', st.maxContact, 0, 400, 5, (v) => setT('maxContact', v), (v) => (v ? v + ' px' : 'off'))),
          ] : null),

        sec('Adresses', false,
          h('p', { class: 'hint' }, `TV : ${location.origin}/table`),
          h('p', { class: 'hint' }, `MJ : ${location.origin}/mj`)),
      ].filter(Boolean));
    },
  },
};

// ===================================================================== Actions
function visionControls(b) {
  const auto = S.fogMode === 'auto';
  const set = (o) => { send(Object.assign({ type: 'scene.vision' }, o)); setTimeout(renderSheet, 80); };
  b.append(
    field('Mode', auto ? 'Calculé d\'après les murs, la lumière et la vision des PJ' : 'Vous révélez au pinceau',
      h('span', { class: 'seg' }, pill('Manuel', () => set({ fogMode: 'manual' }), auto ? '' : 'on'), pill('Vision auto', () => set({ fogMode: 'auto' }), auto ? 'on' : ''))),
  );
  if (!auto) return;
  if (!(S.walls || []).length) b.append(h('p', { class: 'hint', style: 'color:#ffd27a' }, 'Aucun mur dans cette scène : la vue ne sera arrêtée que par les bords de la carte.'));
  const pcs = Object.values(S.tokens).filter((t) => isPC(t));
  if (!pcs.length) b.append(h('p', { class: 'hint', style: 'color:#ffd27a' }, 'Aucun personnage joueur dans cette scène : la TV restera noire. Ajoutez un PJ (« + Joueur ») ou cochez « Personnage joueur » dans la fiche d\'un pion.'));
  else if (S.light === 'dark' && !pcs.some((t) => (t.light && t.light.bright + t.light.dim > 0) || t.senses === 'dark')) {
    b.append(h('p', { class: 'hint', style: 'color:#ffd27a' }, 'Obscurité : aucun PJ n\'a de torche ni de vision dans le noir, ils ne voient que les zones éclairées par vos lumières fixes, si elles sont en vue.'));
  }
  b.append(
    field('Lumière ambiante', { bright: 'Tout est éclairé (jour)', dim: 'Pénombre : les PJ sans vision nocturne voient mal', dark: 'Seules les lumières éclairent' }[S.light || 'bright'],
      h('span', { class: 'seg' }, ...[['bright', 'Jour'], ['dim', 'Pénombre'], ['dark', 'Obscurité']].map(([k, l]) =>
        pill(l, () => set({ light: k }), (S.light || 'bright') === k ? 'on' : '')))),
    h('div', { class: 'btns' },
      btn(ui.placeLight ? 'Touchez la carte…' : '+ Lumière fixe', () => { ui.placeLight = !ui.placeLight; if (ui.tool !== 'fog') { ui.tool = 'fog'; refresh(true); } renderSheet(); }, ui.placeLight ? 'pri' : ''),
      btn('Oublier l\'exploration', () => confirm('Re-masquer toute la carte (les zones déjà explorées seront oubliées) ?') && send({ type: 'fog.reset', m: 'hide' }), 'danger')),
    ...(S.lights || []).map((l, i) => h('div', { class: 'list-row', onclick: () => { ui.selLight = l.id; openSheet('light'); } },
      h('span', { class: 'name' }, `☀ Lumière ${i + 1}`), h('span', { class: 'tag' }, `${l.bright} + ${l.dim} c`))),
    h('p', { class: 'hint' }, 'Sur la TV : clair = vu, assombri = pénombre ou déjà exploré, noir = jamais vu. Les monstres n\'apparaissent que s\'ils sont vus. Les PJ, leur vision et leur torche se règlent dans leur fiche.'),
  );
}
function lightUnder(x, y) {
  let best = null, bd = 16 / R.cam.scale;
  for (const l of S.lights || []) { const d = Math.hypot(l.x - x, l.y - y); if (d < bd) { bd = d; best = l; } }
  return best;
}
function doorUnder(x, y) {
  let best = null, bd = 14 / R.cam.scale;
  for (const w of S.walls || []) { if (w.t === 'wall') continue; const d = segDist(x, y, w); if (d < bd) { bd = d; best = w; } }
  return best;
}
function drawLights(ctx) {
  if (!S || !(S.lights || []).length || S.fogMode !== 'auto') return;
  const gs = S.grid.size;
  ctx.save();
  const TINT = { fire: '255,190,70', magic: '120,170,255', eerie: '120,255,150' };
  for (const l of S.lights) {
    const [x, y] = R.toScreen(l.x, l.y), c = TINT[l.tint] || TINT.fire;
    const rd = (l.bright + l.dim) * gs * R.cam.scale;
    if (rd > 0) { // aperçu de la teinte du halo
      const grd = ctx.createRadialGradient(x, y, 0, x, y, rd);
      grd.addColorStop(0, `rgba(${c},.35)`); grd.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(x, y, rd, 0, Math.PI * 2); ctx.fill();
    }
    if (ui.tool === 'fog') {
      ctx.strokeStyle = `rgba(${c},.6)`; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5;
      for (const r of [l.bright, l.bright + l.dim]) if (r > 0) { ctx.beginPath(); ctx.arc(x, y, r * gs * R.cam.scale, 0, Math.PI * 2); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    ctx.fillStyle = `rgb(${c})`; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `rgb(${c})`; ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * 12, y + Math.sin(a) * 12); ctx.lineTo(x + Math.cos(a) * 17, y + Math.sin(a) * 17); ctx.stroke(); }
  }
  ctx.restore();
}

function addToken(monster) {
  const id = 't_' + Shared.uid();
  const n = Object.values(S.tokens).filter((t) => !t.physical && (t.name[0] === (monster ? 'M' : 'J'))).length + 1;
  const k = Object.keys(S.tokens).length % 6, gs = S.grid.size; // décale pour ne pas empiler les pions
  const px = R.cam.cx + (k % 3) * gs, py = R.cam.cy + Math.floor(k / 3) * gs;
  send({ type: 'token.upsert', token: monster
    ? { id, name: 'M' + n, x: px, y: py, size: 1, color: '#c0392b', vision: 0, visible: false, pc: false }
    : { id, name: 'J' + n, x: px, y: py, size: 1, color: '#e0b030', vision: 6, visible: true, pc: true, senses: 'normal' } });
  ui.selected = id;
  setTimeout(() => openSheet('token'), 80);
}

const fileInput = $('#file');
function pickFile(accept) {
  return new Promise((res) => {
    fileInput.accept = accept; fileInput.value = '';
    fileInput.onchange = () => res(fileInput.files[0] || null);
    fileInput.click();
  });
}
// Détection de la grille : sur le Pi (fiable, indépendant du navigateur), repli dans le navigateur
async function serverGrid(url, img) {
  try {
    const r = await fetch('/api/grid', { method: 'POST', body: JSON.stringify({ url }) });
    if (r.ok) return (await r.json()).grid;
  } catch (_) { /* repli */ }
  try { return img ? detectGrid(img) : null; } catch (_) { return null; }
}
async function autoGrid() {
  if (!S || !S.map) return;
  toast('Recherche de la grille…', 10000);
  try {
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = S.map.url; });
    const grid = await serverGrid(S.map.url, img);
    if (!grid) { toast('Aucune grille trouvée sur cette carte. Utilisez « Mesurer à la main ».', 4000); return; }
    send({ type: 'scene.kind', kind: 'combat' });
    send({ type: 'grid.set', grid: { size: grid.size, offX: grid.offX, offY: grid.offY, show: false, measured: true } });
    setTimeout(() => { send({ type: 'view.default' }); PREP ? goStep('grille') : openSheet('gridCheck'); }, 120);
    toast('Grille trouvée', 1500);
  } catch (e) { toast('Échec : ' + e.message, 3000); }
}
async function pickMap() {
  const f = await pickFile('image/*');
  if (!f) return;
  toast('Préparation de la carte…', 20000);
  try {
    const p = await prepareImage(f);              // réduit au-delà de 4096 px
    toast('Envoi de la carte…', 20000);
    const url = await uploadFile(p.file);
    toast('Recherche de la grille…', 20000);
    const grid = await serverGrid(url, p.img);
    // la carte a déjà sa grille dessinée : la nôtre sert à l'échelle, elle reste masquée en jeu
    const g = grid ? { size: grid.size, offX: grid.offX, offY: grid.offY, show: false, measured: true } : null;
    send({ type: 'map.set', map: { url, w: p.w, h: p.h }, grid: g, kind: grid ? 'combat' : 'lieu' });
    const resized = p.resized ? ` (réduite depuis ${p.from[0]}×${p.from[1]})` : '';
    if (grid) {
      toast(`Carte ${p.w}×${p.h}${resized} : grille détectée`, 3000);
      setTimeout(() => (PREP ? goStep('grille') : openSheet('gridCheck')), 300);
    } else {
      toast(`Carte ${p.w}×${p.h}${resized} : pas de grille trouvée, scène de type « lieu »`, 4000);
    }
  } catch (e) { toast('Échec : ' + (e.message || 'image illisible')); }
}
async function addSound() {
  const f = await pickFile('audio/*');
  if (!f) return;
  toast('Envoi du son…', 10000);
  try {
    const url = await uploadFile(f);
    const id = 's_' + Shared.uid();
    send({ type: 'sound.upsert', sound: { id, name: f.name.replace(/\.[^.]+$/, '').slice(0, 18), url, x: R.cam.cx, y: R.cam.cy, playing: true } });
    ui.selSound = id; toast('Son ajouté : touchez la carte pour le placer');
    setTimeout(() => openSheet('sound'), 100);
  } catch (e) { toast('Échec : ' + e.message); }
}
function startMeasure() {
  if (!S || !S.map) return;
  closeSheet();
  setTool('measure');
  toast('Tracez un rectangle couvrant plusieurs cases de la carte', 4000);
}
function endMeasure() { setTool(ui.prevTool || 'play'); }

// ===================================================================== Gestes
const ptrs = new Map();
const P = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
let g = null;      // geste à un doigt
let pinch = null;
const sendTokenMove = throttle((id, x, y) => { moveSent.set(id + ',' + x + ',' + y, performance.now()); send({ type: 'token.move', id, x, y }); }, 40);
// Mesure du délai téléphone -> Pi -> téléphone (aller-retour d'un déplacement), envoyée au Pi toutes les 5 s
const moveSent = new Map(), rttSamples = [];
function noteMoveEcho(a) {
  const k = a.id + ',' + a.x + ',' + a.y, t = moveSent.get(k);
  if (t === undefined) return;
  moveSent.delete(k); rttSamples.push(performance.now() - t);
  if (moveSent.size > 200) moveSent.clear();
}
setInterval(() => {
  if (!rttSamples.length) return;
  const g = rttSamples.splice(0).sort((a, b) => a - b), q = (p) => Math.round(g[Math.min(g.length - 1, Math.floor(g.length * p))]);
  link.sendRaw({ type: 'perfmj', data: { heure: new Date().toLocaleTimeString('fr-FR'), deplacements: g.length, aller_retour_ms: { median: q(0.5), p95: q(0.95), max: q(1) }, appareil: navigator.userAgent } });
}, 5000);
const sendLightMove = throttle((id, x, y) => send({ type: 'light.upsert', light: { id, x, y } }), 60);
const sendWidget = throttle((id, patch) => send({ type: 'widget.set', id, patch }), 50);
let rulerShow = null;
// Cadres des widgets de la TV, en coordonnées carte (pour les afficher et les déplacer ici)
function widgetBoxes() {
  if (!S || !S.map) return [];
  const tv = S.tvScreen, k = 1 / (R.fitScale(S.map, S.tableScreen.w, S.tableScreen.h) * S.view.zoom), odd = (S.view.rot || 0) % 2, W = ROOT.widgets, out = [];
  const n = (S.initiative || []).filter((id) => S.tokens[id] && S.tokens[id].visible !== false).length;
  const add = (id, w, wpx, hpx) => {
    if (!w.show) return;
    const sc = w.scale || 1, turned = (w.rot || 0) % 180 !== 0;
    const [cx, cy] = tvToMap(w.x * tv.w + wpx / 2, w.y * tv.h + hpx / 2);
    let vw = (turned ? hpx : wpx) * sc * k, vh = (turned ? wpx : hpx) * sc * k;
    if (odd) [vw, vh] = [vh, vw];
    out.push({ id, x0: cx - vw / 2, y0: cy - vh / 2, x1: cx + vw / 2, y1: cy + vh / 2 });
  };
  add('init', W.init, W.init.collapsed ? 160 : 240, W.init.collapsed ? 44 : 44 + 34 * Math.max(1, n));
  add('ruler', W.ruler, 68, 68);
  if (W.party && (Shared.partyMembers(S).length >= 2 || (S.party || {}).mode === 'explore')) add('party', W.party, 250, 58);
  return out;
}
function drawRulerMJ(ctx) {
  const seg = g && g.kind === 'ruler' ? g : rulerShow && performance.now() < rulerShow.until ? rulerShow : null;
  if (!seg) return;
  const [ax, ay] = R.toScreen(...seg.a), [bx, by] = R.toScreen(...seg.b), d = Shared.pf2Distance(S, seg.a, seg.b);
  ctx.save(); ctx.strokeStyle = '#ffd23f'; ctx.fillStyle = '#ffd23f'; ctx.lineWidth = 3; ctx.setLineDash([10, 6]);
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
  const label = `${String(d.dist).replace('.', ',')} ${d.unit} · ${d.cases} c`;
  ctx.font = 'bold 15px system-ui'; const w = ctx.measureText(label).width + 16;
  ctx.fillStyle = 'rgba(15,15,20,.9)'; ctx.fillRect((ax + bx) / 2 - w / 2, (ay + by) / 2 - 34, w, 26);
  ctx.fillStyle = '#ffd23f'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, (ax + bx) / 2, (ay + by) / 2 - 21);
  ctx.restore();
}
const sendView = throttle((cx, cy) => send({ type: 'view.set', view: { cx, cy } }), 50);
const brushPx = () => ui.brush * S.grid.size;

function tokenUnder(mx, my) {
  let best = null, bd = Infinity;
  for (const id in S.tokens) {
    const t = S.tokens[id];
    if (t.stowed) continue;
    const d = Math.hypot(t.x - mx, t.y - my);
    if (d < Math.max(Shared.tokenRadius(S, t) * 1.2, 24 / R.cam.scale) && d < bd) { best = t; bd = d; }
  }
  return best;
}

canvas.addEventListener('pointerdown', (e) => {
  if (!S || !S.map) return;
  canvas.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, P(e));
  if (ptrs.size === 2) {
    cancelGesture();
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], cam: { ...R.cam } };
    return;
  }
  if (ptrs.size > 2) return;
  const [sx, sy] = P(e), [mx, my] = R.toMap(sx, sy);
  g = { start: [sx, sy], m0: [mx, my], cam: { ...R.cam }, moved: false, t0: Date.now(), kind: 'pan' };
  if (e.button === 1 || e.shiftKey) { e.preventDefault(); return; } // vue seulement

  switch (ui.tool) {
    case 'play': {
      if (ui.rulerArmed) {
        const p0 = Shared.cellCenter(S, mx, my);
        g.kind = 'ruler'; g.a = p0; g.b = p0; ui.rulerArmed = false; buildCtx(); break;
      }
      const t = tokenUnder(mx, my);
      if (t) { g.kind = 'token'; g.id = t.id; g.dx = t.x - mx; g.dy = t.y - my; break; }
      const door = doorUnder(mx, my);
      if (door) { g.kind = 'door'; g.id = door.id; break; }
      g.longPress = setTimeout(() => {
        if (!g || g.moved) return;
        send({ type: 'ping', x: mx, y: my, color: '#ffd23f' });
        navigator.vibrate?.(25);
        g.kind = 'none';
      }, 500);
      break;
    }
    case 'fog': {
      if (ui.placeLight && S.fogMode === 'auto') {
        const id = 'l' + Shared.uid();
        send({ type: 'light.upsert', light: { id, x: mx, y: my, bright: 4, dim: 4 } });
        ui.placeLight = false; ui.selLight = id; g.kind = 'none';
        setTimeout(() => openSheet('light'), 80);
        break;
      }
      const l = S.fogMode === 'auto' && lightUnder(mx, my);
      if (l) { g.kind = 'light'; g.id = l.id; g.dx = l.x - mx; g.dy = l.y - my; break; }
      if (S.fogMode === 'auto' && !ui.fogHand) break; // vision auto : glisser = déplacer la vue
      g.kind = ui.fogShape === 'rect' ? 'rect' : 'brush'; break;
    }
    case 'draw': g.kind = 'draw'; liveStroke = { pts: [[mx, my]], color: ui.drawColor, w: 5 / R.cam.scale }; break;
    case 'tv': {
      const wb = widgetBoxes().find((b) => mx >= b.x0 && mx <= b.x1 && my >= b.y0 && my <= b.y1);
      if (wb) { g.kind = 'widget'; g.wid = wb.id; g.w0 = { x: ROOT.widgets[wb.id].x, y: ROOT.widgets[wb.id].y }; break; }
      g.kind = 'tv'; g.view0 = { cx: S.view.cx, cy: S.view.cy }; break;
    }
    case 'measure': g.kind = 'measure'; break;
    case 'walls':
      if (ui.wallMode === 'erase') { g.kind = 'wallErase'; g.ids = new Set(); eraseAt(g.ids, mx, my); }
      else if (ui.wallMode === 'zone') g.kind = 'wallZone';
      break;
    // 'sound' : déplacement = pan, tap = placer la source
  }
});

function cancelGesture() {
  if (!g) return;
  clearTimeout(g.longPress);
  if (g.kind === 'token') delete overrides[g.id];
  g = null; liveStroke = null; liveRect = null;
}

canvas.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, P(e));
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const scale = Math.max(0.01, Math.min(30, pinch.cam.scale * d / pinch.d));
    const mx = (pinch.c[0] - R.W / 2) / pinch.cam.scale + pinch.cam.cx;
    const my = (pinch.c[1] - R.H / 2) / pinch.cam.scale + pinch.cam.cy;
    R.cam = { scale, cx: mx - (c[0] - R.W / 2) / scale, cy: my - (c[1] - R.H / 2) / scale };
    return;
  }
  if (!g) return;
  const [sx, sy] = P(e), [mx, my] = R.toMap(sx, sy);
  if (!g.moved && Math.hypot(sx - g.start[0], sy - g.start[1]) > 6) { g.moved = true; clearTimeout(g.longPress); }
  if (!g.moved) return;

  switch (g.kind) {
    case 'pan': {
      const s = g.cam.scale;
      R.cam = { scale: s, cx: g.cam.cx - (sx - g.start[0]) / s, cy: g.cam.cy - (sy - g.start[1]) / s };
      break;
    }
    case 'token': {
      const x = mx + g.dx, y = my + g.dy;
      overrides[g.id] = { x, y }; sendTokenMove(g.id, x, y);
      break;
    }
    case 'brush':
      if (!g.last || Math.hypot(mx - g.last[0], my - g.last[1]) > brushPx() / 3) {
        if (!g.last) send({ type: 'fog.add', op: { t: 'c', x: g.m0[0], y: g.m0[1], r: brushPx(), m: ui.fogMode } });
        send({ type: 'fog.add', op: { t: 'c', x: mx, y: my, r: brushPx(), m: ui.fogMode } });
        g.last = [mx, my];
      }
      break;
    case 'rect': case 'measure': case 'wallZone':
      liveRect = { x0: g.m0[0], y0: g.m0[1], x1: mx, y1: my };
      break;
    case 'wallErase': eraseAt(g.ids, mx, my); break;
    case 'draw': {
      const l = liveStroke.pts[liveStroke.pts.length - 1];
      if (Math.hypot(mx - l[0], my - l[1]) * R.cam.scale > 2) liveStroke.pts.push([mx, my]);
      break;
    }
    case 'ruler': g.b = Shared.cellCenter(S, mx, my); break;
    case 'light': sendLightMove(g.id, mx + g.dx, my + g.dy); break;
    case 'widget': {
      const r = tableRect(), [tdx, tdy] = mapDeltaToTv(mx - g.m0[0], my - g.m0[1]);
      const odd = (S.view.rot || 0) % 2, fx = tdx / (odd ? r.y1 - r.y0 : r.x1 - r.x0), fy = tdy / (odd ? r.x1 - r.x0 : r.y1 - r.y0);
      const clamp = (v) => Math.max(-0.05, Math.min(0.98, v));
      sendWidget(g.wid, { x: clamp(g.w0.x + fx), y: clamp(g.w0.y + fy) });
      break;
    }
    case 'tv': // on « traîne » le cadre de la TV
      sendView(g.view0.cx + (mx - g.m0[0]), g.view0.cy + (my - g.m0[1]));
      break;
  }
});

function endPtr(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (pinch) { if (ptrs.size < 2) pinch = null; return; }
  if (!g) return;
  clearTimeout(g.longPress);
  const [mx, my] = R.toMap(...P(e));
  const tap = !g.moved;

  switch (g.kind) {
    case 'token': {
      const id = g.id;
      if (tap) { ui.selected = id; openSheet('token'); break; }
      const o = overrides[id];
      if (o) setTimeout(() => send({ type: 'token.move', id, x: o.x, y: o.y }), 45);
      setTimeout(() => delete overrides[id], 300);
      break;
    }
    case 'pan':
      if (tap && ui.tool === 'walls') wallTap(mx, my);
      if (tap && ui.tool === 'play' && ui.sheet && !PREP) closeSheet();
      if (tap && ui.tool === 'sound') {
        if (ui.selSound && S.sounds[ui.selSound]) send({ type: 'sound.upsert', sound: { id: ui.selSound, x: mx, y: my } });
        else toast('Choisissez d\'abord un son');
      }
      break;
    case 'brush':
      if (tap) send({ type: 'fog.add', op: { t: 'c', x: mx, y: my, r: brushPx(), m: ui.fogMode } });
      break;
    case 'rect':
      if (liveRect) {
        const x = Math.min(liveRect.x0, liveRect.x1), y = Math.min(liveRect.y0, liveRect.y1);
        const w = Math.abs(liveRect.x1 - liveRect.x0), hh = Math.abs(liveRect.y1 - liveRect.y0);
        if (w > 2 && hh > 2) send({ type: 'fog.add', op: { t: 'r', x, y, w, h: hh, m: ui.fogMode } });
      }
      break;
    case 'door': {
      const w = S.walls.find((x) => x.id === g.id);
      if (w && tap) { send({ type: 'wall.update', id: w.id, patch: { open: !w.open } }); toast(w.open ? 'Porte fermée' : 'Porte ouverte', 900); }
      break;
    }
    case 'light':
      if (tap) { ui.selLight = g.id; openSheet('light'); }
      break;
    case 'wallErase':
      if (g.ids.size) {
        pushWallHist();
        send({ type: 'walls.set', walls: S.walls.filter((w) => !g.ids.has(w.id)) });
        setTimeout(renderSheet, 100);
      }
      break;
    case 'wallZone':
      if (liveRect) {
        const x0 = Math.min(liveRect.x0, liveRect.x1), x1 = Math.max(liveRect.x0, liveRect.x1);
        const y0 = Math.min(liveRect.y0, liveRect.y1), y1 = Math.max(liveRect.y0, liveRect.y1);
        const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
        const kept = S.walls.filter((w) => !inside((w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2));
        if (kept.length !== S.walls.length) {
          pushWallHist();
          send({ type: 'walls.set', walls: kept });
          toast(`${S.walls.length - kept.length} segment(s) effacé(s)`, 1500);
          setTimeout(renderSheet, 100);
        }
      }
      break;
    case 'measure':
      if (liveRect) {
        const x = Math.min(liveRect.x0, liveRect.x1), y = Math.min(liveRect.y0, liveRect.y1);
        const w = Math.abs(liveRect.x1 - liveRect.x0), hh = Math.abs(liveRect.y1 - liveRect.y0);
        if (w * R.cam.scale > 20 && hh * R.cam.scale > 20) {
          const sz = S.grid.size;
          measureBox = { x, y, w, h: hh, nx: Math.max(1, Math.round(w / sz)), ny: Math.max(1, Math.round(hh / sz)) };
          openSheet('measureConfirm');
        }
      }
      break;
    case 'draw':
      if (liveStroke && liveStroke.pts.length > 1) send({ type: 'draw.add', stroke: liveStroke });
      break;
    case 'ruler':
      rulerShow = { a: g.a, b: g.b, until: performance.now() + 5000 };
      send({ type: 'ruler.show', a: g.a, b: g.b });
      break;
  }
  liveRect = null; liveStroke = null; g = null;
}
canvas.addEventListener('pointerup', endPtr);
canvas.addEventListener('pointercancel', endPtr);

// ===================================================================== Rendu
// ===================================================================== Préparation (PC)
const sidebar = PREP ? h('aside', { id: 'scenes' }) : null;
if (PREP) {
  document.body.classList.add('prep');
  document.body.prepend(sidebar);
  document.title = 'Table JDR — Préparation';
  // Molette = zoom autour du curseur ; clic milieu ou Maj+glisser = déplacer la vue
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!S || !S.map) return;
    const [sx, sy] = P(e), [mx, my] = R.toMap(sx, sy);
    const scale = Math.max(0.01, Math.min(30, R.cam.scale * Math.exp(-e.deltaY * 0.0015)));
    R.cam = { scale, cx: mx - (sx - R.W / 2) / scale, cy: my - (sy - R.H / 2) / scale };
  }, { passive: false });
}

function renderScenes() {
  if (!PREP || !ROOT) return;
  const cur = curSceneId();
  sidebar.innerHTML = '';
  const act = (type, extra) => link.send(Object.assign({ type }, extra));
  sidebar.append(
    h('div', { class: 'sb-head' }, h('h2', {}, 'Scènes'),
      h('button', { class: 'pill icon', title: 'Nouvelle scène', html: icon('plus'), onclick: () => {
        const name = prompt('Nom de la nouvelle scène :', 'Scène ' + (ROOT.sceneOrder.length + 1));
        if (!name) return;
        const id = 'sc_' + Shared.uid();
        act('scene.create', { id, name });
        ui.editScene = id;
      } })),
    h('div', { class: 'sb-list' }, ROOT.sceneOrder.map((id) => {
      const sc = ROOT.scenes[id], on = id === ROOT.activeSceneId, sel = id === cur;
      const row = h('div', { class: 'sb-row' + (sel ? ' sel' : ''), onclick: () => {
        if (sel) return;
        ui.editScene = id; sync(); camInit = false; fitCam(); closeSheet(); refresh(true); renderScenes(); goStep(ui.step);
      } },
      h('div', { class: 'sb-thumb', style: sc.map ? `background-image:url('${sc.map.url}')` : '' }),
      h('div', { class: 'sb-name' }, sc.name,
        h('small', {}, (on ? '▶ Projetée · ' : '') + (sc.map ? `${Object.keys(sc.tokens).length} pion(s)` : 'pas de carte'))));
      return row;
    })),
  );
  const sc = ROOT.scenes[cur];
  const onTv = cur === ROOT.activeSceneId;
  sidebar.append(h('div', { class: 'sb-actions' },
    onTv ? h('div', { class: 'hint' }, 'Cette scène est affichée sur la TV : vos modifications sont visibles en direct.')
      : btn('▶ Projeter sur la TV', () => act('scene.activate', { id: cur }), 'pri'),
    h('div', { class: 'btns' },
      btn('Renommer', () => { const n = prompt('Nouveau nom :', sc.name); if (n) act('scene.rename', { id: cur, name: n }); }),
      btn('Dupliquer', () => { const id = 'sc_' + Shared.uid(); act('scene.duplicate', { from: cur, id }); ui.editScene = id; }),
      btn('↑', () => act('scene.move', { id: cur, dir: -1 })),
      btn('↓', () => act('scene.move', { id: cur, dir: 1 }))),
    h('div', { class: 'btns' },
      btn('Exporter la scène', () => { location.href = '/export?scene=' + encodeURIComponent(cur); }),
      ROOT.sceneOrder.length > 1 ? btn('Supprimer', () => {
        if (confirm(`Supprimer définitivement « ${sc.name} » ?`)) act('scene.delete', { id: cur });
      }, 'danger') : null),
    h('div', { class: 'sb-foot' },
      btn('Exporter tout', () => { location.href = '/export'; }),
      btn('Importer…', importFile))));
  $('#sceneTitle').textContent = sc.name + (onTv ? ' · projetée' : ' · en préparation');
  $('#sceneTitle').classList.toggle('live', onTv);
}

async function importFile() {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  toast('Import en cours…', 20000);
  try {
    const r = await fetch('/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: f });
    if (!r.ok) throw new Error(await r.text());
    const { added } = await r.json();
    toast(`${added.length} scène(s) importée(s) : ${added.join(', ')}`, 4000);
  } catch (e) { toast('Échec de l\'import : ' + e.message, 4000); }
}


// ===================================================================== Préparation en étapes (PC)
const STEPS = [
  ['carte', 'Carte'], ['grille', 'Grille'], ['murs', 'Murs'], ['pions', 'Pions'], ['brouillard', 'Brouillard'], ['ambiance', 'Ambiance & TV'],
];
ui.wallSnapGrid = false;
ui.step = 'carte'; ui.wallMode = 'draw'; ui.wallType = 'wall'; ui.wallStart = null; ui.hover = null;
const stepsEl = PREP ? h('nav', { id: 'steps', class: 'glass' }) : null;
if (PREP) document.body.append(stepsEl);

function stepState(id) {
  if (!S) return 'todo';
  const lieu = S.kind === 'lieu';
  switch (id) {
    case 'carte': return S.map ? 'done' : 'todo';
    case 'grille': return !S.map ? 'off' : lieu ? 'skip' : S.grid.measured ? 'done' : 'todo';
    case 'murs': return !S.map ? 'off' : lieu ? 'skip' : (S.walls || []).length ? 'done' : 'todo';
    case 'pions': return !S.map ? 'off' : Object.keys(S.tokens).length ? 'done' : 'todo';
    case 'brouillard': return !S.map ? 'off' : (S.fog.ops.length > 1 || !S.fog.enabled) ? 'done' : 'todo';
    case 'ambiance': return !S.map ? 'off' : 'opt';
  }
  return 'todo';
}
function renderSteps() {
  if (!PREP || !S) return;
  stepsEl.innerHTML = '';
  STEPS.forEach(([id, label], i) => {
    const st = stepState(id);
    const mark = st === 'done' ? '✓' : st === 'skip' ? '–' : String(i + 1);
    stepsEl.append(h('button', {
      class: 'step ' + st + (ui.step === id ? ' cur' : ''), disabled: st === 'off',
      title: st === 'skip' ? 'Inutile pour une scène de type lieu' : '',
      onclick: () => goStep(id),
    }, h('b', {}, mark), label));
  });
}
function goStep(id) {
  ui.step = id;
  ui.wallStart = null;
  const tool = { carte: 'none', grille: 'none', murs: 'walls', pions: 'play', brouillard: 'fog', ambiance: 'tv' }[id];
  ui.tool = tool; ui.prevTool = tool;
  refresh(true);
  openSheet('step_' + id);
  renderSteps();
}

// ---- Feuilles des étapes
Object.assign(SHEETS, {
  step_carte: {
    title: '1 · Carte',
    build(b) {
      b.append(
        S.map ? h('div', { class: 'thumb', style: `background-image:url('${S.map.url}')` }) : h('p', { class: 'hint' }, 'Aucune carte dans cette scène.'),
        S.map ? h('p', { class: 'hint' }, `${S.map.w} × ${S.map.h} px`) : null,
        h('div', { class: 'btns' }, btn(S.map ? 'Remplacer la carte…' : 'Charger une image…', pickMap, 'pri'), btn('Importer un PDF de cartes…', importPdf)),
        h('p', { class: 'hint' }, 'Un PDF de cartes crée une scène par carte, avec détection de la grille sur chacune.'),
        S.map ? field('Type de scène', S.kind === 'lieu' ? 'Carte entière, sans grille ni murs' : 'Grille, murs, échelle 1:1',
          h('span', { class: 'seg' }, [['combat', 'Combat'], ['lieu', 'Lieu']].map(([k, l]) => pill(l, () => {
            send({ type: 'scene.kind', kind: k }); setTimeout(() => { send({ type: 'view.default' }); renderSheet(); renderSteps(); }, 80);
          }, S.kind === k ? 'on' : '')))) : null,
        S.map ? field('Éclairage du lieu', { bright: 'Plein jour : les PJ voient tout ce qui est en vue', dim: 'Pénombre : intérieur mal éclairé, crépuscule, sous-bois', dark: 'Obscurité : souterrain, nuit sans lune — il faut une torche ou la vision dans le noir' }[S.light || 'bright'],
          h('span', { class: 'seg' }, [['bright', 'Jour'], ['dim', 'Pénombre'], ['dark', 'Obscurité']].map(([k, l]) =>
            pill(l, () => { send({ type: 'scene.vision', light: k }); setTimeout(renderSheet, 80); }, (S.light || 'bright') === k ? 'on' : '')))) : null,
        S.map && S.fogMode !== 'auto' ? h('div', { class: 'btns' }, btn('Activer la vision auto (recommandé)', () => { send({ type: 'scene.vision', fogMode: 'auto' }); setTimeout(renderSheet, 80); }, 'pri')) : null,
        S.map ? h('div', { class: 'btns' }, btn('Étape suivante →', () => goStep(S.kind === 'lieu' ? 'pions' : 'grille'))) : null,
      );
    },
  },
  step_grille: {
    title: '2 · Grille',
    build(b) {
      const g = S.grid;
      const setSize = (size) => {
        send({ type: 'grid.set', grid: { size, offX: g.offX % size, offY: g.offY % size, measured: true } });
        setTimeout(() => { send({ type: 'view.default' }); renderSheet(); }, 80);
      };
      const setGrid = throttle((o) => send({ type: 'grid.set', grid: o }), 60);
      b.append(
        h('p', { class: 'hint' }, g.measured ? `Une case ≈ ${round1(g.size)} px. La grille est en rouge : elle doit tomber sur celle de l'image. Zoomez à la molette pour vérifier.`
          : 'Grille non définie.'),
        h('div', { class: 'btns' }, btn('Détecter automatiquement', autoGrid, 'pri'), btn('Mesurer à la main', startMeasure)),
        g.measured ? h('div', { class: 'btns' }, btn('½ (cases plus petites)', () => setSize(g.size / 2)), btn('×2', () => setSize(g.size * 2))) : null,
        h('details', {}, h('summary', {}, 'Ajustement fin'),
          slider('Taille de case (px)', g.size, 10, 400, 0.1, (v) => setGrid({ size: v, measured: true })),
          slider('Décalage X', g.offX, 0, g.size, 0.5, (v) => setGrid({ offX: v })),
          slider('Décalage Y', g.offY, 0, g.size, 0.5, (v) => setGrid({ offY: v }))),
        h('div', { class: 'field' }, h('label', {}, '1 case ='),
          (() => { const i = h('input', { type: 'number', step: 0.5, value: g.unit }); i.onchange = () => setGrid({ unit: parseFloat(i.value) || 1 }); return i; })(),
          (() => { const i = h('input', { type: 'text', value: g.unitName, style: 'width:60px' }); i.onchange = () => setGrid({ unitName: i.value }); return i; })()),
        toggle('Grille visible en jeu', g.show, (v) => setGrid({ show: v }), 'Inutile si la carte a déjà sa grille dessinée'),
        h('div', { class: 'btns' }, btn('Étape suivante →', () => goStep('murs'))),
      );
    },
  },
  step_murs: {
    title: '3 · Murs et portes',
    build(b) {
      const W = S.walls || [];
      const nd = W.filter((w) => w.t === 'door').length, ns = W.filter((w) => w.t === 'secret').length;
      const mode = (k, l) => pill(l, () => { ui.wallMode = k; ui.wallStart = null; renderSheet(); }, ui.wallMode === k ? 'on' : '');
      const type = (k, l) => pill(l, () => { ui.wallType = k; renderSheet(); }, ui.wallType === k ? 'on' : '');
      b.append(
        h('p', { class: 'hint' }, `${W.length - nd - ns} segments de mur, ${nd} porte(s), ${ns} porte(s) secrète(s).`),
        h('div', { class: 'btns' }, btn('Détecter les murs', detectWalls, 'pri'),
          btn('↶ Annuler', undoWalls),
          W.length ? btn('Tout effacer', () => { if (confirm('Effacer tous les murs de cette scène ?')) { pushWallHist(); send({ type: 'walls.set', walls: [] }); } }, 'danger') : null),
        h('p', { class: 'hint' }, 'La détection donne un premier jet : corrigez ensuite avec les outils ci-dessous.'),
        field('Outil', null, h('span', { class: 'seg' }, mode('draw', 'Tracer'), mode('type', 'Type'), mode('erase', 'Gomme'), mode('zone', 'Zone'))),
        ui.wallMode === 'draw' ? field('Tracer un·e', null, h('span', { class: 'seg' }, type('wall', 'Mur'), type('door', 'Porte'), type('secret', 'Secrète'))) : null,
        ui.wallMode === 'draw' ? toggle('Aimanter aux coins de la grille', ui.wallSnapGrid, (v) => { ui.wallSnapGrid = v; },
          'Sinon, seulement aux extrémités des murs existants') : null,
        h('p', { class: 'hint' }, {
          draw: 'Cliquez point par point : chaque clic ajoute un segment. Les extrémités des murs existants attirent le curseur. Échap ou clic droit pour terminer la ligne.',
          type: 'Cliquez un segment : mur → porte → porte secrète → mur.',
          erase: 'Gomme : cliquez ou glissez sur les murs à effacer (cercle rouge). Ctrl+Z pour annuler.',
          zone: 'Zone : tracez un rectangle, tous les segments dont le milieu est dedans sont effacés. Ctrl+Z pour annuler.',
        }[ui.wallMode]),
        h('div', { class: 'legend' }, ...[['wall', 'Mur', ''], ['door', 'Porte', ''], ['secret', 'Porte secrète', 'dash']].map(([k, l, c]) =>
          h('span', {}, h('i', { class: c, style: `border-color:${WALL_COLORS[k]}` }), l))),
        h('div', { class: 'btns' }, btn('Étape suivante →', () => goStep('pions'))),
      );
    },
  },
  step_pions: {
    title: '4 · Pions',
    build(b) {
      b.append(
        h('p', { class: 'hint' }, 'Placez les monstres et PNJ avant la partie. Les monstres sont cachés aux joueurs jusqu\'à ce que vous les révéliez.'),
        h('div', { class: 'btns' }, btn('+ Monstre', () => addToken(true), 'pri'), btn('+ PNJ / Joueur', () => addToken(false))),
      );
      SHEETS.tokens.build(b);
      b.append(h('div', { class: 'btns' }, btn('Étape suivante →', () => goStep('brouillard'))));
    },
  },
  step_brouillard: {
    title: '5 · Brouillard',
    build(b) {
      b.append(h('p', { class: 'hint' }, 'En vision auto, le brouillard se découvre tout seul selon ce que voient les PJ : placez juste les lumières fixes. En mode manuel, peignez l\'état de départ (Dévoiler / Recouvrir).'));
      SHEETS.fogMore.build(b);
      b.append(
        h('div', { class: 'btns' }, btn('Étape suivante →', () => goStep('ambiance'))));
    },
  },
  step_ambiance: {
    title: '6 · Ambiance & TV',
    build(b) {
      b.append(
        h('p', { class: 'hint' }, 'Cadrage de départ de la TV : glissez le cadre bleu sur la carte, ou utilisez les boutons en bas. Les cadres bleus plus petits sont les widgets.'),
        h('div', { class: 'btns' }, btn('Vue par défaut', () => send({ type: 'view.default' })), btn('Widgets…', () => openSheet('widgets'))),
        field('Orientation sur la TV', (S.view.rot || 0) ? `Carte tournée de ${(S.view.rot || 0) * 90}° (la flèche bleue montre le haut de la TV)` : 'Nord de la carte en haut de la TV',
          h('span', { class: 'seg' }, [0, 1, 2, 3].map((r) => pill(r * 90 + '°', () => { send({ type: 'view.rotate', rot: r }); setTimeout(renderSheet, 80); }, (S.view.rot || 0) === r ? 'on' : '')))),
        h('div', { class: 'btns' }, btn('Orientation automatique', () => { send({ type: 'view.rotate', rot: Shared.bestRot(ROOT, S.map) }); setTimeout(renderSheet, 80); })),
        h('h3', { style: 'margin:14px 0 4px;font-size:15px;color:#a9bcff' }, 'Sons'),
        h('div', { class: 'btns' }, btn('+ Ajouter un son', addSound)),
        ...Object.values(S.sounds).map((so) => h('div', { class: 'list-row', onclick: () => { ui.selSound = so.id; ui.tool = 'sound'; refresh(true); openSheet('sound'); } },
          h('span', { class: 'name' }, so.name), h('span', { class: 'tag' }, so.playing ? '▶ en boucle' : ''))),
        h('div', { class: 'btns' }, ROOT.activeSceneId === S.sceneId ? h('span', { class: 'hint' }, 'Scène déjà projetée.')
          : btn('▶ Projeter sur la TV', () => link.send({ type: 'scene.activate', id: S.sceneId }), 'pri')),
      );
    },
  },
  pdfPick: {
    title: 'Cartes trouvées dans le PDF',
    build(b) {
      const imgs = ui.pdfImages || [];
      b.append(h('p', { class: 'hint' }, `${imgs.length} image(s) assez grandes pour être des cartes. Les fonds de page répétés sont déjà décochés ; décochez aussi les illustrations à ignorer.`));
      const grid = h('div', { class: 'pdfgrid' });
      imgs.forEach((im) => {
        const cb = h('input', { type: 'checkbox' }); cb.checked = im.keep !== false;
        cb.onchange = () => { im.keep = cb.checked; };
        grid.append(h('label', { class: 'pdfitem' }, h('div', { class: 'thumb', style: `background-image:url('${im.url}')` }),
          h('span', {}, cb, ` p.${im.page} · ${im.w}×${im.h}`)));
      });
      b.append(grid, h('div', { class: 'btns' }, btn('Créer les scènes', createPdfScenes, 'pri'), btn('Annuler', () => {
        fetch('/api/discard', { method: 'POST', body: JSON.stringify({ urls: imgs.map((i) => i.url) }) });
        ui.pdfImages = null; closeSheet();
      })));
    },
  },
});

// ---- Import PDF
async function importPdf() {
  const f = await pickFile('application/pdf,.pdf');
  if (!f) return;
  const t0 = Date.now();
  const tick = setInterval(() => toast(`Envoi et analyse du PDF sur le Pi… ${Math.round((Date.now() - t0) / 1000)} s`, 5000), 1000);
  toast('Envoi du PDF…', 5000);
  try {
    let r;
    try { r = await fetch('/api/pdf', { method: 'POST', headers: { 'x-filename': f.name }, body: f }); }
    finally { clearInterval(tick); }
    if (!r.ok) throw new Error(await r.text());
    const { images } = await r.json();
    if (!images.length) { toast('Aucune carte trouvée dans ce PDF', 4000); return; }
    images.forEach((im) => { im.keep = !im.repeated; });
    ui.pdfImages = images; ui.pdfName = f.name.replace(/\.pdf$/i, '').slice(0, 30);
    toast(`${images.length} image(s) trouvée(s)`, 2000);
    openSheet('pdfPick');
  } catch (e) { toast('Échec de l\'import : ' + e.message, 6000); }
}
async function createPdfScenes() {
  const keep = (ui.pdfImages || []).filter((i) => i.keep !== false), drop = (ui.pdfImages || []).filter((i) => i.keep === false);
  if (drop.length) fetch('/api/discard', { method: 'POST', body: JSON.stringify({ urls: drop.map((i) => i.url) }) });
  closeSheet();
  let n = 0, firstId = null;
  const perPage = {};
  for (const im of keep) perPage[im.page] = (perPage[im.page] || 0) + 1;
  const seenPage = {};
  for (const im of keep) {
    seenPage[im.page] = (seenPage[im.page] || 0) + 1;
    const suffix = perPage[im.page] > 1 ? ` (${seenPage[im.page]})` : '';
    n++; toast(`Création des scènes… ${n}/${keep.length}`, 20000);
    try {
      const blob = await (await fetch(im.url)).blob();
      const p = await prepareImage(new File([blob], `p${im.page}.png`, { type: blob.type }));
      let url = im.url;
      if (p.resized) { url = await uploadFile(p.file); fetch('/api/discard', { method: 'POST', body: JSON.stringify({ urls: [im.url] }) }); }
      let grid = im.grid || null;
      if (p.resized && grid) { const k = p.w / im.w; grid = { size: grid.size * k, offX: grid.offX * k, offY: grid.offY * k }; }
      const id = 'sc_' + Shared.uid();
      firstId = firstId || id;
      link.send({ type: 'scene.create', id, name: `${ui.pdfName} – p.${im.page}${suffix}` });
      link.send({ type: 'map.set', sceneId: id, map: { url, w: p.w, h: p.h }, kind: grid ? 'combat' : 'lieu',
        grid: grid ? { size: grid.size, offX: grid.offX, offY: grid.offY, show: false, measured: true } : null });
    } catch (e) { console.warn(e); }
  }
  ui.pdfImages = null;
  if (firstId) { ui.editScene = firstId; setTimeout(() => { sync(); camInit = false; fitCam(); renderScenes(); goStep('carte'); }, 300); }
  toast(`${n} scène(s) créée(s). Vérifiez la grille de chacune (étape 2).`, 5000);
}

// ---- Murs : détection, édition, affichage
async function detectWalls() {
  if (!S.grid.measured) { toast('Définissez d\'abord la grille (étape 2)', 3000); return; }
  if ((S.walls || []).length && !confirm('Remplacer les murs existants par une nouvelle détection ?')) return;
  pushWallHist();
  toast('Détection des murs sur le Pi…', 60000);
  try {
    const r = await fetch('/api/walls', { method: 'POST', body: JSON.stringify({ sceneId: S.sceneId }) });
    if (!r.ok) throw new Error(await r.text());
    const d = await r.json();
    toast(`${d.walls} segments et ${d.doors} porte(s) détectés (style « ${d.style} »)`, 4000);
    setTimeout(renderSheet, 200);
  } catch (e) { toast('Échec : ' + e.message, 6000); }
}
function snapPoint(x, y) {
  const tol = 9 / R.cam.scale;
  let best = null, bd = tol;
  for (const w of S.walls || []) for (const [px, py] of [[w.x1, w.y1], [w.x2, w.y2]]) {
    const d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = [px, py]; }
  }
  if (best) return best;
  const g = S.grid;
  if (g.measured && ui.wallSnapGrid) {
    const gx = g.offX + Math.round((x - g.offX) / g.size) * g.size, gy = g.offY + Math.round((y - g.offY) / g.size) * g.size;
    if (Math.hypot(gx - x, gy - y) < g.size * 0.25) return [gx, gy];
  }
  return [x, y];
}
function segDist(px, py, w) {
  const dx = w.x2 - w.x1, dy = w.y2 - w.y1, L = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - w.x1) * dx + (py - w.y1) * dy) / L));
  return Math.hypot(px - (w.x1 + t * dx), py - (w.y1 + t * dy));
}
function wallUnder(x, y) {
  let best = null, bd = 10 / R.cam.scale;
  for (const w of S.walls || []) { const d = segDist(x, y, w); if (d < bd) { bd = d; best = w; } }
  return best;
}
ui.wallHist = [];
function pushWallHist() {
  ui.wallHist.push({ scene: S.sceneId, walls: JSON.parse(JSON.stringify(S.walls || [])) });
  if (ui.wallHist.length > 40) ui.wallHist.shift();
}
function undoWalls() {
  for (let i = ui.wallHist.length - 1; i >= 0; i--) {
    if (ui.wallHist[i].scene !== S.sceneId) continue;
    const h0 = ui.wallHist.splice(i, 1)[0];
    send({ type: 'walls.set', walls: h0.walls });
    setTimeout(renderSheet, 100);
    return;
  }
  toast('Rien à annuler', 1200);
}
const ERASE_PX = 16; // rayon de la gomme à l'écran
function eraseAt(ids, x, y) {
  const r = ERASE_PX / R.cam.scale;
  for (const w of S.walls || []) if (segDist(x, y, w) < r) ids.add(w.id);
}
function wallTap(x, y) {
  if (ui.wallMode === 'draw' || ui.wallMode === 'type') pushWallHist();
  if (ui.wallMode === 'draw') {
    const p = snapPoint(x, y);
    if (ui.wallStart && Math.hypot(p[0] - ui.wallStart[0], p[1] - ui.wallStart[1]) > 2) {
      send({ type: 'wall.add', wall: { id: 'm' + Shared.uid(), x1: ui.wallStart[0], y1: ui.wallStart[1], x2: p[0], y2: p[1], t: ui.wallType, open: false } });
    }
    ui.wallStart = p;
    if (ui.wallType !== 'wall') ui.wallStart = null; // une porte = un seul segment
    return;
  }
  if (ui.wallMode !== 'type') return;
  const w = wallUnder(x, y);
  if (!w) return;
  if (ui.wallMode === 'type') send({ type: 'wall.update', id: w.id, patch: { t: { wall: 'door', door: 'secret', secret: 'wall' }[w.t] || 'wall' } });
  setTimeout(renderSheet, 100);
}
const WALL_COLORS = { wall: '#ffd23f', door: '#4ea8ff', secret: '#c084fc' };
function drawWalls(ctx) {
  if (!S || !S.walls || !S.walls.length && !ui.wallStart) return;
  const edit = PREP && ui.step === 'murs';
  ctx.save(); ctx.lineCap = 'round';
  ctx.globalAlpha = edit ? 1 : PREP ? 0.35 : 0.9;
  for (const w of S.walls) {
    if (!PREP && w.t === 'wall') continue; // en partie : seulement les portes (touchez-les pour ouvrir/fermer)
    const [a, b] = R.toScreen(w.x1, w.y1), [c, d] = R.toScreen(w.x2, w.y2);
    ctx.strokeStyle = WALL_COLORS[w.t] || '#fff'; ctx.lineWidth = w.t === 'wall' ? 3 : 5;
    ctx.setLineDash(w.t === 'secret' ? [6, 5] : []);
    if (w.t !== 'wall' && w.open) { ctx.lineWidth = 2; ctx.setLineDash([2, 6]); } // porte ouverte
    ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke();
  }
  ctx.setLineDash([]);
  if (edit) { // légende en bas à gauche de la carte
    const items = [['wall', 'Mur'], ['door', 'Porte'], ['secret', 'Secrète']];
    ctx.globalAlpha = 1; ctx.fillStyle = 'rgba(15,15,20,.85)'; ctx.fillRect(12, R.H - 96, 150, 84);
    ctx.font = '13px system-ui'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    items.forEach(([k, l], i) => {
      const y = R.H - 80 + i * 26;
      ctx.strokeStyle = WALL_COLORS[k]; ctx.lineWidth = k === 'wall' ? 3 : 5; ctx.setLineDash(k === 'secret' ? [6, 5] : []);
      ctx.beginPath(); ctx.moveTo(24, y); ctx.lineTo(60, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#eee'; ctx.fillText(l, 70, y);
    });
  }
  if (edit && g && g.kind === 'wallErase') {
    ctx.strokeStyle = '#ff5d5d'; ctx.lineWidth = 7; ctx.globalAlpha = 0.85;
    for (const w of S.walls) if (g.ids.has(w.id)) {
      const [a, b] = R.toScreen(w.x1, w.y1), [c, d] = R.toScreen(w.x2, w.y2);
      ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke();
    }
  }
  if (edit && ui.wallMode === 'erase' && ui.hover) {
    const [hx, hy] = R.toScreen(ui.hover[0], ui.hover[1]);
    ctx.globalAlpha = 1; ctx.strokeStyle = '#ff5d5d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(hx, hy, ERASE_PX, 0, Math.PI * 2); ctx.stroke();
  }
  if (edit && ui.wallMode === 'type' && ui.hover) {
    const w = wallUnder(ui.hover[0], ui.hover[1]);
    if (w) {
      const [a, b] = R.toScreen(w.x1, w.y1), [c, d] = R.toScreen(w.x2, w.y2);
      ctx.strokeStyle = ui.wallMode === 'erase' ? '#ff5d5d' : '#fff'; ctx.lineWidth = 8; ctx.globalAlpha = 0.7;
      ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke();
    }
  }
  if (edit && ui.wallMode === 'draw' && ui.hover) {
    const p = snapPoint(ui.hover[0], ui.hover[1]), [px, py] = R.toScreen(p[0], p[1]);
    ctx.globalAlpha = 1; ctx.fillStyle = WALL_COLORS[ui.wallType];
    ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
    if (ui.wallStart) {
      const [sx, sy] = R.toScreen(...ui.wallStart);
      ctx.strokeStyle = WALL_COLORS[ui.wallType]; ctx.lineWidth = 3; ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(px, py); ctx.stroke();
    }
  }
  ctx.restore();
}
if (PREP) {
  canvas.addEventListener('pointermove', (e) => { if (S && S.map) ui.hover = R.toMap(...P(e)); });
  canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); ui.wallStart = null; });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ui.wallStart = null;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && ui.step === 'murs' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
      e.preventDefault(); undoWalls();
    }
  });
}

setTool('play');
function frame() {
  sync();
  if (S && S.map) {
    R.draw(S, {
      tokenOverrides: overrides, liveStroke, selected: ui.sheet === 'token' ? ui.selected : null,
      noFog: PREP && ['carte', 'grille', 'murs'].includes(ui.step), // en préparation, on voit la carte en clair
      gridPreview: ui.sheet === 'gridCheck' || ui.sheet === 'step_grille' ? { color: '#ff3b5c', alpha: 0.85 } : gridPreview,
      after(ctx) {
        const r = tableRect();
        const [x0, y0] = R.toScreen(r.x0, r.y0), [x1, y1] = R.toScreen(r.x1, r.y1);
        ctx.save();
        ctx.strokeStyle = ui.tool === 'tv' ? '#6c8cff' : 'rgba(108,140,255,.55)';
        ctx.lineWidth = ui.tool === 'tv' ? 3 : 1.5; ctx.setLineDash([8, 6]);
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.setLineDash([]);
        { // haut de la TV : trait plein + petite flèche, utile quand la carte est tournée
          const tv = S.tvScreen, [ax, ay] = R.toScreen(...tvToMap(0, 0)), [bx, by] = R.toScreen(...tvToMap(tv.w, 0));
          const [ox, oy] = R.toScreen(...tvToMap(tv.w / 2, tv.h / 2)), mxp = (ax + bx) / 2, myp = (ay + by) / 2;
          const len = Math.hypot(ox - mxp, oy - myp) || 1, ux = (mxp - ox) / len, uy = (myp - oy) / len;
          ctx.lineWidth = ui.tool === 'tv' ? 4 : 2.5;
          ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
          ctx.fillStyle = ctx.strokeStyle; ctx.beginPath();
          ctx.moveTo(mxp + ux * 12, myp + uy * 12); ctx.lineTo(mxp - uy * 9, myp + ux * 9); ctx.lineTo(mxp + uy * 9, myp - ux * 9); ctx.fill();
        }
        const box = liveRect || (measureBox && { x0: measureBox.x, y0: measureBox.y, x1: measureBox.x + measureBox.w, y1: measureBox.y + measureBox.h });
        if (box) {
          const [a, b] = R.toScreen(box.x0, box.y0), [c, d] = R.toScreen(box.x1, box.y1);
          const col = ui.tool === 'measure' ? '108,140,255' : ui.tool === 'walls' ? '255,93,93' : ui.fogMode === 'reveal' ? '61,220,132' : '255,93,93';
          ctx.fillStyle = `rgba(${col},.15)`; ctx.strokeStyle = `rgb(${col})`; ctx.lineWidth = 2;
          ctx.fillRect(a, b, c - a, d - b); ctx.strokeRect(a, b, c - a, d - b);
        }
        if (ui.tool === 'tv') {
          for (const b of widgetBoxes()) {
            const [a1, b1] = R.toScreen(b.x0, b.y0), [c1, d1] = R.toScreen(b.x1, b.y1);
            ctx.fillStyle = 'rgba(108,140,255,.25)'; ctx.strokeStyle = '#6c8cff'; ctx.lineWidth = 2;
            ctx.fillRect(a1, b1, c1 - a1, d1 - b1); ctx.strokeRect(a1, b1, c1 - a1, d1 - b1);
            ctx.fillStyle = '#fff'; ctx.font = '12px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
            ctx.fillText(({ init: 'Initiative', ruler: 'Règle', party: 'Groupe' })[b.id], a1 + 4, b1 + 3);
          }
        }
        drawRulerMJ(ctx);
        drawWalls(ctx);
        drawLights(ctx);
        if (ui.tool === 'fog' && ui.fogShape === 'brush' && g && g.kind === 'brush' && ptrs.size === 1) {
          const p = [...ptrs.values()][0];
          ctx.strokeStyle = ui.fogMode === 'reveal' ? '#3ddc84' : '#ff5d5d'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(p[0], p[1], brushPx() * R.cam.scale, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
      },
    });
  } else R.draw(null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
