// Code partagé serveur / navigateur : état initial + réducteur d'actions.
// Toutes les modifications passent par applyAction(), appliquée à l'identique
// sur le serveur et sur chaque client => l'état reste synchronisé.
//
// Structure de l'état :
//   { scenes: {id: Scene}, sceneOrder: [id], activeSceneId, settings, tableScreen }
//   Scene = { id, name, map, grid, view, fog, tokens, drawings, sounds }
// Les actions de scène portent un `sceneId` (par défaut : la scène projetée).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Shared = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DEFAULT_SETTINGS = {
    // Cadre IR
    frameEnabled: true,     // interrupteur général du tactile sur la table
    physicalPions: true,    // détecter les objets posés comme pions
    invertX: false,
    invertY: false,
    swapXY: false,
    calib: null,            // [a,b,c,d,e,f] : X = a*x+b*y+c ; Y = d*x+e*y+f
    deadMargin: 0,          // px écran ignorés sur les bords
    smoothing: 0.3,         // 0 = brut, 0.9 = très lissé
    moveTol: 15,            // px : en dessous, le contact est "immobile"
    holdMs: 700,            // durée d'immobilité pour reconnaître un pion physique
    minContact: 0,          // px, ignore les contacts plus petits (0 = off)
    maxContact: 0,          // px, ignore les contacts plus grands (0 = off)
    reattachDist: 150,      // px écran : rayon pour reconnaître un pion reposé
    physicalVision: 4,      // cases : vision des pions physiques (0 = aucune)
    tapPing: true,          // tap court sur la table = ping
    tableMoveTokens: true,  // déplacer les pions virtuels au doigt
    screenMode: 'native',   // résolution de l'écran de la table : 'native', '1080' ou 'auto' (selon la carte)
    tableDraw: false,       // dessiner au doigt sur la table
    debugTouches: false,
    fogOpacityMJ: 0.5,
    // Écran
    tvDiagonal: 32,         // pouces, pour l'échelle 1:1
    cellMm: 25,             // taille d'une case à l'échelle 1:1 (socle de figurine)
  };

  function defaultGrid() {
    return { show: false, size: 70, offX: 0, offY: 0, color: '#ffffff', alpha: 0.3, unit: 1.5, unitName: 'm', measured: false };
  }
  // Grille par défaut : on devine ~30 cases sur la plus grande dimension
  function guessGrid(map, prev) {
    const size = Math.max(10, Math.round(Math.max(map.w, map.h) / 30));
    return Object.assign(defaultGrid(), { size, unit: prev ? prev.unit : 1.5, unitName: prev ? prev.unitName : 'm' });
  }
  // Tailles des pions et visions exprimées en cases -> pixels carte
  function tokenRadius(s, t) { return ((t.size || 1) * s.grid.size) / 2; }
  function visionPx(s, t) { return (t.vision || 0) * s.grid.size; }

  // Écran de la TV vu dans le sens de la carte : largeur et hauteur échangées si la carte est tournée d'un quart de tour
  function screenFor(st, s) {
    const ts = st.tableScreen;
    return (s.view && s.view.rot || 0) % 2 ? { w: ts.h, h: ts.w } : { w: ts.w, h: ts.h };
  }
  // Orientation qui affiche la carte la plus grande possible sur la TV (0 = normale, 1 = quart de tour)
  function bestRot(st, map) {
    const ts = st.tableScreen;
    const f0 = Math.min(ts.w / map.w, ts.h / map.h), f1 = Math.min(ts.w / map.h, ts.h / map.w);
    return f1 > f0 * 1.05 ? 1 : 0;
  }

  // Zoom TV pour qu'une case mesure cellMm à l'écran (échelle 1:1 des figurines)
  function zoom1to1(st, s) {
    if (!s.map) return 1;
    const ts = screenFor(st, s), set = st.settings;
    const pxPerMm = Math.hypot(ts.w, ts.h) / (set.tvDiagonal * 25.4);
    const base = Math.min(ts.w / s.map.w, ts.h / s.map.h);
    return (set.cellMm * pxPerMm) / (s.grid.size * base);
  }
  // Vue par défaut : combat = 1:1 centré, lieu = carte entière
  function defaultView(st, s) {
    if (!s.map) return { cx: 0, cy: 0, zoom: 1 };
    const z = s.kind === 'combat' && s.grid.measured ? zoom1to1(st, s) : 1;
    return { cx: s.map.w / 2, cy: s.map.h / 2, zoom: Math.max(0.2, Math.min(20, z)), rot: (s.view && s.view.rot) || 0 };
  }

  function newScene(id, name) {
    return {
      id, name: name || 'Nouvelle scène',
      kind: 'combat', // 'combat' (grille, murs, 1:1) ou 'lieu' (carte entière)
      map: null, // {url, w, h}
      grid: defaultGrid(),
      view: { cx: 0, cy: 0, zoom: 1 },
      fog: { enabled: true, rev: 0, ops: [{ t: 'reset', m: 'hide' }] },
      tokens: {},
      drawings: [],
      sounds: {},
      initiative: [], // ids de pions, dans l'ordre de jeu
      walls: [],      // {id, x1, y1, x2, y2, t: 'wall'|'door'|'secret', open}
      fogMode: 'auto', // 'manual' (pinceau) ou 'auto' (vision calculée d'après les murs et la lumière)
      light: 'bright',   // lumière ambiante : 'bright' (jour), 'dim' (pénombre), 'dark' (obscurité)
      lights: [],        // sources fixes : {id, x, y, bright, dim, tint} en cases
      party: { mode: 'tactic' }, // 'explore' : un pion Groupe ; 'tactic' : un pion par PJ
    };
  }

  // Widgets de la TV (position en fraction d'écran, indépendante de la carte)
  function defaultWidgets() {
    return {
      init: { show: true, x: 0.02, y: 0.04, scale: 1, rot: 0, collapsed: false },
      ruler: { show: true, x: 0.95, y: 0.9, scale: 1, rot: 0 },
      party: { show: true, x: 0.02, y: 0.9, scale: 1, rot: 0 },
    };
  }

  function initialState() {
    const sc = newScene('s_default', 'Scène 1');
    return {
      scenes: { [sc.id]: sc },
      sceneOrder: [sc.id],
      activeSceneId: sc.id,
      tableScreen: { w: 1920, h: 1080 },
      settings: Object.assign({}, DEFAULT_SETTINGS),
      widgets: defaultWidgets(),
    };
  }

  // Ancien format (une seule scène à la racine) -> nouveau format
  function migrate(saved) {
    const st = initialState();
    if (!saved) return st;
    if (saved.scenes) {
      Object.assign(st, saved);
      st.scenes = saved.scenes;
    } else {
      const sc = st.scenes.s_default;
      for (const k of ['map', 'grid', 'view', 'fog', 'tokens', 'drawings', 'sounds']) if (saved[k]) sc[k] = saved[k];
      if (saved.tableScreen) st.tableScreen = saved.tableScreen;
    }
    st.settings = Object.assign({}, DEFAULT_SETTINGS, saved.settings || {});
    for (const id in st.scenes) {
      const sc = st.scenes[id];
      sc.grid = Object.assign(defaultGrid(), sc.grid || {});
      if (!Array.isArray(sc.initiative)) sc.initiative = [];
      if (!Array.isArray(sc.walls)) sc.walls = [];
      if (!sc.fogMode) sc.fogMode = 'manual';
      if (!sc.light) sc.light = 'bright';
      if (!Array.isArray(sc.lights)) sc.lights = [];
      if (!sc.party) sc.party = { mode: 'tactic' };
      if (!sc.kind) sc.kind = 'combat';
    }
    const dw = defaultWidgets(), w = saved.widgets || {};
    st.widgets = { init: Object.assign(dw.init, w.init), ruler: Object.assign(dw.ruler, w.ruler), party: Object.assign(dw.party, w.party) };
    st.sceneOrder = (st.sceneOrder || []).filter((id) => st.scenes[id]);
    for (const id in st.scenes) if (!st.sceneOrder.includes(id)) st.sceneOrder.push(id);
    if (!st.scenes[st.activeSceneId]) st.activeSceneId = st.sceneOrder[0];
    return st;
  }

  // Vue "à plat" d'une scène, avec les réglages globaux, pour le rendu
  function sceneView(st, id) {
    const sc = st.scenes[id || st.activeSceneId] || st.scenes[st.activeSceneId];
    return Object.assign({}, sc, { sceneId: sc.id, settings: st.settings, tableScreen: screenFor(st, sc), tvScreen: st.tableScreen });
  }

  // Actions non persistées : simplement relayées à tous les clients.
  const TRANSIENT = new Set(['ping', 'sound.play', 'calib.start', 'calib.cancel', 'ruler.show']);

  function uid() {
    return Math.random().toString(36).slice(2, 10);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ---------- Groupe (exploration) / pions individuels (tactique) ----------
  const isPCtok = (t) => t.pc === true || (t.pc === undefined && !t.physical && (t.vision || 0) > 0);
  function partyMembers(s) {
    return Object.values(s.tokens).filter((t) => !t.isGroup && !t.physical && isPCtok(t) && t.party !== false);
  }
  // le segment (ax,ay)-(bx,by) coupe-t-il un mur ou une porte fermée ?
  function blocked(s, ax, ay, bx, by) {
    for (const w of s.walls || []) {
      if (w.t !== 'wall' && w.open) continue;
      const d1x = bx - ax, d1y = by - ay, d2x = w.x2 - w.x1, d2y = w.y2 - w.y1;
      const den = d1x * d2y - d1y * d2x;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((w.x1 - ax) * d2y - (w.y1 - ay) * d2x) / den, u = ((w.x1 - ax) * d1y - (w.y1 - ay) * d1x) / den;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) return true;
    }
    return false;
  }
  // cases libres autour d'un point, en spirale, atteignables sans traverser de mur
  function freeCellsAround(s, x, y, n) {
    const g = s.grid, sz = g.size;
    const cx = Math.floor((x - g.offX) / sz), cy = Math.floor((y - g.offY) / sz);
    const center = (i, j) => [g.offX + (i + 0.5) * sz, g.offY + (j + 0.5) * sz];
    const [ox, oy] = center(cx, cy);
    const out = [];
    for (let r = 0; r <= 6 && out.length < n; r++) {
      const ring = [];
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r) ring.push([i, j]);
      ring.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
      for (const [i, j] of ring) {
        if (out.length >= n) break;
        const [px, py] = center(cx + i, cy + j);
        if (s.map && (px < 0 || py < 0 || px > s.map.w || py > s.map.h)) continue;
        if (blocked(s, ox, oy, px, py)) continue;
        out.push([px, py]);
      }
    }
    while (out.length < n) out.push([ox, oy]);
    return out;
  }
  const SENSE_RANK = { normal: 0, lowlight: 1, dark: 2 };
  function partyExplore(st, s) {
    const m = partyMembers(s).filter((t) => !t.stowed);
    if (!m.length) return false;
    // point de ralliement : le membre le plus proche du centre du groupe (jamais dans un mur)
    const mx = m.reduce((a, t) => a + t.x, 0) / m.length, my = m.reduce((a, t) => a + t.y, 0) / m.length;
    const lead = m.slice().sort((a, b) => Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my))[0];
    const senses = m.reduce((best, t) => (SENSE_RANK[t.senses || 'normal'] > SENSE_RANK[best] ? t.senses : best), 'normal');
    const light = m.reduce((best, t) => (t.light && (t.light.bright + t.light.dim) > (best ? best.bright + best.dim : 0) ? t.light : best), null);
    for (const t of m) t.stowed = true;
    s.tokens.grp = Object.assign(s.tokens.grp || {}, {
      id: 'grp', isGroup: true, pc: true, name: 'Groupe', x: lead.x, y: lead.y, size: 1, color: '#e0b030',
      visible: true, senses, light, members: m.map((t) => t.id), lastReveal: null,
    });
    s.party.mode = 'explore';
    s.view.follow = 'grp';
    applyFollow(st, s);
    return true;
  }
  function partyTactic(st, s) {
    const g = s.tokens.grp;
    const m = partyMembers(s).filter((t) => t.stowed || !g);
    if (g) {
      const cells = freeCellsAround(s, g.x, g.y, m.length);
      m.forEach((t, i) => { t.x = cells[i][0]; t.y = cells[i][1]; t.stowed = false; delete t.lastReveal; });
      delete s.tokens.grp;
      s.view.cx = g.x; s.view.cy = g.y;
    }
    for (const t of partyMembers(s)) t.stowed = false;
    s.party.mode = 'tactic';
    if (s.view.follow === 'grp') s.view.follow = null;
    return true;
  }

  // Caméra qui suit un pion (ou le groupe) : recentre seulement quand on approche du bord (20 %)
  function applyFollow(st, s) {
    const f = s.view.follow;
    if (!f || !s.map) return;
    const pts = f === 'party'
      ? Object.values(s.tokens).filter((t) => t.visible !== false && !t.physical && !t.stowed && isPCtok(t))
      : (s.tokens[f] ? [s.tokens[f]] : []);
    if (!pts.length) return;
    const ts = screenFor(st, s), sc = Math.min(ts.w / s.map.w, ts.h / s.map.h) * s.view.zoom;
    const mx = (ts.w / 2 / sc) * 0.6, my = (ts.h / 2 / sc) * 0.6;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const t of pts) { x0 = Math.min(x0, t.x); x1 = Math.max(x1, t.x); y0 = Math.min(y0, t.y); y1 = Math.max(y1, t.y); }
    let { cx, cy } = s.view;
    if (x1 - x0 > 2 * mx) cx = (x0 + x1) / 2; else { if (x1 > cx + mx) cx = x1 - mx; if (x0 < cx - mx) cx = x0 + mx; }
    if (y1 - y0 > 2 * my) cy = (y0 + y1) / 2; else { if (y1 > cy + my) cy = y1 - my; if (y0 < cy - my) cy = y0 + my; }
    s.view.cx = cx; s.view.cy = cy;
  }

  function revealFromToken(s, t) {
    if (s.fogMode === 'auto') return; // en mode auto, c'est la TV qui calcule l'exploration
    const r = visionPx(s, t);
    if (!(r > 0) || !s.fog.enabled || t.visible === false || t.lifted) return;
    const lr = t.lastReveal;
    if (!lr || Math.hypot(lr[0] - t.x, lr[1] - t.y) > r / 4) {
      s.fog.ops.push({ t: 'c', x: t.x, y: t.y, r, m: 'reveal' });
      t.lastReveal = [t.x, t.y];
    }
  }

  // Actions globales (sur la racine)
  function applyGlobal(st, a) {
    switch (a.type) {
      case 'settings.set':
        Object.assign(st.settings, a.settings);
        return true;
      case 'widget.set':
        if (!st.widgets[a.id]) return false;
        Object.assign(st.widgets[a.id], a.patch);
        return true;
      case 'table.hello':
        st.tableScreen = { w: a.w, h: a.h };
        return true;
      case 'scene.create': {
        if (st.scenes[a.id]) return false;
        st.scenes[a.id] = newScene(a.id, a.name);
        st.sceneOrder.push(a.id);
        return true;
      }
      case 'scene.import': {
        if (!a.scene || !a.scene.id || st.scenes[a.scene.id]) return false;
        st.scenes[a.scene.id] = Object.assign(newScene(a.scene.id), a.scene);
        st.sceneOrder.push(a.scene.id);
        return true;
      }
      case 'scene.duplicate': {
        const src = st.scenes[a.from];
        if (!src || st.scenes[a.id]) return false;
        const sc = clone(src);
        sc.id = a.id; sc.name = a.name || src.name + ' (copie)';
        st.scenes[a.id] = sc;
        st.sceneOrder.splice(st.sceneOrder.indexOf(a.from) + 1, 0, a.id);
        return true;
      }
      case 'scene.rename':
        if (!st.scenes[a.id]) return false;
        st.scenes[a.id].name = String(a.name || '').slice(0, 60) || 'Sans nom';
        return true;
      case 'scene.delete': {
        if (!st.scenes[a.id] || st.sceneOrder.length <= 1) return false;
        delete st.scenes[a.id];
        st.sceneOrder = st.sceneOrder.filter((x) => x !== a.id);
        if (st.activeSceneId === a.id) st.activeSceneId = st.sceneOrder[0];
        return true;
      }
      case 'scene.move': {
        const i = st.sceneOrder.indexOf(a.id), j = i + a.dir;
        if (i < 0 || j < 0 || j >= st.sceneOrder.length) return false;
        st.sceneOrder.splice(i, 1); st.sceneOrder.splice(j, 0, a.id);
        return true;
      }
      case 'scene.activate':
        if (!st.scenes[a.id]) return false;
        st.activeSceneId = a.id;
        return true;
    }
    return null; // pas une action globale
  }

  // Actions de scène
  function applyScene(st, s, a) {
    switch (a.type) {
      case 'map.set':
        s.map = a.map;
        s.grid = Object.assign(guessGrid(a.map, s.grid), a.grid || {});
        if (a.kind) s.kind = a.kind;
        s.view = { rot: bestRot(st, a.map) }; // orientation automatique selon le format de la carte
        s.view = defaultView(st, s);
        s.fog.ops = [{ t: 'reset', m: 'hide' }];
        s.fog.rev++;
        s.drawings = [];
        s.walls = [];
        for (const id in s.tokens) {
          if (s.tokens[id].physical) delete s.tokens[id];
          else delete s.tokens[id].lastReveal;
        }
        return true;
      case 'fog.add':
        s.fog.ops.push(a.op);
        return true;
      case 'fog.reset':
        s.fog.ops = [{ t: 'reset', m: a.m === 'reveal' ? 'reveal' : 'hide' }];
        s.fog.rev++;
        for (const id in s.tokens) delete s.tokens[id].lastReveal;
        return true;
      case 'fog.undo':
        if (s.fog.ops.length > 1 && s.fog.ops[s.fog.ops.length - 1].t !== 'img') { s.fog.ops.pop(); s.fog.rev++; }
        return true;
      case 'fog.compact': // les n premières opérations sont remplacées par une image du brouillard (calculée par la TV)
        if (typeof a.url !== 'string' || !a.url.startsWith('/uploads/') || a.rev !== s.fog.rev || !(a.n > 0) || a.n > s.fog.ops.length) return false;
        s.fog.ops = [{ t: 'img', url: a.url }].concat(s.fog.ops.slice(a.n));
        s.fog.rev++;
        return true;
      case 'fog.enable':
        s.fog.enabled = !!a.enabled;
        return true;
      case 'token.upsert': {
        const prev = s.tokens[a.token.id];
        const t = Object.assign(
          prev || { name: 'Pion', x: 0, y: 0, size: 1, color: '#e0b030', vision: 0, visible: true, physical: false },
          a.token
        );
        s.tokens[t.id] = t;
        revealFromToken(s, t);
        applyFollow(st, s);
        return true;
      }
      case 'token.move': {
        const t = s.tokens[a.id];
        if (!t) return false;
        t.x = a.x; t.y = a.y;
        revealFromToken(s, t);
        applyFollow(st, s);
        return true;
      }
      case 'token.remove':
        delete s.tokens[a.id];
        s.initiative = s.initiative.filter((id) => id !== a.id);
        if (s.view.follow === a.id) s.view.follow = null;
        return true;
      case 'walls.set':
        s.walls = Array.isArray(a.walls) ? a.walls : [];
        return true;
      case 'wall.add':
        if (!a.wall || !a.wall.id) return false;
        s.walls.push(a.wall);
        return true;
      case 'wall.remove':
        s.walls = s.walls.filter((w) => w.id !== a.id);
        return true;
      case 'wall.update': {
        const w = s.walls.find((x) => x.id === a.id);
        if (!w) return false;
        Object.assign(w, a.patch);
        return true;
      }
      case 'scene.vision':
        if (a.fogMode) s.fogMode = a.fogMode === 'auto' ? 'auto' : 'manual';
        if (a.light) s.light = ['bright', 'dim', 'dark'].includes(a.light) ? a.light : 'bright';
        return true;
      case 'light.upsert': {
        const l = s.lights.find((x) => x.id === a.light.id);
        if (l) Object.assign(l, a.light); else s.lights.push(Object.assign({ x: 0, y: 0, bright: 4, dim: 4 }, a.light));
        return true;
      }
      case 'light.remove':
        s.lights = s.lights.filter((x) => x.id !== a.id);
        return true;
      case 'party.explore':
        return partyExplore(st, s);
      case 'party.tactic':
        return partyTactic(st, s);
      case 'init.set':
        s.initiative = (a.order || []).filter((id) => s.tokens[id]);
        return true;
      case 'view.follow':
        s.view.follow = a.follow || null;
        applyFollow(st, s);
        return true;
      case 'tokens.clearPhysical':
        for (const id in s.tokens) if (s.tokens[id].physical) delete s.tokens[id];
        s.initiative = s.initiative.filter((id) => s.tokens[id]);
        return true;
      case 'draw.add':
        s.drawings.push(a.stroke);
        return true;
      case 'draw.undo':
        s.drawings.pop();
        return true;
      case 'draw.clear':
        s.drawings = [];
        return true;
      case 'scene.kind':
        s.kind = a.kind === 'lieu' ? 'lieu' : 'combat';
        if (s.kind === 'lieu') s.grid.show = false;
        return true;
      case 'view.default':
        s.view = Object.assign(defaultView(st, s), { follow: s.view.follow || null });
        applyFollow(st, s);
        return true;
      case 'view.rotate': { // quart de tour de la carte sur la TV (le cadrage est refait)
        const follow = s.view.follow || null;
        s.view.rot = ((a.rot != null ? a.rot : (s.view.rot || 0) + 1) % 4 + 4) % 4;
        const cx = s.view.cx, cy = s.view.cy;
        s.view = Object.assign(defaultView(st, s), { follow });
        if (s.map && s.kind === 'combat') { s.view.cx = cx; s.view.cy = cy; }
        applyFollow(st, s);
        return true;
      }
      case 'view.set':
        if ('cx' in a.view || 'cy' in a.view) s.view.follow = null; // déplacement manuel = fin du suivi
        Object.assign(s.view, a.view);
        s.view.zoom = Math.max(0.2, Math.min(20, s.view.zoom));
        return true;
      case 'grid.set':
        Object.assign(s.grid, a.grid);
        return true;
      case 'sound.upsert': {
        const prev = s.sounds[a.sound.id];
        s.sounds[a.sound.id] = Object.assign(
          prev || { name: 'Son', url: '', x: 0, y: 0, radius: 10, vol: 0.8, playing: false }, // radius en cases
          a.sound
        );
        return true;
      }
      case 'sound.remove':
        delete s.sounds[a.id];
        return true;
      default:
        return TRANSIENT.has(a.type);
    }
  }

  // Retourne true si l'action a été appliquée.
  function applyAction(st, a) {
    const g = applyGlobal(st, a);
    if (g !== null) return g;
    if (TRANSIENT.has(a.type)) return true;
    const s = st.scenes[a.sceneId || st.activeSceneId];
    if (!s) return false;
    return applyScene(st, s, a);
  }

  // Distance PF2e entre deux points carte : centres de cases, diagonales 1 puis 2 en alternance
  function pf2Distance(s, a, b) {
    const g = s.grid, c = (v, o) => Math.floor((v - o) / g.size);
    const dx = Math.abs(c(b[0], g.offX) - c(a[0], g.offX)), dy = Math.abs(c(b[1], g.offY) - c(a[1], g.offY));
    const diag = Math.min(dx, dy), straight = Math.max(dx, dy) - diag;
    const cases = straight + diag + Math.floor(diag / 2);
    return { cases, dist: cases * g.unit, unit: g.unitName };
  }
  function cellCenter(s, x, y) {
    const g = s.grid;
    return [g.offX + (Math.floor((x - g.offX) / g.size) + 0.5) * g.size, g.offY + (Math.floor((y - g.offY) / g.size) + 0.5) * g.size];
  }

  return { screenFor, bestRot, partyMembers, freeCellsAround, pf2Distance, cellCenter, zoom1to1, defaultView, DEFAULT_SETTINGS, initialState, migrate, sceneView, newScene, applyAction, TRANSIENT, uid,
    tokenRadius, visionPx, guessGrid };
});
