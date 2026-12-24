// ---------------------------------------------------------------------------
// Regional layout — gives the endless road a sense of place.
//
// The route is cut into REGION_LEN stretches, each a region (town, farmland, forest,
// lakeside, highlands, countryside) with a generated place name. Regions do two things:
//   1. thin/boost the existing scenery pool per kind (sceneryHidden), and
//   2. spawn regional set-pieces from small object pools (houses, street lamps, barns,
//      wind turbines, groves, distant mountains, lakes with docks, crop fields, campsites,
//      billboards, welcome signs).
// Every decision is a pure hash of (ROUTE_SEED, position along the road), never Math.random, so the
// same road always has the same layout — on Live Road everyone sees the same town — and
// gameplay RNG ordering is untouched. Pieces are placed once on spawn (static), shifted on
// rebase, and recycled behind the car.
// ---------------------------------------------------------------------------
const REGION_LEN = 1100;
const REGION_SETS = {
  summer:  ['countryside', 'farmland', 'forest', 'town', 'lakeside', 'highlands'],
  spring:  ['countryside', 'farmland', 'forest', 'town', 'lakeside', 'highlands'],
  monsoon: ['countryside', 'farmland', 'forest', 'town', 'lakeside', 'highlands'],
  winter:  ['countryside', 'forest', 'town', 'lakeside', 'highlands'],
  desert:  ['countryside', 'town', 'highlands', 'lakeside']
};
const REGION_LABEL = { countryside: 'Countryside', farmland: 'Farmland', forest: 'Pine Forest', town: 'Town', lakeside: 'Lakeside', highlands: 'Highlands' };
const REGION_LABEL_SEASON = {
  desert: { countryside: 'Scrubland', highlands: 'Mesa Country', lakeside: 'Oasis', town: 'Desert Town' },
  winter: { lakeside: 'Frozen Lakes', forest: 'Snow Forest' }
};
const NAME_PRE = ['Maple', 'Cedar', 'Willow', 'Stone', 'Red', 'Silver', 'Bright', 'Fox', 'Oak', 'Clear', 'Elder', 'Ash', 'Iron', 'Lark', 'Moss', 'Amber', 'Heron', 'Juniper'];
const NAME_SUF = ['brook', 'field', 'ridge', 'haven', 'dale', 'ford', 'wood', 'hollow', 'crest', 'vale', 'mere', 'stead', 'water', 'gate', 'bury', 'well'];

// Existing scenery kinds kept per region (probability; kinds not listed are always kept).
const REGION_KEEP = {
  countryside: { tree: .7, rock: .6, field: 1, lake: .5, mailbox: .8, building: 0, church: .5, pizza: .3, watertank: .6, park: .3, stall: .6, market: .2, fuelstation: .5 },
  farmland:    { tree: .35, rock: .3, field: 1, lake: .3, bush: .6, building: 0, church: .4, pizza: 0, park: 0, market: .6, fuelstation: .4 },
  forest:      { tree: 1, rock: 1, fence: .2, field: 0, lake: .5, mailbox: .2, building: 0, church: 0, pizza: 0, watertank: 0, park: 0, stall: .2, market: 0, fuelstation: .3 },
  town:        { tree: .3, rock: .1, fence: .4, field: 0, lake: .1, bush: .6 },
  lakeside:    { tree: .6, rock: .7, fence: .3, field: .2, lake: 1, mailbox: .3, building: 0, church: .3, pizza: .3, watertank: 0, park: .8, stall: .5, market: .2, fuelstation: .2 },
  highlands:   { tree: .45, rock: 1, fence: .2, field: 0, lake: .3, bush: .5, mailbox: .1, building: 0, church: .2, pizza: 0, watertank: 0, park: 0, stall: .2, market: 0, fuelstation: .3 }
};
const ON_ROAD_KINDS = ['barricade', 'haybale', 'crate', 'barrel', 'ramp', 'oil', 'puddle', 'mud'];

// Set-pieces: gap = grid cell (m) — at most one per cell; w = presence chance per region;
// foot = footprint radius kept clear of the road; pad = terrain flattened under it (m);
// n = pool size.
const PIECES = {
  house:     { n: 20, gap: 34,  off: [12, 22],   foot: 6,  pad: 6.5, w: { town: .75, countryside: .22, farmland: .2, lakeside: .25 } },
  lamp:      { n: 26, gap: 30,  off: [0, 0],     foot: 0,  w: { town: 1 } },
  billboard: { n: 5,  gap: 380, off: [9.5, 13],  foot: 3,  w: { town: .6, countryside: .35, farmland: .3, highlands: .2, lakeside: .25, forest: .15 } },
  barn:      { n: 4,  gap: 240, off: [26, 40],   foot: 10, pad: 11, w: { farmland: .55, countryside: .15 } },
  turbine:   { n: 7,  gap: 110, off: [55, 120],  foot: 4,  w: { farmland: .4, countryside: .25, highlands: .35 } },
  grove:     { n: 12, gap: 55,  off: [14, 45],   foot: 9,  pad: 7, w: { forest: .85, highlands: .25, lakeside: .25, countryside: .12 } },
  mountain:  { n: 10, gap: 130, off: [175, 240], foot: 75, w: { highlands: .95, forest: .35, lakeside: .35, countryside: .12, farmland: .08 } },
  lakeset:   { n: 3,  gap: 400, off: [52, 66],   foot: 32, pad: 31, level: true, w: { lakeside: .7 } },
  cropfield: { n: 8,  gap: 85,  off: [28, 48],   foot: 22, pad: 21, w: { farmland: .8, countryside: .15 } },
  campsite:  { n: 3,  gap: 280, off: [15, 21],   foot: 5,  pad: 5, w: { forest: .4, lakeside: .35, highlands: .15 } }
};
const PIECE_KEYS = Object.keys(PIECES);
const LAYOUT_AHEAD = SCENERY_SPAN, LAYOUT_BEHIND = 120;
const PAD_BEHIND = 300;   // pads outlive their piece until past the terrain grid (TSPAN/2) → no terrain pop
const PAD_FADE = 12;
const LAYOUT = { group: null, pools: {}, cursor: {}, signs: [], signCursor: 0, regionK: null, pads: [] };

// Lakes need level ground, not just smooth ground: the land beside a sloping road tilts with
// it, which buried one shore and left the other hanging. Pads that carry a `level` pull the
// ground to that height; k (0 in the road corridor → 1 well clear of it) keeps the road and
// its verge untouched.
function padLevel(h, x, z, k) {
  const P = LAYOUT.pads; if (!P.length || k <= 0) return h;
  for (let i = 0; i < P.length; i++) {
    const p = P[i]; if (p.level === undefined) continue;
    const dx = x - p.x, dz = z - p.z, R = p.r + PAD_FADE, d2 = dx * dx + dz * dz;
    if (d2 >= R * R) continue;
    const d = Math.sqrt(d2), t = d <= p.r ? 0 : (d - p.r) / PAD_FADE, f = 1 - t * t * (3 - 2 * t);
    return h + (p.level - h) * f * Math.min(1, k * 2.5);
  }
  return h;
}
// Terrain relief attenuation (0 = flat) near layout pads, in LOCAL coords. Called by bumpAt,
// so the rendered terrain, heightAt and heightFromPath all agree (car drives the same ground).
function padAtten(x, z) {
  const P = LAYOUT.pads; if (!P.length) return 1;
  let a = 1;
  for (let i = 0; i < P.length; i++) {
    const p = P[i], dx = x - p.x, dz = z - p.z, R = p.r + PAD_FADE, d2 = dx * dx + dz * dz;
    if (d2 >= R * R) continue;
    const d = Math.sqrt(d2), t = d <= p.r ? 0 : (d - p.r) / PAD_FADE, f = t * t * (3 - 2 * t);
    if (f < a) a = f;
  }
  return a;
}

function lhash(a, b) { const x = Math.sin(a * 127.1 + b * 311.7 + ROUTE_SEED * 0.0131) * 43758.5453; return x - Math.floor(x); }
function regionIdx(s) { return Math.floor(s / REGION_LEN); }
// Pure + never the same region twice in a row: even stretches hash freely; odd stretches pick
// from the set minus both (pure) even neighbours. Every set has >= 4 regions, so >= 2 remain.
function regionAtIdx(k) {
  const set = locRegionSet(REGION_SETS[selectedSeason] || REGION_SETS.summer), n = set.length;
  const even = (j) => Math.floor(lhash(j, 3) * n) % n;
  if ((k & 1) === 0) return set[even(k)];
  const a = even(k - 1), b = even(k + 1), opts = [];
  for (let i = 0; i < n; i++) if (i !== a && i !== b) opts.push(i);
  return set[opts[Math.floor(lhash(k, 5) * opts.length) % opts.length]];
}
function regionAt(s) { return regionAtIdx(regionIdx(s)); }
// Presence chance of a set-piece kind at arc-length s: the region's weight, bent by the location.
function pieceWeight(kind, s) { return locPieceWeight(kind, PIECES[kind].w[regionAt(s)] || 0); }
function regionLabel(r) { const o = REGION_LABEL_SEASON[selectedSeason]; return locRegionLabel(r) || (o && o[r]) || REGION_LABEL[r]; }
function placeName(k) { return NAME_PRE[Math.floor(lhash(k, 7) * NAME_PRE.length) % NAME_PRE.length] + NAME_SUF[Math.floor(lhash(k, 8) * NAME_SUF.length) % NAME_SUF.length]; }
function currentRegionLabel() { if (!LAYOUT.group) return ''; const k = regionIdx(State.s); return placeName(k) + ' · ' + regionLabel(regionAtIdx(k)); }

function sceneryHidden(o) {
  if (ON_ROAD_KINDS.includes(o.kind)) return isCalmMode();      // zen + screensavers: clean road
  if (o.kind === 'fence' && fenceBesideWall(o)) return true;
  if (inRiverZone(o.s, o.side * o.off)) return true;             // nothing stands in the river or on the fall
  if (seaHidesScenery(o)) return true;                          // coast: open sea view, nothing in the water    // the drystone wall already fences this stretch
  const keep = REGION_KEEP[regionAt(o.s)], w = keep && keep[o.kind];
  if (w === undefined) return false;
  return lhash(o.s * 0.37, o.kind.length * 13 + 1) >= w;
}

function fenceBesideWall(o) {
  const i = Math.floor(o.s / WALL_SEG);
  return wallAt(i - 1, o.side) || wallAt(i, o.side) || wallAt(i + 1, o.side);
}

function buildLayout(S) {
  if (LAYOUT.group) { scene.remove(LAYOUT.group); disposeTree(LAYOUT.group); }
  LAYOUT.group = new THREE.Group(); scene.add(LAYOUT.group);
  LAYOUT.pools = {}; LAYOUT.signs = [];
  const qMul = Settings.quality === 'low' ? 0.6 : 1;
  PIECE_KEYS.forEach(kind => {
    const n = Math.max(1, Math.round(PIECES[kind].n * qMul));
    LAYOUT.pools[kind] = [];
    for (let i = 0; i < n; i++) LAYOUT.pools[kind].push(makeLayoutItem(buildPiece(kind, S), kind));
  });
  for (let i = 0; i < 3; i++) LAYOUT.signs.push(makeLayoutItem(makeWelcomeSign(), 'welcome'));
  layoutSeat(0);
  primeLayout();
}
// Spawn the first stretch now and rebuild the terrain over the new pads (no pop on frame 1).
function primeLayout() { updateLayout(0); updateTerrain(true); }
function makeLayoutItem(mesh, kind) {
  mesh.visible = false; LAYOUT.group.add(mesh);
  return { mesh, kind, s: 0, x: 0, z: 0, active: false, cols: [], t: 0 };
}

// Reset every pool and cursor to start spawning from arc-length s (new run / live re-sync).
function layoutSeat(s) {
  PIECE_KEYS.forEach(kind => {
    LAYOUT.pools[kind].forEach(deactivate);
    LAYOUT.cursor[kind] = Math.floor((s - LAYOUT_BEHIND) / PIECES[kind].gap);
  });
  LAYOUT.signs.forEach(deactivate);
  LAYOUT.signCursor = regionIdx(s - LAYOUT_BEHIND) + 1;
  LAYOUT.regionK = null;
  LAYOUT.pads.length = 0;
}
function deactivate(it) { it.active = false; it.mesh.visible = false; it.cols.length = 0; }

function updateLayout(dt) {
  if (!LAYOUT.group) return;
  const front = State.s + LAYOUT_AHEAD, back = State.s - LAYOUT_BEHIND;
  for (const kind of PIECE_KEYS) {
    const P = PIECES[kind], pool = LAYOUT.pools[kind];
    for (const it of pool) if (it.active && it.s < back) deactivate(it);
    while (LAYOUT.cursor[kind] * P.gap < front) spawnCell(kind, LAYOUT.cursor[kind]++);
    for (const it of pool) if (it.active) animatePiece(it, dt);
  }
  for (const it of LAYOUT.signs) if (it.active && it.s < back) deactivate(it);
  for (let i = LAYOUT.pads.length - 1; i >= 0; i--) if (LAYOUT.pads[i].s < State.s - PAD_BEHIND) LAYOUT.pads.splice(i, 1);
  while (LAYOUT.signCursor * REGION_LEN + 30 < front) spawnSign(LAYOUT.signCursor++);
  const k = regionIdx(State.s);
  if (k !== LAYOUT.regionK) {
    const first = LAYOUT.regionK === null; LAYOUT.regionK = k;
    if (!first) onRegionEnter(placeName(k), regionLabel(regionAtIdx(k)), regionAtIdx(k));
  }
}

function spawnCell(kind, c) {
  const P = PIECES[kind], ki = PIECE_KEYS.indexOf(kind) + 20;
  const s = c * P.gap + lhash(c, ki) * P.gap * 0.7;
  const w = pieceWeight(kind, s);
  if (w <= 0 || lhash(c, ki + 50) >= w) return;
  const side = kind === 'lamp' ? 0 : (lhash(c, ki + 100) < 0.5 ? 1 : -1);
  const off = P.off[0] + (P.off[1] - P.off[0]) * lhash(c, ki + 150);
  if (seaSide(side * off, P.foot)) return;                // coast: this spot is beach or water
  if (side && (inRiverZone(s, side * off) || inRiverZone(s - P.foot, side * off) || inRiverZone(s + P.foot, side * off))) return;   // river channel
  const it = LAYOUT.pools[kind].find(o => !o.active);
  if (!it) return;                                        // pool saturated: skip (sparser, never crashes)
  placePiece(it, s, side, off, lhash(c, ki + 200));
  if (P.foot && !clearOfRoad(it, P.foot)) { deactivate(it); return; }
  if (P.pad) {                                            // flatten the ground, then re-seat on it
    const sp = samplePath(s, _sp);
    LAYOUT.pads.push({ x: it.x, z: it.z, r: P.pad, s, level: P.level ? sp.y : undefined });
    it.mesh.position.y = heightFromPath(sp.y, side * off, it.x, it.z, s) - (it.mesh.userData.sink || 0);
  }
  restylePiece(it, c);
}

function placePiece(it, s, side, off, r) {
  const sp = samplePath(s, _sp), head = Math.atan2(sp.hx, sp.hz);
  const wx = sp.x + sp.nx * side * off, wz = sp.z + sp.nz * side * off;
  const ground = side ? heightFromPath(sp.y, side * off, wx, wz, s) : sp.y - 0.15;
  const ud = it.mesh.userData;
  it.mesh.position.set(wx, ground - (ud.sink || 0), wz);
  if (ud.facing === 'free') it.mesh.rotation.set(0, r * Math.PI * 2, 0);
  else if (ud.facing === 'angled') it.mesh.rotation.set(0, Math.atan2(-side * sp.nx - 0.7 * sp.hx, -side * sp.nz - 0.7 * sp.hz), 0);
  else if (side) it.mesh.rotation.set(0, Math.atan2(-side * sp.nx, -side * sp.nz), 0);   // front faces the road
  else it.mesh.rotation.set(0, head, 0);
  it.s = s; it.x = wx; it.z = wz; it.side = side; it.active = true; it.mesh.visible = true; it.t = r * 10;
  it.cols.length = 0;
  (ud.colliders || []).forEach(([lx, lz, cr]) => {            // local → world collision circles
    const ry = it.mesh.rotation.y, c = Math.cos(ry), sn = Math.sin(ry);
    it.cols.push({ x: wx + lx * c + lz * sn, z: wz - lx * sn + lz * c, r: cr });
  });
}
function clearOfRoad(it, foot) {
  return nearestPathInfo(it.x, it.z).d > foot + ROAD_WIDTH / 2 + 2;
}

function spawnSign(k) {
  const it = LAYOUT.signs.find(o => !o.active); if (!it) return;
  const r = regionAtIdx(k);
  const lines = r === 'town' ? ['WELCOME TO', placeName(k).toUpperCase()] : [placeName(k).toUpperCase(), regionLabel(r).toUpperCase()];
  placePiece(it, k * REGION_LEN + 30, 1, ROAD_WIDTH / 2 + 4, 0);
  drawSignText(it.mesh.userData.canvas, it.mesh.userData.tex, lines);
}

// Soft push-out against active set-pieces (same feel as immovable scenery).
function resolveLayoutCollisions() {
  if (!LAYOUT.group) return;
  for (const kind of PIECE_KEYS) {
    for (const it of LAYOUT.pools[kind]) {
      if (!it.active) continue;
      for (const c of it.cols) {
        const dx = State.carX - c.x, dz = State.carZ - c.z, minD = c.r + CAR_R, d2 = dx * dx + dz * dz;
        if (d2 >= minD * minD || d2 < 1e-4) continue;
        const d = Math.sqrt(d2), push = minD - d;
        State.carX += (dx / d) * push; State.carZ += (dz / d) * push; State.speed *= 0.86;
      }
    }
  }
}

function rebaseLayout(dx, dz) {
  if (!LAYOUT.group) return;
  const all = PIECE_KEYS.reduce((a, k) => a.concat(LAYOUT.pools[k]), LAYOUT.signs.slice());
  for (const it of all) {
    if (it.x !== undefined) { it.x -= dx; it.z -= dz; }
    it.mesh.position.x -= dx; it.mesh.position.z -= dz;
    for (const c of it.cols) { c.x -= dx; c.z -= dz; }
  }
  for (const p of LAYOUT.pads) { p.x -= dx; p.z -= dz; }
}

function layoutActiveCount() { return PIECE_KEYS.reduce((n, k) => n + LAYOUT.pools[k].filter(o => o.active).length, 0); }
function layoutSignature() {        // harness: spawned kinds+positions along the road (determinism check)
  return PIECE_KEYS.map(k => LAYOUT.pools[k].filter(o => o.active).map(o => k + '@' + o.s.toFixed(1)).sort().join(',')).join('|');
}
