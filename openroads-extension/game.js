/* ============================================================================
   Open Roads — endless driving game (Three.js r128)
   Single-file engine: procedural road, seasons, vehicles, physics, audio.
   ========================================================================== */
'use strict';

// ---------------------------------------------------------------------------
// Config: vehicles & seasons
// ---------------------------------------------------------------------------
const VEHICLES = {
  car: {
    name: 'Muscle Car', icon: '🏎️', desc: 'American V8 muscle',
    maxSpeed: 220, accel: 13, grip: 1.05, mass: 1.0, len: 2.0, turn: 1.7,
    wheel: { r: 0.5, offX: 1.02, offZ: 1.55 }, engine: 'mid',
    brake: 62, suspK: 100, suspD: 15,  // balanced stop power + suspension feel
    smashMs: 50 / 3.6, dmgMult: 1.0, smashCoins: 10   // smash-through speed, crash-damage multiplier, coins per smash
  },
  bike: {
    name: 'Chopper', icon: '🏍️', desc: 'Raked-out American chopper',
    maxSpeed: 230, accel: 15, grip: 0.9, mass: 0.6, len: 1.7, turn: 2.0,
    wheel: { r: 0.62, offX: 0.0, offZ: 1.45 }, engine: 'high',
    brake: 78, suspK: 62, suspD: 10,   // strong brakes, soft floppy ride
    smashMs: 50 / 3.6, dmgMult: 1.4, smashCoins: 6    // fragile: hurts more, smashing pays less
  },
  truck: {
    name: 'Pickup', icon: '🛻', desc: 'Heavy, tough, shrugs off hits',   // key stays 'truck' (saved unlocks)
    maxSpeed: 160, accel: 8.5, grip: 1.3, mass: 2.4, len: 2.5, turn: 1.25,   // len 2.5 → the pickup model is 5.5 m long
    wheel: { r: 0.68, offX: 1.3, offZ: 2.5 }, engine: 'low',
    brake: 55, suspK: 140, suspD: 20,  // heavy, stiff, longer to haul down
    smashMs: 35 / 3.6, dmgMult: 0.5, smashCoins: 15   // plows through at lower speed, shrugs off hits
  },
  coupe: {
    name: 'Sports Coupe', icon: '🚗', desc: 'Low, quick and planted',
    maxSpeed: 250, accel: 16, grip: 1.2, mass: 0.9, len: 2.0, turn: 1.8,
    wheel: { r: 0.46, offX: 0.98, offZ: 1.5 }, engine: 'mid',
    brake: 70, suspK: 115, suspD: 16,  // firm ride, strong brakes
    smashMs: 50 / 3.6, dmgMult: 1.15, smashCoins: 10  // quickest of the set, a little fragile
  }
};

// Cel-shaded palette — MeshToonMaterial + a hard 4-step gradient ramp gives the
// banded, comic-illustration look (vs the old flat 3D-toy Phong shading).
let _toonRamp = null;
function toonRamp() {
  if (_toonRamp) return _toonRamp;
  const steps = [90, 150, 205, 255];           // 4 brightness bands
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => { data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255; });
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false; tex.needsUpdate = true;
  _toonRamp = tex;
  return tex;
}
// Art style: 'cel' (MeshToonMaterial + banded ramp + ink outlines) or 'flat' (faceted
// MeshLambertMaterial, flatShading, no outlines) — the bright low-poly polygon look.
// Chosen in Settings and persisted; every surface flows through surf() so one toggle
// reskins the whole world.
function isFlat() { return typeof Settings !== 'undefined' && Settings.artStyle === 'flat'; }
function isReal() { return typeof Settings !== 'undefined' && Settings.artStyle === 'real'; }
// opts: map, transparent, opacity, vertexColors, and for the Realistic (PBR) style rough /
// metal (0..1) and stone (adds the coursed-stone normal map, js/craft.js).
function surf(color, opts) {
  opts = opts || {};
  const o = { color: color, transparent: !!opts.transparent, opacity: opts.opacity == null ? 1 : opts.opacity };
  if (opts.map) o.map = opts.map;
  if (opts.vertexColors) o.vertexColors = true;
  if (isReal()) {
    o.roughness = opts.rough == null ? 0.82 : opts.rough; o.metalness = opts.metal || 0;
    if (opts.stone) { o.normalMap = stoneMaps().normalMap; o.normalScale = new THREE.Vector2(0.9, 0.9); }
    return new THREE.MeshStandardMaterial(o);
  }
  if (isFlat()) {
    // r128: only Phong/Standard honour flatShading (Lambert shades per-vertex and warns).
    // Phong with no specular reads as a matte, truly faceted low-poly surface.
    o.flatShading = true; o.shininess = 0; o.specular = 0x000000;
    return new THREE.MeshPhongMaterial(o);
  }
  o.gradientMap = toonRamp();
  return new THREE.MeshToonMaterial(o);
}
const MAT = {
  paint:  (c) => surf(c, { rough: 0.34, metal: 0.45 }),
  matte:  (c) => surf(c, { rough: 0.8 }),
  chrome: () => surf(0xd2d7dd, { rough: 0.16, metal: 1 }),
  glass:  () => surf(0x2c3e4c, { transparent: true, opacity: 0.82, rough: 0.06, metal: 0.3 }),
  tire:   () => surf(0x1b1e23, { rough: 0.96 }),
  dark:   () => surf(0x2a2d33, { rough: 0.6, metal: 0.2 }),
  light:  (c) => new THREE.MeshBasicMaterial({ color: c }),
  // ground/terrain & scenery
  land:   (c) => surf(c, { rough: 0.95 })
};

// Cheap "ink outline" for the hero vehicle: a slightly inflated back-face shell.
const OUTLINE_INK = 0x1b1d23;
function addVehicleOutline() {
  if (isFlat() || isReal()) return;   // ink outlines belong to the cel look only
  if (!vehicleGroup || typeof vehicleGroup.clone !== 'function') return;
  const shell = vehicleGroup.clone(true);
  const ink = new THREE.MeshBasicMaterial({ color: OUTLINE_INK, side: THREE.BackSide });
  // Inflate EACH panel about its own centre (not the whole group) — scaling the
  // group origin slid panels outward and produced the doubled/offset artifact.
  shell.traverse(o => {
    if (o.geometry && o.material) {
      o.material = ink;
      o.castShadow = false;
      o.scale.multiplyScalar(1.06);
    }
  });
  shell.scale.set(1, 1, 1);
  shell.position.set(0, 0, 0);
  vehicleGroup.add(shell);
}

// Optional real GLTF vehicle model (CC0). If assets/models/<vehicle>.glb exists it
// replaces the procedural body (toon-converted, autoscaled, grounded); otherwise the
// procedural model stays. Async + guarded, so the game never blocks or breaks.
// Cohesive CC0 low-poly set (Kenney cars/truck + CC0 bike) — one consistent style.
// Optional model per vehicle, replacing the procedural build once loaded. Plain (uncompressed)
// GLB only: no Draco decoder is bundled, so a Draco-compressed file fails to load.
// The Chopper has no model: it is built in code. All three files are CC0:
// one author, one low-poly style (Quaternius, via Poly Pizza):
//   car.glb    "Sports Car"   poly.pizza/m/1mkmFkAz5v  (plain white body: takes every livery)
//   truck.glb  "Pickup Truck" poly.pizza/m/qn4grQgHm8
//   coupe.glb  "Sports Car"   poly.pizza/m/Gzj704DXdr
const GLB_MODELS = {
  car: 'assets/models/car.glb',
  truck: 'assets/models/truck.glb',
  coupe: 'assets/models/coupe.glb'
};
function loadVehicleModel() {
  if (typeof THREE.GLTFLoader !== 'function') return;
  const v = selectedVehicle, url = GLB_MODELS[v];
  if (!url) return;
  const loader = new THREE.GLTFLoader();
  loader.load(url, (gltf) => {
    if (selectedVehicle !== v || !vehicleGroup) return;   // selection changed during load
    const model = gltf.scene;
    // drop baked shadow/ground planes (they bloat the bbox → bad autoscale + black blob)
    const kill = [], wheels = [];
    model.traverse(o => {
      if (!o.isMesh) return;
      const nm = (o.name || '').toLowerCase();
      o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox, sz = new THREE.Vector3(); bb.getSize(sz);
      const flat = sz.y < 0.04 * Math.max(sz.x, sz.z);    // a near-flat plane
      if (/shadow|plane|ground|floor/.test(nm) || flat) { kill.push(o); return; }
      if (/wheel|tyre|tire/.test(nm)) {                   // spinnable wheel node
        // Spin must be about the axle, but a wheel mesh is often modelled away from its node's
        // origin (both rear wheels as one mesh pivoting at the car's centre): move the pivot to
        // the mesh's own centre, or rolling it swings the wheels round the car.
        const c = new THREE.Vector3(); bb.getCenter(c);
        o.geometry.translate(-c.x, -c.y, -c.z);
        o.position.add(c.multiply(o.scale).applyQuaternion(o.quaternion));
        wheels.push(o);
      }
      o.castShadow = true; o.receiveShadow = true;
      const m = o.material;
      o.material = surf((m && m.color) ? m.color.getHex() : 0xcccccc, { map: (m && m.map) || null, rough: 0.42, metal: 0.3 });
      o.material.name = (m && m.name) || '';             // lamp materials are found by name (js/carlights.js)
    });
    kill.forEach(o => o.parent && o.parent.remove(o));
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3(); box.getSize(size);
    const center = new THREE.Vector3(); box.getCenter(center);
    const scale = (VEHICLES[v].len * 2.2) / (Math.max(size.x, size.z) || 1);
    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    if (size.x > size.z) model.rotation.y = Math.PI / 2;   // run length along forward (Z)
    while (vehicleGroup.children.length) vehicleGroup.remove(vehicleGroup.children[0]);
    vehicleWheels = [];
    // spin wheels about their local axle: pre-store each wheel's resting rotation so
    // we add roll on top without disturbing its mount orientation.
    glbWheels = wheels.map(w => ({ node: w, baseX: w.rotation.x }));
    vehicleGroup.add(model);
    applyLivery();             // recolour the loaded model's body to the chosen paint
    buildCarLights(model);     // light the model's own lamps, or refit lens boxes (js/carlights.js)
  }, undefined, (err) => {   // keep the procedural fallback, but say why the model is missing
    console.warn('Vehicle model failed to load, using the built-in one:', url, (err && err.message) || err);
  });
}

// Recolour the vehicle's body to the selected livery. Picks the largest non-wheel,
// non-outline mesh (the body panel) so it works for both procedural and GLB vehicles.
function applyLivery() {
  const liv = LIVERIES.find(l => l.id === Progress.livery);
  if (!liv || liv.color == null || !vehicleGroup || typeof vehicleGroup.traverse !== 'function') return;
  let best = null, bestVol = -1;
  vehicleGroup.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const nm = (o.name || '').toLowerCase();
    if (/wheel|tyre|tire/.test(nm)) return;
    if (o.material && o.material.side === THREE.BackSide) return;     // skip the ink outline shell
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const bb = o.geometry.boundingBox; if (!bb) return;
    const s = new THREE.Vector3(); bb.getSize(s);
    const sc = o.scale ? Math.abs(o.scale.x * o.scale.y * o.scale.z) : 1;
    const vol = s.x * s.y * s.z * sc;
    if (vol > bestVol) { bestVol = vol; best = o; }
  });
  if (!best || !best.material || !best.material.color) return;
  if (best.material.map) best.material.map = greyPaintMap(best.material.map);   // textured body: tint a grey copy
  best.material.color.setHex(liv.color);
}
// A paint colour multiplies the body texture, so a yellow texture would turn every livery muddy.
// Returns a copy with each texel reduced to its brightness (yellow → white, black stripes stay
// black) and disposes the original. Falls back to the original if the image can't be read.
function greyPaintMap(tex) {
  const img = tex.image;
  if (!img || !img.width || typeof document === 'undefined') return tex;
  try {
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, cv.width, cv.height), d = px.data;
    for (let i = 0; i < d.length; i += 4) { const v = Math.max(d[i], d[i + 1], d[i + 2]); d[i] = d[i + 1] = d[i + 2] = v; }
    ctx.putImageData(px, 0, 0);
    const out = new THREE.CanvasTexture(cv);
    out.flipY = tex.flipY; out.wrapS = tex.wrapS; out.wrapT = tex.wrapT; out.encoding = tex.encoding;
    tex.dispose();
    return out;
  } catch (e) {
    console.warn('Livery: could not recolour the body texture, tinting it as is:', e && e.message);
    return tex;
  }
}

// A box with rounded long edges + slightly bevelled ends — the core of every body panel.
function chamferBox(w, h, l, radius, bevel) {
  const r = Math.max(0.001, Math.min(radius, w / 2 - 0.001, h / 2 - 0.001));
  const x = -w / 2, y = -h / 2;
  const s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  const bv = bevel || 0;
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: l - bv * 2, bevelEnabled: bv > 0, bevelThickness: bv, bevelSize: bv, bevelSegments: 2, steps: 1
  });
  geo.translate(0, 0, -(l - bv * 2) / 2);
  geo.computeVertexNormals();
  return geo;
}
function panel(w, h, l, color, radius, bevel) {
  return new THREE.Mesh(chamferBox(w, h, l, radius == null ? 0.18 : radius, bevel == null ? 0.04 : bevel), MAT.paint(color));
}

const SEASONS = {
  summer: {
    name: 'Sunny Summer', tag: '#ffe08a',
    skyTop: 0x9cdcf7,
    sky: 0xbfe3f2, fog: 0xcfe9f4, fogDensity: 0.0042,
    ground: 0x9ccb7a, groundEdge: 0x8bbd6a, road: 0x44474f, roadLine: 0xf2efe2,
    sun: 0xfff4d6, sunInt: 1.15, amb: 0x9fb6c8, ambInt: 0.75,
    accent: 0xe7d27a, particles: null, treeStyle: 'leafy', treeColor: 0x7cae5a,
    sound: 'cicada',
    roadGrip: 1.0, hazardRate: 1.0   // tyre grip multiplier; road-hazard spawn multiplier
  },
  spring: {
    name: 'Soft Spring', tag: '#bfe6c2',
    skyTop: 0xb9eac6,
    sky: 0xd6ecdc, fog: 0xe3f1e6, fogDensity: 0.0050,
    ground: 0xa9d49a, groundEdge: 0x9ac88a, road: 0x474b53, roadLine: 0xf4f2e8,
    sun: 0xfff2e8, sunInt: 1.0, amb: 0xc3d6cf, ambInt: 0.85,
    accent: 0xf2bcd0, particles: 'petals', treeStyle: 'blossom', treeColor: 0x88c08a,
    sound: 'birds',
    roadGrip: 1.0, hazardRate: 1.0
  },
  winter: {
    name: 'Harsh Winter', tag: '#dbe8f2',
    skyTop: 0xc4d8eb,
    sky: 0xdfe7ee, fog: 0xeaf0f5, fogDensity: 0.0078,
    ground: 0xeef3f7, groundEdge: 0xe2eaf1, road: 0x5b636e, roadLine: 0xfbfdff,
    sun: 0xeef3fb, sunInt: 0.78, amb: 0xc7d4e0, ambInt: 1.0,
    accent: 0xdce8f4, particles: 'snow', treeStyle: 'snowy', treeColor: 0x8fa6a0,
    sound: 'wind',
    roadGrip: 0.8, hazardRate: 1.0   // icy: the back steps out easily
  },
  monsoon: {
    name: 'Rainy Monsoon', tag: '#9fb4c4',
    skyTop: 0x769ebe,
    sky: 0x9aabb8, fog: 0xa9bac6, fogDensity: 0.0090,
    ground: 0x6f9472, groundEdge: 0x638967, road: 0x383d45, roadLine: 0xdfe3e0,
    sun: 0xc8d4dc, sunInt: 0.6, amb: 0x8395a3, ambInt: 0.95,
    accent: 0x8fb0c4, particles: 'rain', treeStyle: 'leafy', treeColor: 0x5c8a5e,
    sound: 'rain',
    roadGrip: 0.9, hazardRate: 1.6   // wet asphalt + far more puddles/mud/oil
  },
  desert: {
    name: 'Desert', tag: '#e8c79a',
    skyTop: 0x8fbfe0,
    sky: 0xf0dcc0, fog: 0xf2e2cc, fogDensity: 0.0040,
    ground: 0xe3c89a, groundEdge: 0xd8ba87, road: 0x6b6253, roadLine: 0xf3ead7,
    sun: 0xfff0d2, sunInt: 1.25, amb: 0xd8c3a4, ambInt: 0.8,
    accent: 0xe0b173, particles: 'dust', treeStyle: 'cactus', treeColor: 0x8aa86a,
    sound: 'wind',
    roadGrip: 0.95, hazardRate: 1.0  // sand on the road
  }
};

// ---------------------------------------------------------------------------
// Missions — 10 tasks to clear the run
// ---------------------------------------------------------------------------
// Ordered as an easy → hard ramp: warm-up speed, a gentle smash, then sustained
// control, precision, navigation, and finally the high-skill speed/air/braking feats.
// Full mission pool, tagged by category. Each run draws MISSIONS_PER_RUN with a category
// spread, so the objective list changes every drive instead of being the same fixed 10.
const MISSION_POOL = [
  // speed
  // kmh = target for a MISSION_SPEED_REF-class vehicle; scaled per vehicle ({kmh} in label/short)
  { id: 'speed80',  cat: 'speed',   label: 'Reach {kmh} km/h',                 short: '{kmh}', kmh: 80, reward: 15 },
  { id: 'speed120', cat: 'speed',   label: 'Hit {kmh} km/h',                   short: '{kmh}', kmh: 120, reward: 25 },
  { id: 'speed150', cat: 'speed',   label: 'Hit {kmh} km/h',                   short: '{kmh}', kmh: 150, reward: 45 },
  { id: 'hold70',   cat: 'speed',   label: 'Hold {kmh}+ km/h for 8s',          short: '8s', kmh: 70, hasProgress: true, reward: 15 },
  { id: 'hold100',  cat: 'speed',   label: 'Hold {kmh}+ km/h for 6s',          short: '6s', kmh: 100, hasProgress: true, reward: 25 },
  // destruction
  { id: 'tree',     cat: 'destroy', label: 'Go off-road & smash a big tree',   short: '🌳', reward: 15 },
  { id: 'hut',      cat: 'destroy', label: 'Go off-road & flatten a hut',      short: '🛖', reward: 25 },
  { id: 'cones',    cat: 'destroy', label: 'Bowl down a full set of cones',    short: '🚧', hasProgress: true, reward: 15 },
  { id: 'smash5',   cat: 'destroy', label: 'Smash 5 roadside objects',         short: '💥', hasProgress: true, reward: 15 },
  { id: 'smash8',   cat: 'destroy', label: 'Smash 8 roadside objects',         short: '💥', hasProgress: true, reward: 25 },
  // skill
  { id: 'reverse',  cat: 'skill',   label: 'Reverse 40 metres',                short: '40m', hasProgress: true, reward: 25 },
  { id: 'stop',     cat: 'skill',   label: 'Emergency stop from 80+ (Space)',  short: '🛑', reward: 25 },
  { id: 'jump',     cat: 'skill',   label: 'Big air: clear a hill ramp',       short: '⛰️', reward: 45 },
  { id: 'drift150', cat: 'skill',   label: 'Drift for 150 m total',            short: '🌀', hasProgress: true, reward: 45 },
  { id: 'bigair2',  cat: 'skill',   label: 'Catch big air twice',              short: '✈️', hasProgress: true, reward: 45 },
  // exploration
  { id: 'pond',     cat: 'explore', label: 'Cross an off-road pond',           short: '💧', hasProgress: true, reward: 15 },
  { id: 'offroad400', cat: 'explore', label: 'Drive 400 m off-road',           short: '🏕️', hasProgress: true, reward: 25 },
  { id: 'dist3k',   cat: 'explore', label: 'Cover 3 km in one run',            short: '🛣️', hasProgress: true, reward: 45 },
  { id: 'nearmiss3', cat: 'explore', label: '3 near-misses (animal/person)',   short: '🦌', hasProgress: true, reward: 45 },
  { id: 'coins250', cat: 'explore', label: 'Earn 250 coins this run',          short: '🪙', hasProgress: true, reward: 25 }
];
const MISSIONS_PER_RUN = 10;
// mission reward tiers (per-mission `reward` above): easy 15 / medium 25 / hard 45
const MISSION_SPEED_REF = 220;  // km/h top speed the pool's kmh targets assume; slower vehicles scale down
// end-of-run bonuses: all done → full; failed/ended with >= bronzeAt done → bronze (partial)
const RUN_BONUS = { full: 150, bronze: 60, bronzeAt: 7 };
// Resolve a pooled mission for the current vehicle: speed targets scale with maxSpeed (rounded
// to 5 km/h) so a slower vehicle like the truck can still clear them.
function missionSpeedScale(v) { return Math.min(1, VEHICLES[v].maxSpeed / MISSION_SPEED_REF); }
function scaledMission(m, scale) {
  if (!m.kmh) return m;
  const kmh = Math.round(m.kmh * scale / 5) * 5;
  return Object.assign({}, m, { kmh, label: m.label.replace('{kmh}', kmh), short: m.short.replace('{kmh}', kmh) });
}
function missionKmh(id) { const m = MISSIONS.find(x => x.id === id); return m ? m.kmh : Infinity; }
let MISSIONS = MISSION_POOL.slice(0, MISSIONS_PER_RUN).map(m => scaledMission(m, 1));   // active set for the current run

// Deterministic per-run mission PRNG (seeded from ROUTE_SEED) — reproducible and, crucially,
// independent of Math.random so the draw never perturbs procedural scenery placement.
function drawMissions(seed) {
  let s = (seed ^ 0x5f356495) >>> 0;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const shuffled = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const cats = ['speed', 'destroy', 'skill', 'explore'];
  const picked = [];
  cats.forEach(c => { const inCat = shuffled(MISSION_POOL.filter(m => m.cat === c)); picked.push(inCat[0], inCat[1]); });  // 2 per category = 8
  const rest = shuffled(MISSION_POOL.filter(m => !picked.includes(m)));         // fill remaining slots
  while (picked.length < MISSIONS_PER_RUN && rest.length) picked.push(rest.shift());
  // order the active list by the pool's canonical order for a stable-looking checklist
  return MISSION_POOL.filter(m => picked.includes(m));
}

const Missions = {
  done: {},        // id -> true
  count: 0,
  reset() {
    MISSIONS = drawMissions(typeof ROUTE_SEED === 'number' ? ROUTE_SEED : 1).map(m => scaledMission(m, missionSpeedScale(selectedVehicle)));
    this.done = {}; this.count = 0;
    MISSIONS.forEach(m => { this.done[m.id] = false; });
    renderMissionList();
  },
  complete(id) {
    if (State.mode !== 'challenge') return;   // Zen Drive has no objectives
    if (!(id in this.done)) return;           // not one of this run's active objectives
    if (this.done[id]) return;
    this.done[id] = true; this.count++;
    const m = MISSIONS.find(x => x.id === id);
    addCoins(m.reward);                       // objective reward (tiered per mission)
    showToast('✓ ' + m.label, this.count + ' / ' + MISSIONS.length + ' done');
    playDing();
    renderMissionList();
    if (this.count === MISSIONS.length) winRun();
  }
};

// ---------------------------------------------------------------------------
// Global state
// ---------------------------------------------------------------------------
let selectedVehicle = 'car';
let selectedSeason = 'summer';

// ---------------------------------------------------------------------------
// Persistence — localStorage can throw (private mode, quota, disabled storage)
// or hold corrupt values. Every read/write goes through these guards so a
// storage failure degrades to in-memory defaults instead of breaking boot.
// ---------------------------------------------------------------------------
const SAVE_VERSION = 1;
function lsGet(key, fallback) {
  try { const v = localStorage.getItem(key); return v == null ? fallback : v; }
  catch (e) { return fallback; }
}
function lsSet(key, value) {
  try { localStorage.setItem(key, String(value)); return true; }
  catch (e) { return false; }   // quota / private mode — keep running in memory
}
function lsDel(key) {
  try { localStorage.removeItem(key); return true; }
  catch (e) { return false; }
}
// one-time schema bookkeeping for future migrations
(function initSaveSchema() {
  const v = parseInt(lsGet('openroads_ver', '0'), 10) || 0;
  if (v < SAVE_VERSION) lsSet('openroads_ver', SAVE_VERSION);
})();

const State = {
  running: false, paused: false, muted: false,
  speed: 0,          // signed, m/s along road
  steer: 0,          // -1..1 visual lean
  lateral: 0,        // x offset on road
  distance: 0,       // metres travelled (forward only, for HUD)
  best: parseFloat(lsGet('openroads_best', '0')) || 0,
  s: 0,              // car's projected arc-length on the path (for road extension/recycling)
  carX: 0, carZ: 0,  // free-roam world position
  vx: 0, vz: 0,      // velocity vector (world) — diverges from heading when drifting
  slip: 0,           // current slip (sideways velocity vs heading), 0..~1
  heading: 0,        // world heading (radians); dir = (sin h, cos h)
  camMode: 0,        // 0 chase, 1 close, 2 hood
  mode: 'challenge', // 'challenge' (missions) | 'zen' (free scenic drive)
  daily: false,      // Daily Route: a time trial on today's date-seeded track
  dailyYmd: 0,       // YYYYMMDD the current daily run belongs to (fixed at start)
  autodrive: false,  // hands-off cruising (Zen)
  // suspension / weight transfer (visual chassis dynamics)
  prevSpeed: 0, pitchS: 0, rollS: 0, suspComp: 0, suspVel: 0,
  launchT: 0,        // seconds of throttle held from near-rest (launch-control window)
  driftDist: 0,      // metres of sustained drift this run (rewards coins)
  _driftReward: 0,   // last drift milestone already paid out (metres)
  minimap: true,     // minimap visible (toggle N)
  touchSteer: null,  // analog steer from the mobile joystick (-1..1), null when not touching
  touchThrottle: null, // analog throttle from the mobile pad (-1 reverse .. 1 accel)
  // time-trial state
  ttFinished: false, ttSampleT: 0,
  // tutorial state
  tutStep: -1, tutT: 0,
  // mission run state
  jumpY: 0, vy: 0, airborne: false,
  gripMod: 1,        // surface grip multiplier (oil/mud/puddle hazards drop it < 1)
  hold70: 0,         // seconds held >= 70 km/h
  pondTime: 0,       // seconds spent crossing a pond
  reverseDist: 0,    // metres reversed
  wasMoving: false,  // for full-stop detection (reached 80+)
  offRoad: false,    // currently off the asphalt
  runStart: 0,       // clock time at run start
  _lastCoinD: 0,     // distance bookmark for coin accrual
  won: false,
  // challenge stakes + run-summary stats
  condition: 100,    // vehicle condition; hard hits chip it, <50 halves coin earning, 0 ends run
  topSpeedRun: 0,    // fastest speed this run (km/h) for the summary
  nearMisses: 0,     // near-miss count this run
  smashCount: 0,     // objects smashed this run
  // additional mission accumulators
  hold100: 0,        // seconds held >= 100 km/h
  offRoadDist: 0,    // metres driven off-road this run
  jumpCount: 0,      // number of big-air launches this run
  _wasAir: false,    // airborne edge-detect for jumpCount
  countdown: 0       // 3-2-1-GO start countdown (seconds remaining; 0 = running)
};

const keys = { up: false, down: false, left: false, right: false, brake: false, drift: false };

// Persisted user settings (volume + graphics quality)
const ART_STYLES = ['cel', 'flat', 'real'];
const Settings = {
  volume: (() => { const v = parseFloat(lsGet('openroads_vol', '')); return isNaN(v) ? 0.9 : Math.max(0, Math.min(1, v)); })(),
  quality: (() => { const q = lsGet('openroads_quality', 'med'); return ['low', 'med', 'high'].includes(q) ? q : 'med'; })(),
  artStyle: (() => { const a = lsGet('openroads_art', 'cel'); return ART_STYLES.includes(a) ? a : 'cel'; })(),
  musicOn: lsGet('openroads_music', '1') !== '0',
  gore: lsGet('openroads_gore', '0') === '1',  // red blood on hits; off → stylized white poof
  // reduced motion: saved choice wins, else follow the OS preference
  reduceMotion: (() => { const v = lsGet('openroads_rmotion', ''); if (v !== '') return v === '1';
    try { return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } })()
};
function setReduceMotion(on) { Settings.reduceMotion = !!on; lsSet('openroads_rmotion', on ? '1' : '0'); if (on) { camShake = 0; camShakeRoll = 0; } }
function setGore(on) { Settings.gore = !!on; lsSet('openroads_gore', on ? '1' : '0'); }
function setVolume(v) {
  Settings.volume = Math.max(0, Math.min(1, v));
  lsSet('openroads_vol', Settings.volume);
  if (Audio.masterGain && Audio.ctx) Audio.masterGain.gain.setTargetAtTime(State.muted ? 0 : Settings.volume, Audio.ctx.currentTime, 0.05);
}
function applyQuality() {
  if (!renderer) return;
  const q = Settings.quality;
  const dpr = window.devicePixelRatio || 1;
  // High caps at 1.75× (not 2×): FXAA already smooths edges, so the visual delta is nil
  // while fragment cost drops ~24%.
  renderer.setPixelRatio(q === 'low' ? 1 : Math.min(dpr, q === 'high' ? 1.75 : 1.5));
  renderer.shadowMap.enabled = q !== 'low';
  if (sunLight) {
    sunLight.castShadow = q !== 'low';
    // scale shadow resolution AND coverage box with quality: high covers a wider area
    // (fewer distant pop-ins) at higher res; medium stays tight and cheap.
    const sz = q === 'high' ? 2048 : (q === 'low' ? 512 : 1024);
    if (sunLight.shadow.mapSize.x !== sz) {
      sunLight.shadow.mapSize.set(sz, sz);
      if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
    }
    const ext = q === 'high' ? 90 : 60;
    const cam = sunLight.shadow.camera;
    if (cam.left !== -ext) {
      cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext;
      if (cam.updateProjectionMatrix) cam.updateProjectionMatrix();
    }
  }
  setupPost();   // rebuild the post pipeline for this quality (FXAA/bloom gating)
}
function setQuality(q) {
  Settings.quality = q;
  lsSet('openroads_quality', q);
  applyQuality();
}
// Art-style toggle: cel-shaded ↔ flat low-poly. Persisted, applied live (rebuilds the
// world + vehicle so every material picks up the new style — safe on the menu backdrop).
function setArtStyle(a) {
  if (!ART_STYLES.includes(a)) return;
  Settings.artStyle = a;
  lsSet('openroads_art', a);
  applyArtStyle();
}
function applyArtStyle() {
  const flat = Settings.artStyle === 'flat';
  if (document.body) document.body.classList.toggle('flat', flat);
  if (renderer) {
    // Flat colours want literal output — ACES desaturates them; toon banding doesn't.
    renderer.toneMapping = flat ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = flat ? 1.0 : (isReal() ? 0.95 : 1.1);   // PBR ground reads pale at the cel exposure
  }
  if (scene) { buildWorld(); buildVehicle(); }
}

// Cosmetic paint jobs — recolour the vehicle body. 'stock' keeps the model's own colour.
// Paid tiers follow a smooth curve: cost_k = 150 * 1.35^k, rounded to the nearest 50.
const LIVERIES = [
  { id: 'stock',    name: 'Stock',    color: null,     cost: 0 },
  { id: 'crimson',  name: 'Crimson',  color: 0xc0392f, cost: 0 },
  { id: 'midnight', name: 'Midnight', color: 0x1b2433, cost: 150 },
  { id: 'sunburst', name: 'Sunburst', color: 0xe8a13a, cost: 200 },
  { id: 'forest',   name: 'Forest',   color: 0x2f6b40, cost: 250 },
  { id: 'violet',   name: 'Violet',   color: 0x6a4fb0, cost: 350 },
  { id: 'pearl',    name: 'Pearl',    color: 0xe7ebf0, cost: 500 },
  { id: 'teal',     name: 'Teal',     color: 0x1f9c9c, cost: 650 },
  { id: 'copper',   name: 'Copper',   color: 0xb87333, cost: 900 },
  { id: 'royal',    name: 'Royal',    color: 0x1f3a93, cost: 1250 },
  { id: 'rose',     name: 'Rose',     color: 0xe0709a, cost: 1650 },
  { id: 'carbon',   name: 'Carbon',   color: 0x15171c, cost: 2250 },
  { id: 'neon',     name: 'Neon',     color: 0x00e5a0, cost: 3000 },
  { id: 'gold',     name: 'Gold',     color: 0xf4c542, cost: 4050 }   // aspirational: bloom-bright
];

// Parse a saved JSON map; anything but a plain object (corrupt save) becomes {}.
function lsPlainObj(key) {
  try { const o = JSON.parse(lsGet(key, '{}')); return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {}; }
  catch (e) { return {}; }
}

// Progression: earn coins by driving/smashing/missions; spend them to unlock vehicles + paint.
const Progress = {
  coins: parseInt(lsGet('openroads_coins', '0'), 10) || 0,
  unlocked: lsPlainObj('openroads_unlocked'),
  liveries: lsPlainObj('openroads_liveries'),
  livery: lsGet('openroads_livery', 'stock')
};
const UNLOCK_COST = { bike: 400, truck: 1200, coupe: 2500 };   // car is free
function isUnlocked(v) { return v === 'car' || !!Progress.unlocked[v]; }
function liveryUnlocked(id) { const l = LIVERIES.find(x => x.id === id); return !!l && (l.cost === 0 || !!Progress.liveries[id]); }
function tryUnlockLivery(id) {
  if (liveryUnlocked(id)) return true;
  const l = LIVERIES.find(x => x.id === id); if (!l) return false;
  if (Progress.coins >= l.cost) { Progress.coins -= l.cost; Progress.liveries[id] = true; saveProgress(); return true; }
  return false;
}
const ZEN_AUTODRIVE_COIN_RATE = 0.25;   // Zen distance coins while autodrive holds the throttle
function addCoins(n) {
  if (isAmbientMode()) return;   // screensaver modes (Frame / Live) never earn coins
  // damaged vehicles earn at half rate in challenge — a soft penalty, not a hard stop.
  if (State.mode === 'challenge' && State.condition < 50) n *= 0.5;
  Progress.coins += n;
}
function saveProgress() {
  lsSet('openroads_coins', Math.floor(Progress.coins));
  lsSet('openroads_unlocked', JSON.stringify(Progress.unlocked));
  lsSet('openroads_liveries', JSON.stringify(Progress.liveries));
  lsSet('openroads_livery', Progress.livery);
}
function tryUnlock(v) {
  if (isUnlocked(v)) return true;
  const cost = UNLOCK_COST[v] || 0;
  if (Progress.coins >= cost) { Progress.coins -= cost; Progress.unlocked[v] = true; saveProgress(); return true; }
  return false;
}

// ---------------------------------------------------------------------------
// Three.js setup
// ---------------------------------------------------------------------------
let scene, camera, renderer, clock;
// Post-processing pipeline (optional — built only if the example libs loaded)
let composer = null, bloomPass = null, fxaaPass = null, postReady = false;
function postAvailable() {
  return typeof THREE.EffectComposer === 'function' && typeof THREE.RenderPass === 'function' &&
         typeof THREE.ShaderPass === 'function' && !!THREE.FXAAShader;
}
// (Re)build the composer for the current quality: low → direct render (fastest);
// med → FXAA; high → FXAA + a subtle bloom on bright highlights. Safe no-op if libs absent.
function setupPost() {
  // free the previous chain's GPU targets before rebuilding (quality toggles used to leak them)
  if (composer) { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); }
  if (bloomPass && bloomPass.dispose) bloomPass.dispose();
  composer = null; bloomPass = null; fxaaPass = null; postReady = false;
  if (!renderer || !scene || !camera || !postAvailable()) return;
  if (Settings.quality === 'low') return;     // skip the extra passes on low-end hardware
  try {
    composer = new THREE.EffectComposer(renderer);
    composer.addPass(new THREE.RenderPass(scene, camera));
    if (Settings.quality === 'high' && typeof THREE.UnrealBloomPass === 'function') {
      const sz = new THREE.Vector2(window.innerWidth, window.innerHeight);
      bloomPass = new THREE.UnrealBloomPass(sz, 0.28, 0.5, 0.9);   // strength, radius, threshold — gentle
      composer.addPass(bloomPass);
    }
    addFinishingPasses(composer, Settings.quality);   // light shafts + colour grade (js/postfx.js)
    fxaaPass = new THREE.ShaderPass(THREE.FXAAShader);
    composer.addPass(fxaaPass);
    resizePost();
    postReady = true;
  } catch (e) { composer = null; postReady = false; }   // any failure → direct render fallback
}
function resizePost() {
  if (!composer) return;
  // Match the renderer's pixel ratio (applyQuality already caps it per tier) — a smaller
  // composer target would upscale the whole frame and blur it.
  const dpr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
  if (composer.setPixelRatio) composer.setPixelRatio(dpr);
  composer.setSize(window.innerWidth, window.innerHeight);
  if (fxaaPass && fxaaPass.material && fxaaPass.material.uniforms.resolution) {
    fxaaPass.material.uniforms.resolution.value.set(1 / (window.innerWidth * dpr), 1 / (window.innerHeight * dpr));
  }
  if (bloomPass && bloomPass.setSize) bloomPass.setSize(window.innerWidth, window.innerHeight);
  resizePostFx(window.innerWidth * dpr, window.innerHeight * dpr);
}
let sunLight, ambLight, hemiLight;
// One sun direction for the sky sprite AND the shadow-casting light, so shadows fall away
// from the visible sun. SUN_DIST = light offset from the car (inside shadow camera far=260).
const SUN_DIR = new THREE.Vector3(0.55, 0.5, 0.45).normalize(), SUN_DIST = 130;
let vehicleGroup, vehicleWheels = [];
let glbWheels = [];   // wheel nodes detected inside a loaded GLB model (spun in update)
let roadGroup, terrainGroup, sceneryPool = [];
let actorGroup = null, actorPool = [];      // living, moving entities (animals + people)
let particleSystem = null, particleData = null;
let rainStreaks = null;

let camShake = 0, camShakeDecay = 6, camShakeRoll = 0;
// type: 'sharp' = quick high-freq rattle (landings, rumble); 'roll' = bigger, slower,
// rolls the camera (heavy smashes). Decay rate is chosen so each event reads distinctly.
function shakeCamera(amount, type) {
  if (Settings.reduceMotion) return;
  camShake = Math.min(1.2, camShake + amount);
  if (type === 'roll') { camShakeDecay = 3.5; camShakeRoll = Math.min(0.09, camShakeRoll + amount * 0.12); }
  else { camShakeDecay = 9; }   // sharp: fast settle so it punches without lingering
}

let ROAD_WIDTH = 13;         // set per run by the road style (js/worldcode.js → applyWorld)
let roadMesh = null;
// Steering sign for the free-roam heading model. LEFT must turn the car screen-left.
const STEER_DIR = 1;

// ---------------------------------------------------------------------------
// Procedural path — a rolling centerline buffer with curvature, elevation, bank.
// Replaces the old quadratic roadCenterAt(). All world placement samples this.
// ---------------------------------------------------------------------------
const PATH_DS = 4;           // metres between centerline nodes
const PATH_AHEAD = 600;      // how far ahead of the car we keep generated
const PATH_BEHIND = 90;      // how far behind to retain
const PATH = { nodes: [] };

// --- seeded value noise (smooth, non-repeating) drives a varied, biome'd route ---
let ROUTE_SEED = 1234;
function hash1(n) { const x = Math.sin(n * 12.9898 + ROUTE_SEED * 0.731) * 43758.5453; return x - Math.floor(x); }
function vnoise(x) {            // smooth 1-D value noise → 0..1
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  const a = hash1(i), b = hash1(i + 1);
  return a + (b - a) * u;
}
const sgn = (x) => (x - 0.5) * 2;  // 0..1 → -1..1

// Route shape multipliers, set per run by the road style (js/worldcode.js). Defaults = "Normal";
// with all four at their defaults the maths below is bit-identical to the original route.
// curvFreq scales with curvAmp so bends get tighter without the road swinging round on itself.
const ROUTE = { curvAmp: 1, curvFreq: 1, curvMax: 0.006, elevAmp: 1 };
function curvatureAt(s) {       // rad/m — twistiness varies by "biome" along the route
  const biome = vnoise(s * 0.0006 + 11);          // slow 0..1 (straight ↔ twisty stretches)
  const amp = (0.0012 + biome * biome * 0.0042) * ROUTE.curvAmp;
  const f = ROUTE.curvFreq;
  const c = sgn(vnoise(s * 0.0016 * f + 1)) * 0.7 + sgn(vnoise(s * 0.0055 * f + 2)) * 0.3;
  return Math.max(-ROUTE.curvMax, Math.min(ROUTE.curvMax, c * amp));
}
function baseElevationAt(s) {    // metres — flat plains ↔ tall hilly stretches (no bridges)
  const hilly = vnoise(s * 0.0005 + 22);          // slow 0..1
  const amp = (2.5 + hilly * hilly * 13) * ROUTE.elevAmp;
  const e = sgn(vnoise(s * 0.0038 + 3)) * amp + sgn(vnoise(s * 0.013 + 4)) * amp * 0.28;
  return LOC.seaOn ? seaClampElev(e) : e;   // coast: the route skims the shore (js/locations.js)
}
// Rivers cross the route at spaced intervals; the road humps UP into a bridge over each.
const RIVER_SPACING = 520, BRIDGE_H = 3.4, BRIDGE_W = 20;
function riverCenter(k) { return k * RIVER_SPACING + RIVER_SPACING * 0.5 + 70 * Math.sin(k * 1.7 + ROUTE_SEED * 0.013); }
function riverHumpAt(s) {
  const k0 = Math.round(s / RIVER_SPACING - 0.5);
  let h = 0;
  for (let k = k0 - 1; k <= k0 + 1; k++) { const d = (s - riverCenter(k)) / BRIDGE_W; h += BRIDGE_H * Math.exp(-d * d); }
  return h;
}
function elevationAt(s) { return baseElevationAt(s) + riverHumpAt(s); }
// The river channel cut through the ground at each crossing. Along the road it is RIVER_HALF
// either side of the river centre plus a sloping bank; across, it runs from the waterfall
// upstream (lateral +RIVER_UP) to RIVER_DOWN downstream (on the coast it stops before the
// beach). Returns 0..1 = how far the ground is lowered to the bed, and leaves that bed height
// in _riverBed. The deck itself is not cut for physics (you drive across); render = true cuts
// under it too, so the terrain mesh shows water passing beneath the bridge.
const RIVER_HALF = 13, RIVER_BANK = 11, RIVER_BED = 1.0, RIVER_UP = 34, RIVER_DOWN = 150;
const RIVER_MOUTH = 20;        // coast: the river ends at a weir this far seaward of the centreline
let _riverBed = 0, _riverLevee = 0;
// Height the river at crossing k is measured from: the LOWEST the road's own grade gets within
// the crossing, not its height at the centre. On a gradient the centre is higher than one
// approach, and a river levelled to it lay across the tarmac on the low side.
const _datum = new Map();
function riverDatum(k) {
  const key = ROUTE_SEED + ':' + ROUTE.elevAmp + ':' + LOC.key + ':' + k;
  let d = _datum.get(key);
  if (d === undefined) {
    const c = riverCenter(k); d = Infinity;
    for (let a = -30; a <= 30; a += 6) d = Math.min(d, baseElevationAt(c + a));
    if (_datum.size > 64) _datum.clear();
    _datum.set(key, d);
  }
  return d;
}
// Also leaves _riverLevee (0..1): along the top of each bank the ground is held at least half
// a metre above the water, because the river surface is level while the land beside a
// sloping road is not, and low ground would otherwise sit under a floating sheet of water.
const LEVEE_OUT = 10;
function riverCut(s, lat, render) {
  const k = Math.round(s / RIVER_SPACING - 0.5), span = RIVER_HALF + RIVER_BANK;
  let f = 0, lev = 0;
  _riverLevee = 0;
  for (let j = k - 1; j <= k + 1; j++) {
    const c = riverCenter(j), a = Math.abs(s - c);
    if (a >= span + LEVEE_OUT) continue;
    if (a < span) { f = a <= RIVER_HALF ? 1 : 1 - (a - RIVER_HALF) / RIVER_BANK; f = f * f * (3 - 2 * f); }
    lev = a < RIVER_HALF + 5 ? 0 : (a < RIVER_HALF + 8 ? (a - RIVER_HALF - 5) / 3 : (a < span ? 1 : 1 - (a - span) / LEVEE_OUT));
    _riverBed = riverDatum(j) - RIVER_BED;
    break;
  }
  if (!f && !lev) return 0;
  const ad = Math.abs(lat);
  if (!render && ad <= ROAD_WIDTH / 2 + 0.7) return 0;
  const down = LOC.seaOn ? RIVER_MOUTH - 2 : RIVER_DOWN;
  let side = 1;
  if (lat > RIVER_UP) side = Math.max(0, 1 - (lat - RIVER_UP) / 5);
  else if (lat < -down) side = Math.max(0, 1 - (-lat - down) / 10);
  if (ad > ROAD_WIDTH / 2 + 2.5) _riverLevee = lev * side;       // never under the road or its shoulder
  return f * side;
}
// Apply the channel (and its levee) to a ground height.
function riverGround(h, s, lat, render) {
  const cut = riverCut(s, lat, render);
  if (cut > 0) h += (_riverBed - h) * cut;
  if (_riverLevee > 0) { const top = _riverBed + RIVER_BED + 0.8; if (h < top) h += (top - h) * _riverLevee; }
  return h;
}
function bumpAt(x, z) {        // off-road terrain relief (grows away from the road)
  const pad = padAtten(x, z);     // flat ground under lakes / barns / fields (local coords)
  if (pad <= 0) return 0;
  x += ORIGIN.x; z += ORIGIN.z;  // absolute coords: relief must not change when the world rebases
  return pad * LOC.relief * (3.4 * Math.sin(x * 0.018 + z * 0.012)
       + 2.6 * Math.cos(x * 0.009 - z * 0.02 + 2.1)
       + 1.7 * Math.sin((x + z) * 0.028 + 0.7));
}

function pathSeedNode() {
  const s = 0;
  return { s, x: 0, z: 0, y: elevationAt(s), head: 0, hx: 0, hz: 1, nx: -1, nz: 0,
           bank: 0, curv: curvatureAt(s), width: ROAD_WIDTH };
}
function pathPush() {
  const last = PATH.nodes[PATH.nodes.length - 1];
  const s = last.s + PATH_DS;
  const curv = curvatureAt(s);
  const head = last.head + curv * PATH_DS;
  const hx = Math.sin(head), hz = Math.cos(head);
  const x = last.x + hx * PATH_DS, z = last.z + hz * PATH_DS;
  const bank = Math.max(-0.16, Math.min(0.16, -curv * 55));
  PATH.nodes.push({ s, x, z, y: elevationAt(s), head, hx, hz, nx: -hz, nz: hx,
                    bank, curv, width: ROAD_WIDTH });
}
function pathReset() {
  PATH.nodes = [pathSeedNode()];
  // straight run-up behind the start so the ribbon (ROAD_BACK) and terrain trench don't end
  // in a hard cut right behind the car (samplePath clamps s < nodes[0].s)
  for (let s = -PATH_DS; s >= -PATH_BEHIND; s -= PATH_DS) PATH.nodes.unshift(Object.assign(pathSeedNode(), { s, z: s, y: elevationAt(s) }));
  while (PATH.nodes[PATH.nodes.length - 1].s < PATH_AHEAD) pathPush();
}
function pathMaintain(s) {
  while (PATH.nodes[PATH.nodes.length - 1].s < s + PATH_AHEAD) pathPush();
  // trim behind (keep buffer bounded for long drives)
  let drop = 0;
  while (drop < PATH.nodes.length - 2 && PATH.nodes[drop].s < s - PATH_BEHIND) drop++;
  if (drop > 0) PATH.nodes.splice(0, drop);
}
// `out` (optional): write into a caller-owned object instead of allocating — use it in
// per-frame loops, e.g. `const sp = samplePath(o.s, _sp);` (the result is overwritten
// by the next call with the same `out`, so read it before sampling again).
function samplePath(s, out) {
  const n = PATH.nodes;
  let i = Math.floor((s - n[0].s) / PATH_DS);
  if (i < 0) i = 0; if (i > n.length - 2) i = n.length - 2;
  const a = n[i], b = n[i + 1];
  let t = (s - a.s) / PATH_DS; if (t < 0) t = 0; if (t > 1) t = 1;
  const o = out || {};
  o.x = a.x + (b.x - a.x) * t; o.y = a.y + (b.y - a.y) * t; o.z = a.z + (b.z - a.z) * t;
  o.hx = a.hx + (b.hx - a.hx) * t; o.hz = a.hz + (b.hz - a.hz) * t;
  o.nx = a.nx + (b.nx - a.nx) * t; o.nz = a.nz + (b.nz - a.nz) * t;
  o.head = a.head + (b.head - a.head) * t; o.bank = a.bank + (b.bank - a.bank) * t;
  return o;
}
const _sp = {};                 // shared samplePath scratch for single-threaded per-frame loops
// nearest centerline point — distance, elevation, arc-length, tangent, signed lateral.
// Projects onto the nearest *segment* (not just the nearest node) so terrain height
// interpolates exactly like samplePath — otherwise the ±PATH_DS/2 node-snap error lets
// terrain poke through the interpolated road ribbon on slopes/curves.
//
// Fast path: hill-climb from the previous call's node (cached by arc length, so the hint
// survives pathMaintain() trimming the front of the array), then an exact pruned scan.
// Pruning is safe because consecutive nodes are exactly PATH_DS apart, so by the triangle
// inequality node j is at least d_i - |j-i|*PATH_DS away — nodes that cannot beat the best
// are skipped. Result is identical to a full linear scan (first index wins ties).
// `out` (optional): write into a caller-owned object; otherwise a new one is returned.
//   const info = nearestPathInfo(car.x, car.z);   // { d, y, s, hx, hz, nx, nz, lateral }
let _npiHintS = 0;
function nearestPathInfo(x, z, out) {
  const n = PATH.nodes, len = n.length;
  // 1) hill-climb from the cached node to a local minimum
  let bi = Math.round((_npiHintS - n[0].s) / PATH_DS);
  if (!(bi >= 0)) bi = 0; else if (bi > len - 1) bi = len - 1;
  let dx = x - n[bi].x, dz = z - n[bi].z, best = dx * dx + dz * dz;
  for (;;) {
    let moved = false;
    if (bi > 0) { dx = x - n[bi - 1].x; dz = z - n[bi - 1].z; const d2 = dx * dx + dz * dz; if (d2 <= best) { best = d2; bi--; moved = true; } }
    if (!moved && bi < len - 1) { dx = x - n[bi + 1].x; dz = z - n[bi + 1].z; const d2 = dx * dx + dz * dz; if (d2 < best) { best = d2; bi++; moved = true; } }
    if (!moved) break;
  }
  // 2) exact pruned scan (catches other local minima — road curving back on itself)
  let bd = Math.sqrt(best);
  for (let i = 0; i < len;) {
    dx = x - n[i].x; dz = z - n[i].z;
    const d2 = dx * dx + dz * dz;
    if (d2 < best || (d2 === best && i < bi)) { best = d2; bi = i; bd = Math.sqrt(d2); }
    const k = ((Math.sqrt(d2) - bd) * (0.999 / PATH_DS)) | 0;   // nodes that provably can't win
    i += k > 1 ? k : 1;
  }
  _npiHintS = n[bi].s;
  // 3) project onto the better of the two segments adjacent to the nearest node
  const o = out || {};
  let sa = null, sb = null, st = 0, sd2 = Infinity;
  for (let j = bi - 1; j <= bi; j++) {
    if (j < 0 || j + 1 >= len) continue;
    const a = n[j], b = n[j + 1];
    const abx = b.x - a.x, abz = b.z - a.z, L2 = abx * abx + abz * abz || 1e-9;
    let t = ((x - a.x) * abx + (z - a.z) * abz) / L2;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const ex = x - (a.x + abx * t), ez = z - (a.z + abz * t), e2 = ex * ex + ez * ez;
    if (sa === null || e2 < sd2) { sa = a; sb = b; st = t; sd2 = e2; }
  }
  if (sa === null) {
    const a = n[bi];
    o.d = Math.sqrt(best); o.y = a.y; o.s = a.s; o.hx = a.hx; o.hz = a.hz; o.nx = a.nx; o.nz = a.nz;
    o.lateral = (x - a.x) * a.nx + (z - a.z) * a.nz;
    return o;
  }
  const nx = sa.nx + (sb.nx - sa.nx) * st, nz = sa.nz + (sb.nz - sa.nz) * st;
  o.d = Math.sqrt(sd2); o.y = sa.y + (sb.y - sa.y) * st; o.s = sa.s + (sb.s - sa.s) * st;
  o.hx = sa.hx + (sb.hx - sa.hx) * st; o.hz = sa.hz + (sb.hz - sa.hz) * st; o.nx = nx; o.nz = nz;
  o.lateral = (x - (sa.x + (sb.x - sa.x) * st)) * nx + (z - (sa.z + (sb.z - sa.z) * st)) * nz;
  return o;
}
const _npi = {};
// terrain height: road elevation inside the corridor, blending up into hills outside
function heightAt(x, z) {
  const info = nearestPathInfo(x, z, _npi);
  const corridor = ROAD_WIDTH / 2 + 9, blend = 24;   // > one terrain cell (low = 10.7 m) past the road edge
  let k = info.d <= corridor ? 0 : (info.d >= corridor + blend ? 1 : (info.d - corridor) / blend);
  // trench the corridor 0.18 m below the road so the ribbon always covers terrain
  let h = padLevel(info.y - 0.18 * (1 - k) + bumpAt(x, z) * k, x, z, k);
  const lat = info.lateral < 0 ? -info.d : info.d;
  h = riverGround(h, info.s, lat, false);
  return LOC.seaOn ? seaGround(h, lat) : h;
}
// O(1) ground height for a point whose centerline elevation (yc) and perpendicular
// lateral distance are already known — e.g. pooled scenery placed at a fixed offset.
// Avoids heightAt's full O(path-node) nearestPathInfo scan on the per-frame hot path.
// `lat` is the SIGNED lateral offset (negative = left of the road): the coast location needs
// to know which side the point is on. `s` (arc-length of the point) lets the river channel be
// cut in; callers that omit it get the uncut ground.
function heightFromPath(yc, lat, x, z, s, render) {
  const lateralDist = lat < 0 ? -lat : lat;
  const corridor = ROAD_WIDTH / 2 + 9, blend = 24;   // > one terrain cell (low = 10.7 m) past the road edge
  const k = lateralDist <= corridor ? 0 : (lateralDist >= corridor + blend ? 1 : (lateralDist - corridor) / blend);
  let h = padLevel(yc - 0.18 * (1 - k) + bumpAt(x, z) * k, x, z, k);
  if (s !== undefined) h = riverGround(h, s, lat, render);
  return LOC.seaOn ? seaGround(h, lat) : h;
}

function initThree() {
  scene = new THREE.Scene();
  clock = new THREE.Clock();

  camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 1400);
  camera.position.set(0, 6, -12);

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // A gentle ACES curve: it tone-maps highlights, so the toon bands stay vivid without the
  // additive sun+ambient+hemi sum clipping to white.
  // Output stays LINEAR on purpose. Medium and High draw through the composer, whose render
  // target is linear and whose last pass copies it to the screen as is; every palette in the
  // game was tuned to that. Asking for sRGB here only ever applied to Low (the one tier that
  // draws straight to the screen), which made Low look washed out next to the others.
  renderer.outputEncoding = THREE.LinearEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  if (Settings.artStyle === 'flat') { renderer.toneMapping = THREE.NoToneMapping; renderer.toneMappingExposure = 1.0; }
  if (Settings.artStyle === 'real') renderer.toneMappingExposure = 0.95;
  document.getElementById('game').appendChild(renderer.domElement);

  // Lights
  sunLight = new THREE.DirectionalLight(0xffffff, 1.1);
  sunLight.position.copy(SUN_DIR).multiplyScalar(SUN_DIST);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 1; sunLight.shadow.camera.far = 260;
  sunLight.shadow.camera.left = -60; sunLight.shadow.camera.right = 60;
  sunLight.shadow.camera.top = 60; sunLight.shadow.camera.bottom = -60;
  sunLight.shadow.bias = -0.0008;
  sunLight.shadow.normalBias = 0.05;   // stops lit faces striping themselves (worst on PBR surfaces)
  scene.add(sunLight);
  scene.add(sunLight.target);

  hemiLight = new THREE.HemisphereLight(0xffffff, 0x808080, 0.6);
  scene.add(hemiLight);

  ambLight = new THREE.AmbientLight(0xffffff, 0.7);
  scene.add(ambLight);

  applyQuality();   // honor saved graphics quality (pixel ratio + shadows)
  window.addEventListener('resize', onResize);
}

function onResize() {
  if (!camera) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  resizePost();
}

// ---------------------------------------------------------------------------
// Gradient sky dome (zenith -> horizon), follows the camera
// ---------------------------------------------------------------------------
let skyDome = null, cloudGroup = null;
function buildSky(S) {
  if (skyDome) { scene.remove(skyDome); skyDome = null; cloudGroup = null; }
  // A driving camera sits near the horizon, so the blue must ramp in FAST above a thin
  // haze rim — otherwise all we ever see is a white band. Zenith is a rich deep blue.
  const { top, horizon } = skyColors(S);   // deep zenith → lighter horizon (js/horizon.js)
  const haze = new THREE.Color(S.fog);   // rim == fog colour exactly, so fogged terrain melts into the sky
  const R = 640;
  const geo = new THREE.SphereGeometry(R, 28, 18);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = Math.max(0, pos.getY(i)) / R;            // 0 horizon → 1 zenith
    if (h < 0.06) c.copy(haze).lerp(horizon, h / 0.06);            // thin haze rim
    else c.copy(horizon).lerp(top, Math.pow((h - 0.06) / 0.94, 0.55)); // quick ramp to deep blue
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
  skyDome = new THREE.Mesh(geo, mat);
  scene.add(skyDome);
  buildSkyDecor(S, R);
}

// Sun sprite (+ soft halo) and drifting low-poly clouds — parented to the sky dome so they
// ride with the camera and are disposed when the dome is rebuilt. Deterministic (index-
// derived, no Math.random) so cosmetics never perturb the shared gameplay RNG sequence.
function buildSkyDecor(S, R) {
  const overcast = selectedSeason === 'monsoon';
  // sun: placed at a modest elevation (~28°) so it's actually in a driving camera's view,
  // not straight overhead. Bright core (> bloom threshold → natural glow) + soft halo.
  if (!overcast) {
    const dir = SUN_DIR.clone().multiplyScalar(R * 0.9);
    const sunTex = makeDotTexture();
    // small disc — bloom supplies the glow, so keep the sprites modest or they whiteout.
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, color: new THREE.Color(S.sun),
      transparent: true, opacity: 0.22, depthWrite: false, fog: false }));
    halo.scale.setScalar(85); halo.position.copy(dir);
    skyDome.add(halo);
    const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, color: new THREE.Color(S.sun),
      transparent: true, opacity: 0.9, depthWrite: false, fog: false }));
    core.scale.setScalar(34); core.position.copy(dir);
    skyDome.add(core);
    skyDome.userData.sun = [halo, core];   // day/night cycle moves + tints these
  }
  // clouds: N index-placed clusters of a few flat-shaded icosahedra, kept LOW (just above
  // the horizon) so they're visible from the road, not lost overhead.
  const q = Settings.quality;
  if (q === 'low') return;
  const N = overcast ? 10 : (selectedSeason === 'desert' ? 3 : 7);
  const cloudCol = overcast ? 0xb8bfc7 : 0xffffff;
  cloudGroup = new THREE.Group();
  // MeshBasic (unlit) so clouds stay flat white — Lambert gave them dark undersides that
  // read as floating rocks. Faceted icosahedra still give a soft low-poly silhouette.
  const cmat = new THREE.MeshBasicMaterial({ color: cloudCol, fog: false, transparent: true, opacity: overcast ? 0.9 : 0.8, depthWrite: false });
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + i * 1.7;             // spread + irregular
    const hf = 0.42 + ((i * 7) % 5) / 5 * 0.2;             // 0.42–0.62 dome height
    const rad = R * 0.86;
    const cx = Math.sin(a) * rad, cy = R * hf, cz = Math.cos(a) * rad;
    const cluster = new THREE.Group();
    const puffs = 3 + (i % 3);
    for (let j = 0; j < puffs; j++) {
      const pr = 12 + ((i * 3 + j * 5) % 7) * 3;           // small puffs (~12–30)
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(pr, 0), cmat);
      puff.position.set((j - puffs / 2) * pr * 1.0, ((j % 2) - 0.5) * pr * 0.35, ((i + j) % 3 - 1) * pr * 0.5);
      puff.scale.y = 0.55;
      cluster.add(puff);
    }
    cluster.position.set(cx, cy, cz);
    cloudGroup.add(cluster);
  }
  skyDome.add(cloudGroup);
  cloudGroup.userData.mat = cmat;           // day/night + weather tint the clouds
}

// ---------------------------------------------------------------------------
// Build world for a season
// ---------------------------------------------------------------------------
// Flat low-poly palette: nudge each season's colours brighter/cleaner so faceted
// surfaces read as punchy solid polygons (vs the muted cel palette). Returns a copy —
// physics/audio keep reading the untouched SEASONS entry.
function flatPalette(S) {
  const bump = (hex, ds, dl) => new THREE.Color(hex).offsetHSL(0, ds, dl).getHex();
  return Object.assign({}, S, {
    sky:        bump(S.sky, 0.08, 0.04),
    fog:        bump(S.fog, 0.04, 0.05),
    ground:     bump(S.ground, 0.20, -0.04),
    groundEdge: bump(S.groundEdge, 0.18, -0.05),
    treeColor:  bump(S.treeColor, 0.18, -0.04),
    accent:     bump(S.accent, 0.08, 0.02)
  });
}

// Cel palette: ACES tone-mapping desaturates toon bands, so pre-boost saturation and pull
// fog off pure white — otherwise summer reads as washed grey-mint. Lighter touch than flat
// (toon banding is already contrasty). Returns a copy; physics/audio read untouched SEASONS.
function celPalette(S) {
  const bump = (hex, ds, dl) => new THREE.Color(hex).offsetHSL(0, ds, dl).getHex();
  return Object.assign({}, S, {
    ground:     bump(S.ground, 0.14, -0.02),
    groundEdge: bump(S.groundEdge, 0.12, -0.02),
    treeColor:  bump(S.treeColor, 0.12, -0.02),
    fog:        bump(S.fog, 0.10, -0.06),        // less white-out in the midground
    fogDensity: S.fogDensity * 0.8,
    sky:        bump(S.sky, 0.12, 0.02),
    accent:     bump(S.accent, 0.12, 0.0)
  });
}

// Free the GPU buffers of a removed subtree: geometries, materials and their .map textures.
// Skips anything tagged `userData.shared === true` (cached materials/geometries/textures)
// and the shared facade textures in FACADE_CACHE. Not thread-safe (main thread only).
//   if (roadGroup) { scene.remove(roadGroup); disposeTree(roadGroup); }
function disposeTree(obj) {
  if (!obj || typeof obj.traverse !== 'function') return;
  const shared = (r) => !!(r && r.userData && r.userData.shared === true);
  const cached = new Set(Object.values(FACADE_CACHE));
  obj.traverse(o => {
    if (o.geometry && !shared(o.geometry)) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      if (shared(m)) continue;
      if (m.map && !cached.has(m.map) && !shared(m.map)) m.map.dispose();
      m.dispose();
    }
  });
}

function buildWorld() {
  const flat = isFlat();
  const S = locPalette(flat ? flatPalette(SEASONS[selectedSeason]) : celPalette(SEASONS[selectedSeason]));

  scene.background = new THREE.Color(S.fog);   // matches the sky rim + fog: no horizon seam
  scene.fog = new THREE.FogExp2(S.fog, S.fogDensity);
  buildSky(S);

  sunLight.color.setHex(S.sun);
  ambLight.color.setHex(S.amb);
  hemiLight.color.setHex(S.sky);
  hemiLight.groundColor.setHex(S.ground);
  if (flat) {
    // Flat Lambert + NoToneMapping: keep the additive sun+amb+hemi sum under ~1.0 so bright
    // greens stay saturated instead of clipping to white, while a clear directional keeps the
    // facets shaded (lit ~0.9, shadowed ~0.4) — the punchy low-poly read.
    sunLight.intensity = Math.min(S.sunInt, 1.0) * 0.7;
    ambLight.intensity = 0.38;
    hemiLight.intensity = 0.22;
  } else if (isReal()) {
    // PBR: the sky environment map (js/craft.js updateEnvMap) supplies most of the fill, so
    // the flat ambient terms drop right back and the sun does the modelling.
    sunLight.intensity = S.sunInt * 1.1;
    ambLight.intensity = S.ambInt * 0.1;
    hemiLight.intensity = 0.16;
  } else {
    // Toon shading already supplies the banding, so total light must stay near 1.0 —
    // otherwise ambient+hemi+sun sum clips colours to white (the washed-out look).
    sunLight.intensity = S.sunInt * 0.95;        // crisper directional → sharper toon bands
    ambLight.intensity = S.ambInt * 0.28;        // less flat fill
    hemiLight.intensity = (selectedSeason === 'monsoon') ? 0.28 : 0.34;
  }

  resetNightGlow();   // world rebuild re-registers its night-lit materials
  resetNightFades();  // …and its window light pools (js/cottage.js)

  // --- Procedural terrain grid (follows car) + distant hill ring ---
  if (terrainGroup) { scene.remove(terrainGroup); disposeTree(terrainGroup); }
  terrainGroup = new THREE.Group();
  scene.add(terrainGroup);
  pathReset();
  buildTerrain(S);

  // --- Road + river bridges ---
  buildRoad(S);
  buildBridges(S);

  // --- Scenery pool (trees / cacti / rocks) ---
  buildScenery(S);

  // --- Living actors (animals + pedestrians) + oncoming traffic ---
  buildActors();
  buildTraffic();
  buildBlood();
  buildFinishGate();

  // --- Mission interactables ---
  buildInteractables();

  // --- Weather particles ---
  buildParticles(S);

  // --- Regional layout pieces (houses, barns, turbines, mountains, billboards…) + sky cycle ---
  buildLayout(S);
  buildAtmos();                 // smoke, spray, mist, fireflies (js/atmos.js)
  captureDayBase(S);
  // snow is already near white: full-strength bloom turns peaks and ridges into glowing blobs
  if (bloomPass) bloomPass.strength = selectedSeason === 'winter' ? 0.1 : 0.28;

  // update tag
  document.getElementById('scene-name').textContent = S.name;
  document.getElementById('scene-dot').style.background = S.tag;
}

// Displaced terrain grid centred on the car + a distant hill ring for the horizon.
// TSPAN/snap cadence stay fixed; segment count scales with quality so high quality gets
// a finer mesh (4 m cells) that hugs the road corridor without poke-through.
const TSPAN = 512, TSNAP = 8;
let terrainSeg = 64;
let terrainMesh = null, hillRing = null, terrainSnap = null;
let terrainJob = null, terrainCol0 = null, terrainCol1 = null, terrainH = null, terrainC = null;
const TERRAIN_SLICES = 3;       // a snap-cell move rebuilds the grid over this many frames
const TERRAIN_DITCH = 0.6;   // m the terrain mesh sits below the road under the ribbon (render only)

function buildTerrain(S) {
  terrainSeg = Settings.quality === 'high' ? 128 : (Settings.quality === 'low' ? 48 : 64);
  const geo = new THREE.PlaneGeometry(TSPAN, TSPAN, terrainSeg, terrainSeg);
  geo.rotateX(-Math.PI / 2);
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(((terrainSeg + 1) * (terrainSeg + 1)) * 3), 3));
  terrainCol0 = new THREE.Color(S.ground); terrainCol1 = new THREE.Color(S.groundEdge);
  // own (cloned, unshared) white material: vertex colours carry the ground tint, and a
  // possibly-cached MAT material must not get vertexColors switched on for everyone.
  const tmat = MAT.land(0xffffff).clone();
  tmat.userData = {}; tmat.vertexColors = true;
  terrainMesh = new THREE.Mesh(geo, tmat);
  terrainMesh.receiveShadow = true;
  terrainMesh.frustumCulled = false;
  terrainGroup.add(terrainMesh);

  // Horizon: layered ridgelines that ride with the camera (js/horizon.js).
  // The dome ring this replaces drew 2 Math.random() per dome (18 domes); keep drawing them so
  // everything built after the terrain gets the same shared gameplay RNG sequence as before.
  for (let i = 0; i < 36; i++) Math.random();
  hillRing = buildHorizon(S);
  terrainGroup.add(hillRing);
  buildSea();                                      // coast only (js/locations.js)

  terrainSnap = null; terrainJob = null;
  updateTerrain(true);
}

// Re-centre the terrain grid on the car's snap cell. Heights + colours are computed into
// staging buffers over TERRAIN_SLICES frames while the old grid stays in place, then
// committed at once — no single-frame hitch and never a half-updated mesh.
// force=true (world build/reset) does the whole rebuild synchronously.
function updateTerrain(force) {
  if (!terrainMesh) return;
  const v = vehicleGroup ? vehicleGroup.position : { x: 0, y: 0, z: 0 };
  const cx = Math.round(v.x / TSNAP) * TSNAP;
  const cz = Math.round(v.z / TSNAP) * TSNAP;
  if (hillRing) hillRing.position.set(v.x, 0, v.z);
  followSea(v.x, v.z);
  if (force) terrainJob = null;
  if (!terrainJob) {
    if (!force && terrainSnap && terrainSnap.x === cx && terrainSnap.z === cz) return;
    const count = terrainMesh.geometry.attributes.position.count | 0;
    if (!terrainH || terrainH.length !== count) { terrainH = new Float32Array(count); terrainC = new Float32Array(count * 3); }
    terrainJob = { x: cx, z: cz, i: 0, count };
  }
  const job = terrainJob, pos = terrainMesh.geometry.attributes.position;
  const P = pos.array, H = terrainH, C = terrainC;
  const end = force ? job.count : Math.min(job.count, job.i + Math.ceil(job.count / TERRAIN_SLICES));
  const c0 = terrainCol0, c1 = terrainCol1, edge = ROAD_WIDTH / 2;
  for (let i = job.i; i < end; i++) {
    const wx = job.x + P[i * 3], wz = job.z + P[i * 3 + 2];
    const info = nearestPathInfo(wx, wz, _npi);
    const y = heightFromPath(info.y, info.lateral < 0 ? -info.d : info.d, wx, wz, info.s, true);   // heightAt, but cut under the bridge deck too
    // Render-only extra trench: grid triangles are straight between vertices, so where the road
    // sags (bridge ends, valleys) they rose above the ribbon and cut jagged teeth into its edges.
    // Sink the mesh up to 0.6 m under the road, easing back to 0 by the corridor edge (a shallow
    // ditch). Physics/props still use heightAt, so the car's ride height is unchanged.
    const ditch = info.d <= edge + 1 ? TERRAIN_DITCH : (info.d >= edge + 9 ? 0 : TERRAIN_DITCH * (edge + 9 - info.d) / 8);
    H[i] = y - ditch;
    // ground → groundEdge by world-space value noise (two skewed axes hide the grid) + relief
    const ax = wx + ORIGIN.x, az = wz + ORIGIN.z;   // absolute: tint must survive a rebase
    const nse = 0.5 * (vnoise((ax + az * 0.6) * 0.021 + 5.3) + vnoise((az - ax * 0.5) * 0.017 + 40.7));
    let t = (nse - 0.5) * 2.4 + 0.4 + (y - info.y) * 0.03;      // broad patches of the two ground tones
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    // slightly darker dirt band hugging the road edge, fading out over 4 m
    const dirt = info.d <= edge ? 1 : (info.d >= edge + 4 ? 0 : 1 - (info.d - edge) / 4);
    const shade = 1 - 0.16 * dirt;
    C[i * 3] = (c0.r + (c1.r - c0.r) * t) * shade;
    C[i * 3 + 1] = (c0.g + (c1.g - c0.g) * t) * shade * (1 - 0.04 * dirt);   // a touch browner
    C[i * 3 + 2] = (c0.b + (c1.b - c0.b) * t) * shade * (1 - 0.08 * dirt);
    if (LOC.key !== 'hills') locTint(C, i * 3, y, y - info.y);   // sand / rock / snow
  }
  job.i = end;
  if (end < job.count) return;
  // commit
  for (let i = 0; i < job.count; i++) P[i * 3 + 1] = H[i];
  const col = terrainMesh.geometry.attributes.color;
  if (col && col.array && col.array.length === C.length) { col.array.set(C); col.needsUpdate = true; }
  terrainMesh.position.set(job.x, 0, job.z);
  terrainSnap = { x: job.x, z: job.z };
  terrainJob = null;
  pos.needsUpdate = true;
  terrainMesh.geometry.computeVertexNormals();
}

// --- Smooth road: one subdivided ribbon (world-space) following the path buffer.
const ROAD_ROWS = 200;
const ROAD_BACK = 36;                                  // metres of road kept behind the car
const ROAD_FWD = 520;                                  // metres ahead
const ROAD_LEN = ROAD_BACK + ROAD_FWD;
const ROAD_TILE = 16;                                  // metres per texture repeat (dash cycle)
let roadGeo = null, roadTex = null;

// Building facade textures (base colour + a grid of lit/dark windows + storefront band).
const FACADE_CACHE = {};
function makeFacadeTexture(base, cols, rows) {
  const key = base + '_' + cols + '_' + rows;
  if (FACADE_CACHE[key]) return FACADE_CACHE[key];
  const cw = 128, ch = 256, cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const x = cv.getContext('2d');
  const mv = document.createElement('canvas'); mv.width = cw; mv.height = ch;   // night emissive mask
  const mx = mv.getContext('2d'); mx.fillStyle = '#000'; mx.fillRect(0, 0, cw, ch);
  x.fillStyle = '#' + new THREE.Color(base).getHexString(); x.fillRect(0, 0, cw, ch);
  const pad = cw * 0.13, gw = (cw - pad * 2) / cols, gh = (ch - pad * 1.6) / (rows + 1);
  const win = ['#ffe6a8', '#ffe6a8', '#cfe2ee', '#9fb6c4', '#2c3a44'];   // warm-lit biased
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const wx = pad + c * gw + gw * 0.2, wy = pad + r * gh + gh * 0.2, ww = gw * 0.6, wh = gh * 0.58;
    x.fillStyle = '#26323c'; x.fillRect(wx - 1.5, wy - 1.5, ww + 3, wh + 3);   // frame
    const wc = win[Math.floor(Math.random() * win.length)];
    x.fillStyle = wc; x.fillRect(wx, wy, ww, wh);
    if (wc === '#ffe6a8') { mx.fillStyle = '#ffd890'; mx.fillRect(wx, wy, ww, wh); }   // warm windows light up at night
  }
  // darker ground-floor / storefront band
  x.fillStyle = 'rgba(0,0,0,0.28)'; x.fillRect(0, ch - gh * 1.2, cw, gh * 1.2);
  const tex = new THREE.CanvasTexture(cv);
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  if (renderer) tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.userData = { mask: new THREE.CanvasTexture(mv) };
  FACADE_CACHE[key] = tex; return tex;
}

// Painted asphalt texture: dark base + faint speckle, solid edge lines, dashed centre.
function makeRoadTexture(S) {
  const cw = 256, ch = 1024, px = cw / 128;     // px: scale factor from the original 128-wide layout
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const ctx = cv.getContext('2d');
  const base = '#' + new THREE.Color(S.road).getHexString();
  ctx.fillStyle = base; ctx.fillRect(0, 0, cw, ch);
  // subtle speckle for asphalt grain
  for (let i = 0; i < 1400; i++) {
    const v = Math.random() * 0.16 - 0.08;
    ctx.fillStyle = `rgba(${v > 0 ? '255,255,255' : '0,0,0'},${Math.abs(v)})`;
    ctx.fillRect(Math.random() * cw, Math.random() * ch, 1.4 * px, 1.4 * px);
  }
  paintRoadWear(ctx, cw, ch);                   // tyre lanes, dusty edges, cracks (js/verge.js)
  const line = '#' + new THREE.Color(S.roadLine).getHexString();
  // solid edge lines
  ctx.fillStyle = line;
  ctx.fillRect(cw * 0.085, 0, 4 * px, ch);
  ctx.fillRect(cw * 0.915 - 4 * px, 0, 4 * px, ch);
  if (WORLD.activeStyle === 'winding') {
    // twisty roads: double solid centre line (no overtaking)
    const w = 2.6 * px, gap = 2.4 * px;
    ctx.fillRect(cw / 2 - gap / 2 - w, 0, w, ch);
    ctx.fillRect(cw / 2 + gap / 2, 0, w, ch);
  } else {
    // dashed centre line (two dashes per tile)
    const dashW = 5 * px;
    ctx.fillRect(cw / 2 - dashW / 2, ch * 0.10, dashW, ch * 0.30);
    ctx.fillRect(cw / 2 - dashW / 2, ch * 0.60, dashW, ch * 0.30);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);   // UV v already counts ROAD_TILE tiles (buildRoad); repeating again drew dashes every 0.46 m
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 1;
  return tex;
}

function buildRoad(S) {
  if (roadGroup) { scene.remove(roadGroup); disposeTree(roadGroup); }
  roadGroup = new THREE.Group();

  roadTex = makeRoadTexture(S);
  // Monsoon: wet asphalt — Phong with a tight specular so the sun/sky glint off the road.
  // (Toon/flat Phong have no highlight; both art styles get the same wet treatment.)
  const mat = selectedSeason === 'monsoon'
    ? new THREE.MeshPhongMaterial({ map: roadTex, specular: 0x5a6670, shininess: 70, flatShading: isFlat() })
    : surf(0xffffff, { map: roadTex });

  // ribbon of ROAD_ROWS rows × 2 edge columns; vertices are filled per-frame in
  // world space from the path buffer (here we only allocate + index it).
  const verts = new Float32Array(ROAD_ROWS * 2 * 3);
  const uvs = new Float32Array(ROAD_ROWS * 2 * 2);
  const idx = [];
  for (let r = 0; r < ROAD_ROWS; r++) {
    const v = (r / (ROAD_ROWS - 1)) * (ROAD_LEN / ROAD_TILE);
    const a = r * 2, b = r * 2 + 1;
    uvs[a * 2] = 0; uvs[a * 2 + 1] = v;
    uvs[b * 2] = 1; uvs[b * 2 + 1] = v;
    if (r < ROAD_ROWS - 1) {
      const c = (r + 1) * 2, d = (r + 1) * 2 + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  // Normals fixed straight up: the road is near-flat, and per-row normals (bank/grade) flipped
  // between the toon ramp's hard bands, painting stripes across the asphalt.
  const nUp = new Float32Array(ROAD_ROWS * 2 * 3);
  for (let i = 1; i < nUp.length; i += 3) nUp[i] = 1;
  roadGeo.setAttribute('normal', new THREE.BufferAttribute(nUp, 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  roadGeo.setIndex(idx);

  roadMesh = new THREE.Mesh(roadGeo, mat);
  roadMesh.receiveShadow = true;
  roadMesh.frustumCulled = false;
  roadGroup.add(roadMesh);
  buildRoadside(S);
  scene.add(roadGroup);
}

// Roadside furniture: marker posts every POST_GAP m on both edges + a power-pole line every
// POLE_GAP m on one side. One InstancedMesh per part (3 draw calls; poles skipped on low),
// re-laid along the path each frame like the ribbon, anchored to world arc-length so they
// don't slide. Children of roadGroup, so buildRoad's rebuild drops them.
const POST_GAP = 20, POLE_GAP = 40;
let roadside = null;
function buildRoadside(S) {
  const nPost = Math.ceil(ROAD_LEN / POST_GAP) + 1, nPole = Math.ceil(ROAD_LEN / POLE_GAP) + 1;
  const im = (geo, mat, n, shadow) => {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.frustumCulled = false; m.castShadow = shadow; roadGroup.add(m); return m;
  };
  const geo = new THREE.BoxGeometry(0.14, 1.0, 0.14); geo.translate(0, 0.5, 0);
  roadside = { nPost, nPole, posts: im(geo, surf(0xf2f0e8), nPost * 2, false), poles: null, arms: null,
               dummy: new THREE.Object3D() };
  if (Settings.quality !== 'low') {
    const pg = new THREE.CylinderGeometry(0.12, 0.16, 8, 6); pg.translate(0, 4, 0);
    const ag = new THREE.BoxGeometry(2.0, 0.14, 0.14); ag.translate(0, 7.4, 0);
    const wood = surf(0x6e5a46);
    roadside.poles = im(pg, wood, nPole, Settings.quality === 'high');
    roadside.arms = im(ag, wood, nPole, false);
  }
  buildVerge(S);                                   // walls, verge grass, tree line (js/verge.js)
  buildFlora(S);                                   // ferns, flowers, shrubs behind the verge (js/flora.js)
}
function updateRoadside() {
  if (!roadside) return;
  updateVerge();
  updateFlora();
  const R = roadside, d = R.dummy, hw = ROAD_WIDTH / 2;
  const s0 = State.s - ROAD_BACK, s1 = s0 + ROAD_LEN;
  const place = (mesh, i, s, lat, yOff) => {
    const sp = samplePath(s);
    const x = sp.x + sp.nx * lat, z = sp.z + sp.nz * lat;
    d.position.set(x, yOff == null ? heightFromPath(sp.y, lat, x, z, s) : sp.y + yOff, z);
    d.rotation.set(0, Math.atan2(sp.hx, sp.hz), 0);
    d.updateMatrix(); mesh.setMatrixAt(i, d.matrix);
  };
  let k = 0;
  for (let s = Math.ceil(s0 / POST_GAP) * POST_GAP; s <= s1 && k < R.nPost; s += POST_GAP, k++) {
    place(R.posts, k * 2, s, hw + 0.7, -0.15);      // posts follow the path elevation (bridges included)
    place(R.posts, k * 2 + 1, s, -hw - 0.7, -0.15);
  }
  R.posts.count = k * 2; R.posts.instanceMatrix.needsUpdate = true;
  if (!R.poles) return;
  k = 0;
  for (let s = Math.ceil(s0 / POLE_GAP) * POLE_GAP + 10; s <= s1 && k < R.nPole; s += POLE_GAP, k++) {
    place(R.poles, k, s, hw + 5); place(R.arms, k, s, hw + 5);
  }
  R.poles.count = R.arms.count = k;
  R.poles.instanceMatrix.needsUpdate = true; R.arms.instanceMatrix.needsUpdate = true;
}

// Lay the ribbon along the path each frame, banked, in absolute world coordinates.
function updateRoadRibbon() {
  if (!roadGeo) return;
  const pos = roadGeo.attributes.position.array;
  const hw = ROAD_WIDTH / 2;
  const s0 = State.s - ROAD_BACK;
  for (let r = 0; r < ROAD_ROWS; r++) {
    const s = s0 + (r / (ROAD_ROWS - 1)) * ROAD_LEN;
    const sp = samplePath(s, _sp);
    // Visual bank capped at ±0.12 m: physics rides heightAt (no bank) and the terrain trench is
    // only 0.18 m deep, so the full ±1 m lift let terrain teeth poke through the low edge.
    const lift = Math.max(-0.12, Math.min(0.12, hw * Math.sin(sp.bank)));
    const a = r * 2 * 3, b = (r * 2 + 1) * 3;
    pos[a] = sp.x + sp.nx * hw; pos[a + 1] = sp.y + lift + 0.05; pos[a + 2] = sp.z + sp.nz * hw;
    pos[b] = sp.x - sp.nx * hw; pos[b + 1] = sp.y - lift + 0.05; pos[b + 2] = sp.z - sp.nz * hw;
  }
  roadGeo.attributes.position.needsUpdate = true;
  if (roadTex) roadTex.offset.y = (State.s / ROAD_TILE) % 1;   // wrap: a 24/7 drive would lose float32 precision
  updateRoadside();
}

// --- River bridges: the road humps up over a river; pooled structures placed at crossings ---
let bridgeGroup = null, bridges = [];
function buildBridges(S) {
  if (bridgeGroup) { scene.remove(bridgeGroup); disposeTree(bridgeGroup); }
  bridgeGroup = new THREE.Group(); scene.add(bridgeGroup);
  bridges = [];
  const RIVER_HEX = 0x2a78b4;
  const stone = surf(0xb9b3a4, { rough: 0.9 }); stone.side = THREE.DoubleSide;
  const pier = MAT.matte(0xa9a394);
  // The river rises at a waterfall upstream (local -X, js/water.js) and runs to +X; on the
  // coast it stops short of the beach (local +X is the seaward side).
  const x0 = FALL_X, x1 = LOC.seaOn ? RIVER_MOUTH : RIVER_DOWN + 6, rw = x1 - x0, rx = (x0 + x1) / 2, wide = (RIVER_HALF + 7.5) * 2;   // edges tuck under the banks
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    // river water crossing perpendicular to the road (long in local X), below deck
    const riv = new THREE.Mesh(new THREE.PlaneGeometry(rw, wide),
      waterSurface(RIVER_HEX, { opacity: 0.9, mode: 'uv', size: [rw, wide], flow: [1.2, 0], edge: 'band' }));
    riv.rotation.x = -Math.PI / 2; riv.position.set(rx, 0.3, 0); g.add(riv);
    g.userData.fallBase = buildWaterfall(g, RIVER_HEX);
    if (LOC.seaOn) buildWeir(g, RIVER_HEX, wide, pier);         // coast: the river spills onto the beach (js/water.js)
    // deck + parapets: one mesh re-shaped to the road each time the bridge moves to a new
    // river (fitBridge), so it follows the hump, the gradient and the bend exactly
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((BRIDGE_ROWS - 1) * BRIDGE_SECTION.length * 18), 3));
    const deck = new THREE.Mesh(geo, stone); deck.castShadow = true; deck.receiveShadow = true; deck.frustumCulled = false; g.add(deck);
    const piers = [-9, 9].map(z => {
      const pil = new THREE.Mesh(sGeo('BoxGeometry', ROAD_WIDTH - 1.5, 1, 1.6), pier);
      pil.castShadow = true; pil.userData.z = z; g.add(pil); return pil;
    });
    g.userData.deck = deck; g.userData.piers = piers; g.userData.k = null;
    g.visible = false;
    bridgeGroup.add(g); bridges.push(g);
  }
}
// Deck cross-section, as [lateral offset beyond the road edge (signed by side), height above
// the road]: outer face, parapet top, inner face, then across under the tarmac.
// The slab under the tarmac sits well below it: the road banks in bends, and a slab hugging
// the surface poked through on the low side.
const BRIDGE_SECTION = [[-0.75, -1.1, -1], [-0.75, 0.85, -1], [-0.35, 0.85, -1], [-0.35, -0.5, -1],
                        [0.35, -0.5, 1], [0.35, 0.85, 1], [0.75, 0.85, 1], [0.75, -1.1, 1]];
const BRIDGE_ROWS = 17, BRIDGE_SPAN = RIVER_HALF + RIVER_BANK;
function fitBridge(g, c) {
  const pos = g.userData.deck.geometry.attributes.position, P = pos.array, hw = ROAD_WIDTH / 2;
  if (!P || !P.length) return;
  const cs = Math.cos(g.rotation.y), sn = Math.sin(g.rotation.y), rows = [], sec = BRIDGE_SECTION, n = sec.length;
  for (let r = 0; r < BRIDGE_ROWS; r++) {
    const sp = samplePath(c - BRIDGE_SPAN + (2 * BRIDGE_SPAN * r) / (BRIDGE_ROWS - 1), _sp), row = [];
    for (const [off, up, side] of sec) {
      const lat = side * hw + off, wx = sp.x + sp.nx * lat - g.position.x, wz = sp.z + sp.nz * lat - g.position.z;
      row.push(wx * cs - wz * sn, sp.y + up - g.position.y, wx * sn + wz * cs);   // world → the group's local frame
    }
    rows.push(row);
  }
  let o = 0;
  const v = (row, k) => { P[o++] = row[k * 3]; P[o++] = row[k * 3 + 1]; P[o++] = row[k * 3 + 2]; };
  for (let r = 0; r < BRIDGE_ROWS - 1; r++) for (let k = 0; k < n; k++) {
    const a = rows[r], b = rows[r + 1], k2 = (k + 1) % n;
    v(a, k); v(b, k); v(b, k2); v(a, k); v(b, k2); v(a, k2);
  }
  pos.needsUpdate = true; g.userData.deck.geometry.computeVertexNormals();
  for (const pil of g.userData.piers) {                       // piers from the river bed up to the deck
    const sp = samplePath(c + pil.userData.z, _sp), top = sp.y - 1.1 - g.position.y, bot = -RIVER_BED - 0.4;
    const wx = sp.x - g.position.x, wz = sp.z - g.position.z;
    pil.position.set(wx * cs - wz * sn, (top + bot) / 2, wx * sn + wz * cs);
    pil.scale.y = Math.max(0.1, top - bot);
  }
}
function updateBridges() {
  if (!bridges.length) return;
  const from = State.s - 30, to = State.s + ROAD_FWD;
  const k0 = Math.floor(from / RIVER_SPACING) - 1, k1 = Math.ceil(to / RIVER_SPACING) + 1;
  let idx = 0;
  for (let k = k0; k <= k1 && idx < bridges.length; k++) {
    const c = riverCenter(k);
    if (c < from || c > to) continue;
    const sp = samplePath(c, _sp), g = bridges[idx++];
    g.visible = true;
    g.position.set(sp.x, riverDatum(k), sp.z);
    g.rotation.y = Math.atan2(sp.hx, sp.hz);
    const key = k + ':' + rebaseCount + ':' + ROUTE_SEED;
    if (g.userData.k !== key) { g.userData.k = key; fitBridge(g, c); }
  }
  for (; idx < bridges.length; idx++) bridges[idx].visible = false;
}
// Loose scenery and set-pieces keep out of the channel, its banks and the waterfall cliff.
function inRiverZone(s, lat) { return riverCut(s, lat > RIVER_UP && lat < RIVER_UP + 22 ? RIVER_UP : lat, true) > 0; }

// Scenery geometry/material caches: props of a kind share one geometry + material per key
// instead of allocating per object (fewer GPU buffers/programs, faster rebuilds). Marked
// userData.shared so per-object disposal skips them; flushed + disposed on each rebuild
// (art-style/season/quality change), so keys never outlive the world they were built for.
const SCN_GEO = {}, SCN_MAT = {};
function sGeo(type, ...args) {
  const k = type + ':' + args.join(',');
  if (!SCN_GEO[k]) { SCN_GEO[k] = new THREE[type](...args); SCN_GEO[k].userData.shared = true; }
  return SCN_GEO[k];
}
function sMat(color, opts) {
  const k = color + (opts ? ':' + opts.opacity + ':' + (opts.vertexColors ? 'v' : '') + (opts.stone ? 's' : '') + (opts.rough == null ? '' : opts.rough) : '');
  if (!SCN_MAT[k]) { SCN_MAT[k] = surf(color, opts); SCN_MAT[k].userData.shared = true; }
  return SCN_MAT[k];
}
function flushSceneryCache() {
  flushCraftCache();
  [SCN_GEO, SCN_MAT].forEach(c => Object.keys(c).forEach(k => { if (c[k].dispose) c[k].dispose(); delete c[k]; }));
}
// 3 foliage tints per season, cycled deterministically (no Math.random → RNG order intact)
let _treeTint = 0, _rockN = 0;
function treeTint(hex) {
  const v = [[0, 0, 0], [0.025, 0.05, -0.05], [-0.02, -0.04, 0.05]][_treeTint];
  return new THREE.Color(hex).offsetHSL(v[0], v[1], v[2]).getHex();
}

function buildScenery(S) {
  sceneryPool.forEach(o => scene.remove(o.mesh));
  sceneryPool = [];
  flushSceneryCache(); _treeTint = 0;

  // A mixed scenic population spread along the route on both sides, recycled
  // ahead of the car. Everything sits on the terrain via heightAt().
  const q = Settings.quality;
  const treeN = q === 'low' ? 70 : (q === 'high' ? 150 : 120);   // density scales with quality
  const recipe = [];
  for (let i = 0; i < treeN; i++) recipe.push('tree');
  for (let i = 0; i < 22; i++) recipe.push('rock');
  for (let i = 0; i < 26; i++) recipe.push('fence');    // close to the shoulder
  for (let i = 0; i < 8; i++) recipe.push('sign');
  for (let i = 0; i < 6; i++) recipe.push('lake');
  for (let i = 0; i < 10; i++) recipe.push('field');
  for (let i = 0; i < 9; i++) recipe.push('barricade');  // smashable, on/near the road
  // more smashables
  for (let i = 0; i < 12; i++) recipe.push('haybale');
  for (let i = 0; i < 12; i++) recipe.push('crate');
  for (let i = 0; i < 9; i++) recipe.push('barrel');
  for (let i = 0; i < 8; i++) recipe.push('mailbox');
  for (let i = 0; i < 12; i++) recipe.push('bush');
  // authored landmarks (roadside structures + overpasses)
  for (let i = 0; i < 7; i++) recipe.push('building');
  for (let i = 0; i < 2; i++) recipe.push('church');
  for (let i = 0; i < 3; i++) recipe.push('pizza');
  for (let i = 0; i < 3; i++) recipe.push('watertank');
  for (let i = 0; i < 3; i++) recipe.push('park');
  // roadside commerce
  for (let i = 0; i < 9; i++) recipe.push('stall');        // single smashable stall
  for (let i = 0; i < 3; i++) recipe.push('market');       // a cluster set-piece
  for (let i = 0; i < 2; i++) recipe.push('fuelstation');
  // launch ramps + road-surface hazards (grip modifiers)
  for (let i = 0; i < 5; i++) recipe.push('ramp');
  const hz = S.hazardRate || 1;                             // season scales surface hazards
  for (let i = 0; i < Math.round(5 * hz); i++) recipe.push('oil');
  for (let i = 0; i < Math.round(6 * hz); i++) recipe.push('puddle');
  for (let i = 0; i < Math.round(5 * hz); i++) recipe.push('mud');

  const N = recipe.length;
  recipe.forEach((kind, i) => {
    const mesh = (kind === 'tree') ? makeSceneryObject(S) : makeScenicProp(kind, S);
    scene.add(mesh);
    // On-road obstacles pick their blocked side by arc-length BAND (not index parity), so the
    // blocked lane stays consistent for a ~90 m stretch — the opposite lane is a reliably clear
    // path, instead of the side flipping every object and forcing frantic weaving. sBand is the
    // random-free part of the arc-length (the ±6 m jitter below is added later, RNG order intact).
    const sBand = (i / N) * SCENERY_SPAN;
    const onRoadOb = kind === 'barricade' || kind === 'haybale' || kind === 'crate' || kind === 'barrel' || kind === 'ramp';
    const side = onRoadOb ? ((Math.floor(sBand / 90) % 2 === 0) ? 1 : -1) : ((i % 2 === 0) ? 1 : -1);
    let off;
    if (kind === 'fence') off = ROAD_WIDTH / 2 + 1.6 + Math.random() * 1.2;
    else if (kind === 'sign') off = ROAD_WIDTH / 2 + 2.5 + Math.random() * 1.5;
    // on-road obstacles sit in ONE lane, biased OUTWARD (never toward centre) so the opposite
    // lane plus the centreline always leave a clear corridor to drive through.
    else if (kind === 'barricade') off = ROAD_WIDTH / 4 + 0.4 + Math.random() * 0.5;
    else if (kind === 'haybale' || kind === 'crate') off = ROAD_WIDTH / 4 + 0.6 + Math.random() * 1.0;
    else if (kind === 'barrel') off = ROAD_WIDTH / 4 + 0.6 + Math.random() * 1.0;
    else if (kind === 'mailbox') off = ROAD_WIDTH / 2 + 1.4 + Math.random() * 1.2;
    else if (kind === 'bush') off = ROAD_WIDTH / 2 + 2 + Math.random() * 30;
    else if (kind === 'bridge') off = 0;               // overpass: spans the road
    else if (kind === 'building') off = ROAD_WIDTH / 2 + 16 + Math.random() * 16;   // clusters sit well back
    else if (kind === 'pizza' || kind === 'church') off = ROAD_WIDTH / 2 + 9 + Math.random() * 14;
    else if (kind === 'watertank' || kind === 'park') off = ROAD_WIDTH / 2 + 12 + Math.random() * 22;
    else if (kind === 'stall') off = ROAD_WIDTH / 2 + 2.2 + Math.random() * 2.5;       // right on the verge
    else if (kind === 'market') off = ROAD_WIDTH / 2 + 7 + Math.random() * 6;          // cluster set back a touch
    else if (kind === 'fuelstation') off = ROAD_WIDTH / 2 + 8 + Math.random() * 8;
    else if (kind === 'ramp') off = ROAD_WIDTH / 4 + 0.4 + Math.random() * 0.8;          // one lane, outward
    else if (kind === 'oil' || kind === 'puddle' || kind === 'mud') off = (Math.random() - 0.5) * (ROAD_WIDTH - 3); // anywhere across the road
    else if (kind === 'lake') off = 38 + Math.random() * 45;
    else if (kind === 'field') off = 26 + Math.random() * 55;
    else if (kind === 'rock') off = 12 + Math.random() * 60;
    else off = 11 + Math.random() * 70;                // trees: near to far clusters
    const s = (i / N) * SCENERY_SPAN + Math.random() * 6;
    // collision radius (0 = pass-through) + whether it shatters when smashed fast
    const CR = { tree: 1.3, rock: 1.4, fence: 1.7, sign: 0.5, barricade: 1.9,
                 haybale: 1.3, crate: 1.0, barrel: 0.8, mailbox: 0.5, bush: 1.1, lake: 0, field: 0,
                 building: 4, church: 3.5, pizza: 3, watertank: 1.8, park: 0, bridge: 0,
                 stall: 1.6, market: 4.5, fuelstation: 2.6 };           // ramp/oil/puddle/mud = 0 (drive over)
    const BREAK = { tree: true, fence: true, sign: true, barricade: true,
                    haybale: true, crate: true, barrel: true, mailbox: true, bush: true, stall: true };
    // road-surface hazards: radius + grip/drag behaviour applied while the car is over them
    const HAZ = { oil: 3.0, puddle: 3.2, mud: 3.4, ramp: 2.6 };
    sceneryPool.push({ mesh, kind, side, off, s, spin: Math.random() * Math.PI,
                       cr: CR[kind] || 0, breakable: !!BREAK[kind], broken: false, breakT: 0,
                       hazard: HAZ[kind] ? kind : null, hr: HAZ[kind] || 0 });
  });
}

const SCENERY_SPAN = ROAD_FWD + 80;

// rocks / fences / road-signs / lakes / field patches (toon-shaded)
function makeScenicProp(kind, S) {
  const g = new THREE.Group();
  if (kind === 'rock') {
    // noise-displaced boulder (js/craft.js): four shapes cycled, moss on the upward faces
    _rockN = (_rockN + 1) % 4;
    const rock = new THREE.Mesh(rockGeometry(_rockN + 11, Settings.quality === 'high' ? 3 : 2, rockHexFor(), mossHexFor()), rockMaterial());
    rock.scale.set(1 + Math.random(), 0.8 + Math.random() * 0.6, 1 + Math.random());
    rock.position.y = 0.15; rock.castShadow = true; rock.receiveShadow = true; g.add(rock);
  } else if (kind === 'fence') {
    const wood = sMat(0xb39068);
    for (let p = 0; p < 3; p++) {
      const post = new THREE.Mesh(sGeo('BoxGeometry', 0.12, 1.0, 0.12), wood);
      post.position.set((p - 1) * 1.4, 0.5, 0); g.add(post);
    }
    [0.7, 0.35].forEach(yy => { const rail = new THREE.Mesh(sGeo('BoxGeometry', 2.9, 0.1, 0.08), wood); rail.position.y = yy; g.add(rail); });
  } else if (kind === 'sign') {
    const post = new THREE.Mesh(sGeo('CylinderGeometry', 0.06, 0.06, 2.2, 8), sMat(0x8a8f96));
    post.position.y = 1.1; g.add(post);
    const board = new THREE.Mesh(sGeo('BoxGeometry', 1.1, 0.7, 0.08), sMat(0xd8a23c));
    board.position.y = 1.9; g.add(board);
  } else if (kind === 'barricade') {
    // red/white striped road barrier on two legs (smash through it at speed)
    [-1.5, 1.5].forEach(x => { const leg = new THREE.Mesh(sGeo('BoxGeometry', 0.16, 1.1, 0.16), sMat(0x3a3d42)); leg.position.set(x, 0.55, 0); g.add(leg); });
    for (let s = 0; s < 5; s++) {
      const seg = new THREE.Mesh(sGeo('BoxGeometry', 0.74, 0.42, 0.18), sMat(s % 2 ? 0xeae6da : 0xc23030));
      seg.position.set((s - 2) * 0.74, 1.05, 0); seg.castShadow = true; g.add(seg);
    }
  } else if (kind === 'haybale') {
    const bale = new THREE.Mesh(sGeo('CylinderGeometry', 0.7, 0.7, 1.4, 14), sMat(0xd9c172));
    bale.rotation.z = Math.PI / 2; bale.position.y = 0.7; g.add(bale);
    const cap = new THREE.Mesh(sGeo('CylinderGeometry', 0.71, 0.71, 1.42, 14), sMat(0xc7ad5c));
    cap.rotation.z = Math.PI / 2; cap.position.y = 0.7; cap.scale.set(0.55, 1, 0.55); g.add(cap);
  } else if (kind === 'crate') {
    const box = new THREE.Mesh(sGeo('BoxGeometry', 1, 1, 1), sMat(0xb07a44));
    box.position.y = 0.5; g.add(box);
    [-0.5, 0.5].forEach(yy => { const r = new THREE.Mesh(sGeo('BoxGeometry', 1.04, 0.12, 1.04), sMat(0x8a5e34)); r.position.y = 0.5 + yy * 0.9; g.add(r); });
  } else if (kind === 'barrel') {
    const c = [0xc23030, 0x2f63b8, 0x4a8c4a][Math.floor(Math.random() * 3)];
    const b = new THREE.Mesh(sGeo('CylinderGeometry', 0.42, 0.42, 1.1, 14), sMat(c));
    b.position.y = 0.55; g.add(b);
    [0.35, 0.75].forEach(yy => { const ring = new THREE.Mesh(sGeo('CylinderGeometry', 0.44, 0.44, 0.08, 14), sMat(0xcdd2d8)); ring.position.y = yy; g.add(ring); });
  } else if (kind === 'mailbox') {
    const post = new THREE.Mesh(sGeo('BoxGeometry', 0.1, 1.1, 0.1), sMat(0x7a5a40));
    post.position.y = 0.55; g.add(post);
    const box = new THREE.Mesh(sGeo('BoxGeometry', 0.34, 0.34, 0.6), sMat(0xb5413a));
    box.position.set(0, 1.15, 0.1); g.add(box);
  } else if (kind === 'bush') {
    const col = (s) => sMat(s);
    [[0, 0.5, 0, 0.7], [0.4, 0.45, 0.1, 0.5], [-0.35, 0.4, -0.1, 0.45]].forEach(([x, y, z, r]) => {
      const b = new THREE.Mesh(sGeo('SphereGeometry', r, 8, 6), col(0x6fa44f));
      b.position.set(x, y, z); g.add(b);
    });
  } else if (kind === 'building') {
    // a block of 2–4 buildings (mix of towers / mid-rise / shops) → reads as a town
    const cityCols = [0xcbb89a, 0xb7c0c8, 0xd8c3a4, 0xb0bcae, 0xd2c0b0, 0xa9b8c4, 0xc4a98c];
    const roofCol = 0x57514a;
    const n = 2 + Math.floor(Math.random() * 3);
    // pre-pick sizes so the cluster can be CENTRED on the anchor (never grows onto the road)
    const specs = [];
    for (let b = 0; b < n; b++) {
      const tall = Math.random() < 0.4;
      specs.push({ tall, w: 3 + Math.random() * 2.5, d: 3 + Math.random() * 2.5,
                   h: tall ? 10 + Math.random() * 10 : 4 + Math.random() * 4 });
    }
    const totalW = specs.reduce((s, p) => s + p.w + 0.8, 0) - 0.8;
    let bx = -totalW / 2;
    for (let b = 0; b < n; b++) {
      const { tall, w, d, h } = specs[b];
      const base = cityCols[Math.floor(Math.random() * cityCols.length)];
      const cols = tall ? 3 : 4, rows = tall ? 9 : (h < 6 ? 2 : 4);
      const tex = makeFacadeTexture(base, cols, rows);
      const wall = new THREE.Mesh(sGeo('BoxGeometry', w, h, d), nightGlow(surf(0xffffff, { map: tex }), tex.userData && tex.userData.mask));
      bx += w / 2;
      wall.position.set(bx, h / 2, (Math.random() - 0.5) * 2.5); wall.castShadow = true; g.add(wall);
      // parapet rim + rooftop unit + (towers) antenna
      const par = new THREE.Mesh(sGeo('BoxGeometry', w + 0.25, 0.5, d + 0.25), sMat(roofCol));
      par.position.set(bx, h + 0.2, wall.position.z); g.add(par);
      const unit = new THREE.Mesh(sGeo('BoxGeometry', w * 0.4, 0.7, d * 0.4), sMat(0x8a8f96));
      unit.position.set(bx + w * 0.15, h + 0.6, wall.position.z); g.add(unit);
      if (tall) {
        const ant = new THREE.Mesh(sGeo('CylinderGeometry', 0.05, 0.05, 2.2, 6), sMat(0x6b6f74));
        ant.position.set(bx - w * 0.2, h + 1.6, wall.position.z); g.add(ant);
      }
      bx += w / 2 + 0.8;
    }
  } else if (kind === 'church') {
    const wall = new THREE.Mesh(sGeo('BoxGeometry', 5, 5, 8), sMat(0xeae2d2));
    wall.position.y = 2.5; wall.castShadow = true; g.add(wall);
    const roof = new THREE.Mesh(sGeo('CylinderGeometry', 0.01, 3.6, 2.4, 4), sMat(0x7a4a3a));
    roof.rotation.y = Math.PI / 4; roof.position.y = 6.2; roof.scale.z = 2.2; g.add(roof);
    const tower = new THREE.Mesh(sGeo('BoxGeometry', 2, 8, 2), sMat(0xe2dac8));
    tower.position.set(0, 4, 4.2); tower.castShadow = true; g.add(tower);
    const spire = new THREE.Mesh(sGeo('ConeGeometry', 1.5, 3, 4), sMat(0x6a4030));
    spire.rotation.y = Math.PI / 4; spire.position.set(0, 9.5, 4.2); g.add(spire);
    const crossV = new THREE.Mesh(sGeo('BoxGeometry', 0.18, 1.4, 0.18), sMat(0xd8c98c)); crossV.position.set(0, 11.6, 4.2); g.add(crossV);
    const crossH = new THREE.Mesh(sGeo('BoxGeometry', 0.9, 0.18, 0.18), sMat(0xd8c98c)); crossH.position.set(0, 11.7, 4.2); g.add(crossH);
  } else if (kind === 'pizza') {
    const wall = new THREE.Mesh(sGeo('BoxGeometry', 6, 4, 5), sMat(0xe7d9c0));
    wall.position.y = 2; wall.castShadow = true; g.add(wall);
    const roof = new THREE.Mesh(sGeo('BoxGeometry', 6.4, 0.5, 5.4), sMat(0x8a5a3c)); roof.position.y = 4.2; g.add(roof);
    // red sign board with white "slice" triangle
    const sign = new THREE.Mesh(sGeo('BoxGeometry', 4.2, 1.4, 0.2), sMat(0xc23030));
    sign.position.set(0, 5.4, 2.4); g.add(sign);
    const slice = new THREE.Mesh(sGeo('ConeGeometry', 0.5, 1.0, 3), sMat(0xf2c14e));
    slice.rotation.z = Math.PI; slice.position.set(-1.4, 5.4, 2.55); g.add(slice);
    // red/white striped awning
    for (let s = 0; s < 6; s++) { const a = new THREE.Mesh(sGeo('BoxGeometry', 1, 0.12, 1.2), sMat(s % 2 ? 0xeae6da : 0xc23030)); a.position.set((s - 2.5) * 1, 3.2, 2.8); a.rotation.x = 0.5; g.add(a); }
  } else if (kind === 'watertank') {
    const tank = new THREE.Mesh(sGeo('CylinderGeometry', 2.2, 2.2, 3, 16), sMat(0x9fb3bd));
    tank.position.y = 7; tank.castShadow = true; g.add(tank);
    const top = new THREE.Mesh(sGeo('ConeGeometry', 2.3, 1.2, 16), sMat(0x7d949f)); top.position.y = 9; g.add(top);
    [[1.4, 1.4], [-1.4, 1.4], [1.4, -1.4], [-1.4, -1.4]].forEach(([x, z]) => {
      const leg = new THREE.Mesh(sGeo('CylinderGeometry', 0.16, 0.16, 5.5, 6), sMat(0x6b6f74));
      leg.position.set(x, 2.75, z); leg.rotation.x = (z > 0 ? 1 : -1) * 0.12; leg.rotation.z = (x > 0 ? -1 : 1) * 0.12; g.add(leg);
    });
  } else if (kind === 'park') {
    const lawn = new THREE.Mesh(sGeo('CircleGeometry', 9, 20), sMat(0x8fc47a));
    lawn.rotation.x = -Math.PI / 2; lawn.position.y = 0.05; g.add(lawn);
    for (let t = 0; t < 3; t++) {
      const trunk = new THREE.Mesh(sGeo('CylinderGeometry', 0.2, 0.28, 1.6, 6), sMat(0x7a5a40));
      const tx = (Math.random() - 0.5) * 10, tz = (Math.random() - 0.5) * 10;
      trunk.position.set(tx, 0.8, tz); g.add(trunk);
      const crown = new THREE.Mesh(sGeo('SphereGeometry', 1.4, 8, 7), sMat(0x6fa44f)); crown.position.set(tx, 2.3, tz); g.add(crown);
    }
    const bench = new THREE.Mesh(sGeo('BoxGeometry', 1.8, 0.18, 0.5), sMat(0x9a6f44)); bench.position.set(0, 0.5, 1.5); g.add(bench);
    const back = new THREE.Mesh(sGeo('BoxGeometry', 1.8, 0.5, 0.12), sMat(0x9a6f44)); back.position.set(0, 0.75, 1.75); g.add(back);
  } else if (kind === 'bridge') {
    // overpass spanning the road; the car drives underneath
    const span = ROAD_WIDTH + 8, deckY = 5.4;
    const deck = new THREE.Mesh(sGeo('BoxGeometry', span, 0.7, 4.5), sMat(0x9a9ea4));
    deck.position.y = deckY; deck.castShadow = true; g.add(deck);
    const rail = new THREE.Mesh(sGeo('BoxGeometry', span, 0.6, 0.3), sMat(0xc9ced6));
    rail.position.set(0, deckY + 0.6, 2.1); g.add(rail);
    const rail2 = rail.clone(); rail2.position.z = -2.1; g.add(rail2);
    [span / 2 - 1.2, -span / 2 + 1.2].forEach(x => {
      const pier = new THREE.Mesh(sGeo('BoxGeometry', 1.6, deckY, 3.5), sMat(0x8a8e94));
      pier.position.set(x, deckY / 2, 0); pier.castShadow = true; g.add(pier);
    });
  } else if (kind === 'lake') {
    const lr = 7 + Math.random() * 5;
    const water = new THREE.Mesh(sGeo('CircleGeometry', lr, 22),
      waterSurface(0x3f8fc4, { opacity: 0.88, mode: 'uv', size: [lr * 2, lr * 2], edge: 'rim', flow: [0.25, 0.15] }));
    water.rotation.x = -Math.PI / 2; water.position.y = 0.06; g.add(water);
  } else if (kind === 'stall') {
    // roadside market stall — striped awning, goods on the counter (smashable)
    const awC = [0xc23030, 0x2f8f4a, 0x2f63b8, 0xe8a13a][Math.floor(Math.random() * 4)];
    const counter = new THREE.Mesh(sGeo('BoxGeometry', 2.4, 0.9, 1.1), sMat(0xb5895c));
    counter.position.y = 0.45; counter.castShadow = true; g.add(counter);
    const top = new THREE.Mesh(sGeo('BoxGeometry', 2.5, 0.12, 1.2), sMat(0xd8b483));
    top.position.y = 0.96; g.add(top);
    [-1.1, 1.1].forEach(x => { const p = new THREE.Mesh(sGeo('BoxGeometry', 0.1, 2.2, 0.1), sMat(0x8a6a44)); p.position.set(x, 1.1, -0.45); g.add(p); });
    for (let s2 = 0; s2 < 5; s2++) { const st = new THREE.Mesh(sGeo('BoxGeometry', 0.5, 0.12, 1.4), sMat(s2 % 2 ? 0xf4f1e4 : awC)); st.position.set((s2 - 2) * 0.5, 2.1, 0.05); st.rotation.x = 0.32; g.add(st); }
    const fc = [0xe8534e, 0xf2c14e, 0x6fae4f];
    for (let s2 = 0; s2 < 6; s2++) { const f = new THREE.Mesh(sGeo('SphereGeometry', 0.12, 6, 5), sMat(fc[s2 % 3])); f.position.set((Math.random() - 0.5) * 1.9, 1.08, (Math.random() - 0.5) * 0.7); g.add(f); }
  } else if (kind === 'market') {
    // a cluster of three stalls in a row + crates — instant village-market set-piece
    const awC = [0xc23030, 0x2f8f4a, 0x2f63b8];
    [-3, 0, 3].forEach((zz, si) => {
      const counter = new THREE.Mesh(sGeo('BoxGeometry', 2.0, 0.85, 1.0), sMat(0xb5895c));
      counter.position.set(0, 0.42, zz); counter.castShadow = true; g.add(counter);
      const awn = new THREE.Mesh(sGeo('BoxGeometry', 2.2, 0.12, 1.2), sMat(awC[si % 3]));
      awn.position.set(0, 1.9, zz + 0.1); awn.rotation.x = 0.3; awn.castShadow = true; g.add(awn);
      [-0.9, 0.9].forEach(x => { const p = new THREE.Mesh(sGeo('BoxGeometry', 0.1, 1.9, 0.1), sMat(0x8a6a44)); p.position.set(x, 0.95, zz - 0.4); g.add(p); });
    });
    for (let c = 0; c < 3; c++) { const cr = new THREE.Mesh(sGeo('BoxGeometry', 0.7, 0.7, 0.7), sMat(0xb07a44)); cr.position.set(1.5, 0.35, (c - 1) * 2.2); g.add(cr); }
  } else if (kind === 'fuelstation') {
    const canopy = new THREE.Mesh(sGeo('BoxGeometry', 5, 0.4, 6), sMat(0xe7ebf0));
    canopy.position.y = 4; canopy.castShadow = true; g.add(canopy);
    const band = new THREE.Mesh(sGeo('BoxGeometry', 5.05, 0.26, 6.05), sMat(0xc23030)); band.position.y = 3.78; g.add(band);
    [[-2.2, -2.6], [2.2, -2.6], [-2.2, 2.6], [2.2, 2.6]].forEach(([x, z]) => { const p = new THREE.Mesh(sGeo('CylinderGeometry', 0.12, 0.12, 4, 8), sMat(0x9aa0a6)); p.position.set(x, 2, z); g.add(p); });
    [-1, 1].forEach(s2 => {
      const pump = new THREE.Mesh(sGeo('BoxGeometry', 0.7, 1.5, 0.5), sMat(0xcdd2d8)); pump.position.set(s2 * 1.2, 0.75, 0); g.add(pump);
      const scr = new THREE.Mesh(sGeo('BoxGeometry', 0.5, 0.4, 0.05), sMat(0x2c3e4c)); scr.position.set(s2 * 1.2, 1.1, 0.27); g.add(scr);
    });
  } else if (kind === 'ramp') {
    // launch wedge in one lane — rises along the driving direction (local +z after rotate)
    const rg = new THREE.Group(); rg.rotation.y = -Math.PI / 2;
    const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.lineTo(4.6, 0); shape.lineTo(4.6, 1.5); shape.lineTo(0, 0);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 4.6, bevelEnabled: false }); geo.translate(0, 0, -2.3);
    const ramp = new THREE.Mesh(geo, sMat(0x44474f)); ramp.castShadow = true; ramp.receiveShadow = true; rg.add(ramp);
    const chev = new THREE.Mesh(sGeo('BoxGeometry', 0.05, 1.6, 4.4), new THREE.MeshBasicMaterial({ color: 0xf4d23c }));
    chev.position.set(4.55, 0.78, 0); chev.rotation.z = Math.atan2(1.5, 4.6); rg.add(chev);
    g.add(rg);
  } else if (kind === 'oil') {
    const d = new THREE.Mesh(sGeo('CircleGeometry', 2.8, 16), new THREE.MeshBasicMaterial({ color: 0x141418 }));
    d.rotation.x = -Math.PI / 2; d.position.y = 0.03; d.scale.set(1.2, 1, 0.8); g.add(d);
    const sheen = new THREE.Mesh(sGeo('CircleGeometry', 1.5, 14), new THREE.MeshBasicMaterial({ color: 0x2c2c44 }));
    sheen.rotation.x = -Math.PI / 2; sheen.position.y = 0.04; g.add(sheen);
  } else if (kind === 'puddle') {
    const d = new THREE.Mesh(sGeo('CircleGeometry', 3.0, 18), sMat(0x6fb4d8, { transparent: true, opacity: 0.68 }));
    d.rotation.x = -Math.PI / 2; d.position.y = 0.03; d.scale.set(1.3, 1, 0.9); g.add(d);
  } else if (kind === 'mud') {
    const d = new THREE.Mesh(sGeo('CircleGeometry', 3.2, 16), sMat(0x5a4632));
    d.rotation.x = -Math.PI / 2; d.position.y = 0.03; d.scale.set(1.2, 1, 0.9); g.add(d);
    const sp = new THREE.Mesh(sGeo('CircleGeometry', 1.8, 14), sMat(0x6e5740));
    sp.rotation.x = -Math.PI / 2; sp.position.y = 0.04; g.add(sp);
  } else { // field patch — a flat tinted disc that reads as a meadow/crop field
    const tint = new THREE.Color(S.ground).offsetHSL((Math.random() - 0.5) * 0.04, 0.05, (Math.random() - 0.5) * 0.06);
    const patch = new THREE.Mesh(sGeo('CircleGeometry', 10 + Math.random() * 8, 18), sMat(tint.getHex()));
    patch.rotation.x = -Math.PI / 2; patch.position.y = 0.04; g.add(patch);
  }
  return g;
}

function makeSceneryObject(S) {
  const g = new THREE.Group();
  const style = S.treeStyle;
  _treeTint = (_treeTint + 1) % 3;
  const leaf = treeTint(S.treeColor);
  if (style === 'cactus') {
    const mat = sMat(leaf);
    const trunk = new THREE.Mesh(sGeo('CylinderGeometry', 0.45, 0.55, 4.5, 7), mat);
    trunk.position.y = 2.25; trunk.castShadow = true; g.add(trunk);
    for (let a = 0; a < 2; a++) {
      const arm = new THREE.Mesh(sGeo('CylinderGeometry', 0.25, 0.3, 1.8, 6), mat);
      arm.position.set(a === 0 ? 0.7 : -0.7, 2.6, 0);
      arm.rotation.z = a === 0 ? -0.6 : 0.6; arm.castShadow = true; g.add(arm);
    }
  } else if (style === 'snowy' || style === 'conifer') {
    const trunk = new THREE.Mesh(sGeo('CylinderGeometry', 0.3, 0.4, 1.6, 6),
      sMat(0x8a6a52));
    trunk.position.y = 0.8; trunk.castShadow = true; g.add(trunk);
    const coneMat = sMat(leaf);
    const snowMat = sMat(0xf4f8fc);
    for (let c = 0; c < 3; c++) {
      const cone = new THREE.Mesh(sGeo('ConeGeometry', 2.0 - c * 0.4, 1.8, 8), coneMat);
      cone.position.y = 2 + c * 1.1; cone.castShadow = true; g.add(cone);
      if (style === 'conifer') continue;                 // alpine pines: no snow caps out of winter
      const snow = new THREE.Mesh(sGeo('ConeGeometry', 2.05 - c * 0.4, 0.5, 8), snowMat);
      snow.position.y = 2.7 + c * 1.1; g.add(snow);
    }
  } else if (style === 'blossom') {
    const trunk = new THREE.Mesh(sGeo('CylinderGeometry', 0.28, 0.4, 2.4, 6),
      sMat(0x9a7256));
    trunk.position.y = 1.2; trunk.castShadow = true; g.add(trunk);
    const foliage = new THREE.Mesh(sGeo('SphereGeometry', 2.0, 8, 7),
      sMat(leaf));
    foliage.position.y = 3.4; foliage.castShadow = true; g.add(foliage);
    const blossom = new THREE.Mesh(sGeo('SphereGeometry', 1.5, 7, 6),
      sMat(0xf2c2d6));
    blossom.position.set(0.6, 4.0, 0.4); g.add(blossom);
  } else {
    // leafy (summer/monsoon)
    const trunk = new THREE.Mesh(sGeo('CylinderGeometry', 0.3, 0.42, 2.6, 6),
      sMat(0x7a5a40));
    trunk.position.y = 1.3; trunk.castShadow = true; g.add(trunk);
    const c1 = new THREE.Mesh(sGeo('SphereGeometry', 2.1, 8, 7),
      sMat(leaf));
    c1.position.y = 3.6; c1.castShadow = true; g.add(c1);
    const c2 = new THREE.Mesh(sGeo('SphereGeometry', 1.5, 8, 7),
      sMat(leaf));
    c2.position.set(1.2, 3.0, 0.5); c2.castShadow = true; g.add(c2);
  }
  const s = 0.8 + Math.random() * 0.8;
  g.scale.set(s, s, s);
  return g;
}

// ---------------------------------------------------------------------------
// Interactable props (mission targets you drive into / over / through)
// ---------------------------------------------------------------------------
let interactables = [];
let propsGroup = null;
// the sequence guarantees the player meets every mission target, then loops
const PROP_SEQUENCE = ['tree', 'cones', 'pond', 'hut', 'ramp', 'tree', 'pond', 'cones', 'ramp', 'hut'];
// metres between consecutive mission props: ramps linearly first → last so targets spread
// along the run instead of all landing in the first ~925 m.
const PROP_SPACING = { first: 95, last: 180 };
const PROP_GAPS = PROP_SEQUENCE.map((_, i) => PROP_SPACING.first + (PROP_SPACING.last - PROP_SPACING.first) * i / (PROP_SEQUENCE.length - 1));
const PROP_LOOP = PROP_GAPS.reduce((a, b) => a + b, 0);   // one full sequence, wrap gap included
let splashSystem = null, splashData = null;

function buildInteractables() {
  if (propsGroup) scene.remove(propsGroup);
  propsGroup = new THREE.Group();
  scene.add(propsGroup);
  interactables = [];

  const S = SEASONS[selectedSeason];
  for (let i = 0; i < PROP_SEQUENCE.length; i++) {
    const type = PROP_SEQUENCE[i];
    const item = makeProp(type, S);
    propsGroup.add(item.mesh);
    item.s = 70 + PROP_GAPS.slice(0, i).reduce((a, b) => a + b, 0);   // arc-length position on the route
    // Cones are a road slalom; everything else is OFF-ROAD — you must leave the
    // asphalt and aim for it out on the terrain.
    const side = i % 2 === 0 ? 1 : -1;
    if (type === 'cones') item.lane = (i % 3 - 1) * 3;            // -3..3, on road
    else item.lane = side * (16 + (i % 3) * 6);                   // 16..28 m off-road
    interactables.push(item);
  }
  positionProps();
  buildSplash();
}

function makeProp(type, S) {
  const g = new THREE.Group();
  let radius = 2.5, kind = type;

  if (type === 'tree') {
    // an oversized landmark tree
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.85, 5, 8),
      MAT.matte(0x6e4f38));
    trunk.position.y = 2.5; trunk.castShadow = true; g.add(trunk);
    const foliageColor = S.treeStyle === 'snowy' ? 0x9fb4ad : 0x6fa44f;
    const crown = new THREE.Mesh(new THREE.SphereGeometry(3.6, 10, 9),
      MAT.matte(foliageColor));
    crown.position.y = 6.2; crown.castShadow = true; g.add(crown);
    if (S.treeStyle === 'snowy') {
      const snow = new THREE.Mesh(new THREE.SphereGeometry(3.7, 10, 9, 0, Math.PI * 2, 0, Math.PI * 0.45),
        MAT.matte(0xf4f8fc));
      snow.position.y = 6.4; g.add(snow);
    }
    radius = 3.2;
  } else if (type === 'hut') {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(5, 3.4, 5),
      MAT.matte(0xb5895c));
    wall.position.y = 1.7; wall.castShadow = true; g.add(wall);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.2, 2.4, 4),
      MAT.matte(0x8a5a3c));
    roof.position.y = 4.6; roof.rotation.y = Math.PI / 4; roof.castShadow = true; g.add(roof);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.1, 0.2),
      MAT.matte(0x5e3d28));
    door.position.set(0, 1.05, 2.55); g.add(door);
    radius = 3.6;
  } else if (type === 'pond') {
    const water = new THREE.Mesh(new THREE.CircleGeometry(6.5, 28),
      waterSurface(0x3f8fc4, { opacity: 0.88, mode: 'uv', size: [13, 13], edge: 'rim', flow: [0.25, 0.15] }));
    water.rotation.x = -Math.PI / 2; water.position.y = 0.04; g.add(water);
    const rim = new THREE.Mesh(new THREE.RingGeometry(6.5, 7.4, 28),
      MAT.matte(S.groundEdge));
    rim.rotation.x = -Math.PI / 2; rim.position.y = 0.03; g.add(rim);
    radius = 6.0;
  } else if (type === 'ramp') {
    // a wedge ramp / hill you launch off
    const shape = new THREE.Shape();
    shape.moveTo(0, 0); shape.lineTo(10, 0); shape.lineTo(10, 3.2); shape.lineTo(0, 0);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 9, bevelEnabled: false });
    geo.translate(0, 0, -4.5);
    const ramp = new THREE.Mesh(geo, MAT.matte(S.groundEdge));
    ramp.rotation.y = -Math.PI / 2; // slope rises toward +z (driving direction)
    ramp.position.y = 0; ramp.castShadow = true; ramp.receiveShadow = true;
    g.add(ramp);
    radius = 5.5;
  } else if (type === 'cones') {
    const coneMat = MAT.matte(0xe07a3c);
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf4f1e4 });
    g.userData.cones = [];
    for (let c = 0; c < 6; c++) {
      const cg = new THREE.Group();
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.2, 10), coneMat);
      cone.position.y = 0.6; cone.castShadow = true; cg.add(cone);
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.25, 10), stripeMat);
      stripe.position.y = 0.65; cg.add(stripe);
      cg.position.set((c % 2 === 0 ? -1.6 : 1.6), 0, (c - 2.5) * 1.6);
      cg.userData.fallen = false;
      g.add(cg); g.userData.cones.push(cg);
    }
    radius = 4.5;
  }

  return { mesh: g, type, kind, radius, hit: false, lane: 0, z: 0 };
}

// place each prop at (arc-length s, lateral lane) in world space, sat on terrain
// A mission prop whose slot falls in a river channel (or on the waterfall cliff) is stood on
// the far bank instead: s is moved just past the channel, clear of the prop's own radius.
function propStation(s, lane, radius) {
  const k = Math.round(s / RIVER_SPACING - 0.5);
  for (let j = k - 1; j <= k + 1; j++) {
    const c = riverCenter(j), reach = RIVER_HALF + RIVER_BANK + radius + 2;
    if (Math.abs(s - c) < reach && inRiverZone(c, lane)) return c + reach;
  }
  return s;
}
function placeProp(o) {
  const onRoadProp = o.type === 'cones', ps = onRoadProp ? o.s : propStation(o.s, o.lane, o.radius);
  const sp = samplePath(ps, _sp);
  o.ps = ps;
  const wx = sp.x + sp.nx * o.lane;
  const wz = sp.z + sp.nz * o.lane;
  const onRoad = o.type === 'cones';
  // |o.lane| is the perpendicular distance from the centerline at o.s; reuse it instead
  // of a full nearestPathInfo scan (placeProp runs every frame for each prop).
  const wy = onRoad ? sp.y : heightFromPath(sp.y, o.lane, wx, wz, ps);
  o.mesh.position.set(wx, wy, wz);
  o.head = Math.atan2(sp.hx, sp.hz);
  o.mesh.rotation.y = o.head;
  o.wx = wx; o.wz = wz;                              // cache for collision tests
}
function positionProps() {
  interactables.forEach(placeProp);
}

function buildSplash() {
  if (splashSystem) { scene.remove(splashSystem); splashSystem = null; }
  const N = 120;
  const positions = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) positions[i * 3 + 1] = -10; // park below
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0xbfe2f2, size: 0.4, transparent: true, opacity: 0.9, depthWrite: false });
  splashSystem = new THREE.Points(geo, mat);
  splashSystem.frustumCulled = false;
  scene.add(splashSystem);
  splashData = { positions, vel, count: N, next: 0, active: false };
}

function triggerSplash(x, z) {
  if (!splashData) return;
  const { positions, vel } = splashData;
  for (let k = 0; k < 40; k++) {
    const i = splashData.next; splashData.next = (splashData.next + 1) % splashData.count;
    const i3 = i * 3;
    positions[i3] = x + (Math.random() - 0.5) * 3;
    positions[i3 + 1] = 0.5;
    positions[i3 + 2] = z + (Math.random() - 0.5) * 3;
    vel[i3] = (Math.random() - 0.5) * 6;
    vel[i3 + 1] = 4 + Math.random() * 6;
    vel[i3 + 2] = (Math.random() - 0.5) * 6;
  }
  splashData.active = true;
}

function updateSplash(dt) {
  if (!splashData || !splashData.active) return;
  const { positions, vel, count } = splashData;
  let any = false;
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    if (positions[i3 + 1] <= -5) continue;
    positions[i3] += vel[i3] * dt;
    positions[i3 + 1] += vel[i3 + 1] * dt;
    positions[i3 + 2] += vel[i3 + 2] * dt;
    vel[i3 + 1] -= 18 * dt;
    if (positions[i3 + 1] < 0) positions[i3 + 1] = -10;
    else any = true;
  }
  splashData.active = any;
  splashSystem.geometry.attributes.position.needsUpdate = true;
}

function updateInteractables(dt) {
  if (!vehicleGroup) return;
  const carZ = vehicleGroup.position.z;
  const carX = vehicleGroup.position.x;
  const span = PROP_LOOP;
  const moving = Math.abs(State.speed) > 4;

  interactables.forEach(o => {
    // recycle behind the player (arc-length based)
    if ((o.ps === undefined ? o.s : o.ps) < State.s - 45) {
      o.s += span; o.ps = undefined;
      o.hit = false; o.broken = false; o.breakT = 0;
      o.mesh.scale.set(1, 1, 1); o.mesh.rotation.set(0, 0, 0); o.mesh.visible = true;
      if (o.type === 'cones' && o.mesh.userData.cones) {
        o.mesh.userData.cones.forEach(cg => { cg.rotation.set(0, 0, 0); cg.userData.fallen = false; });
      }
    }
    placeProp(o);

    // a smashed tree/hut collapses: flatten, topple, sink, then vanish
    if (o.broken) {
      o.breakT += dt;
      const k = Math.min(1, o.breakT * 2.5);
      o.mesh.scale.set(1 - k * 0.4, Math.max(0.12, 1 - k * 0.95), 1 - k * 0.4);
      o.mesh.rotation.z = k * 1.3;
      o.mesh.position.y -= k * 0.6;
      if (o.breakT > 1.4) o.mesh.visible = false;
      return;
    }

    const dx = carX - o.wx;
    const dz = carZ - o.wz;
    const dist = Math.hypot(dx, dz);

    if (o.type === 'ramp') {
      // needs a committed run-up — hit it slow and you barely hop
      if (dist < o.radius && State.speed > 11 && State.jumpY < 0.3) {
        State.vy = Math.min(17, 6 + State.speed * 0.55);
      }
    } else if (o.type === 'pond') {
      // must actually cross it — accumulate time spent in the water
      if (dist < o.radius && moving) {
        if (!o.wet) { o.wet = true; playSplash(); }   // splash on entry
        State.pondTime += dt;
        triggerSplash(carX, carZ);
        State.speed *= (1 - dt * 0.8); // water drag — you must commit to the crossing
        if (State.pondTime >= 0.8) Missions.complete('pond');
      } else if (o.wet && dist > o.radius + 1) {
        o.wet = false;                                // reset so re-entry splashes again
      }
    } else if (o.type === 'cones') {
      if (dist < o.radius + 1 && moving && o.mesh.userData.cones) {
        const ch = Math.cos(o.head), sh = Math.sin(o.head);
        o.mesh.userData.cones.forEach(cg => {
          // rotate the cone's local offset into world space (Y rotation)
          const cgx = o.wx + ch * cg.position.x + sh * cg.position.z;
          const cgz = o.wz - sh * cg.position.x + ch * cg.position.z;
          if (!cg.userData.fallen && Math.hypot(carX - cgx, carZ - cgz) < 2.0) {
            cg.userData.fallen = true;
            cg.rotation.z = (Math.random() - 0.5) * 2;
            cg.rotation.x = Math.PI / 2 * (Math.random() > 0.5 ? 1 : -1) * 0.8;
            playThud(0.35);
          }
        });
        // only counts once EVERY cone in the set is down
        const downCount = o.mesh.userData.cones.filter(cg => cg.userData.fallen).length;
        const total = o.mesh.userData.cones.length;
        window.__coneProg = downCount + '/' + total;
        if (downCount === total && !o.hit) { o.hit = true; Missions.complete('cones'); }
      }
    } else if (o.type === 'tree' || o.type === 'hut') {
      if (dist < o.radius && moving && !o.hit) {
        o.hit = true;
        o.broken = true; o.breakT = 0;        // collapse it (see broken animation above)
        addCoins(15);
        Missions.complete(o.type);
        playSmash(o.type);
        // smashing through costs less speed the faster you hit it
        State.speed *= (Math.abs(State.speed) * 3.6 > 50) ? 0.7 : 0.45;
        shakeCamera(0.5, 'roll');
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Particles (snow / rain / petals / dust)
// ---------------------------------------------------------------------------
function buildParticles(S) {
  if (particleSystem) { scene.remove(particleSystem); particleSystem = null; }
  if (rainStreaks) { scene.remove(rainStreaks); rainStreaks = null; }
  particleData = null;
  if (!S.particles) return;

  const type = S.particles;
  const qMul = Settings.quality === 'low' ? 0.45 : (Settings.quality === 'high' ? 1 : 0.75);
  const COUNT = Math.floor((type === 'rain' ? 1400 : (type === 'snow' ? 1100 : 500)) * qMul);
  const positions = new Float32Array(COUNT * 3);
  const vel = new Float32Array(COUNT * 3);

  for (let i = 0; i < COUNT; i++) {
    resetParticle(positions, vel, i, type, true);
  }

  const geo = new THREE.BufferGeometry();
  if (type === 'rain') {
    // rain = short slanted streaks: 2 verts per drop (head + tail offset back along velocity),
    // rewritten each frame in updateParticles. One draw call, 1-px lines (cheap fill).
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 6), 3));
    rainStreaks = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      color: 0xc8d6df, transparent: true, opacity: 0.5, depthWrite: false }));
    rainStreaks.frustumCulled = false;
    particleSystem = rainStreaks;
    scene.add(rainStreaks);
    particleData = { positions, vel, count: COUNT, type };
    updateParticles(0);
    return;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  let color = 0xffffff, size = 0.5;
  if (type === 'snow') { color = 0xfdfeff; size = 0.55; }
  else if (type === 'rain') { color = 0xc8d6df; size = 0.22; }
  else if (type === 'petals') { color = 0xf3c4d8; size = 0.5; }
  else if (type === 'dust') { color = 0xe6cda2; size = 0.4; }

  const mat = new THREE.PointsMaterial({
    color, size, transparent: true, opacity: 0.85,
    map: makeDotTexture(), alphaTest: 0.05,   // round soft flakes/petals instead of squares
    depthWrite: false
  });

  particleSystem = new THREE.Points(geo, mat);
  particleSystem.frustumCulled = false;
  scene.add(particleSystem);
  particleData = { positions, vel, count: COUNT, type };
}

function resetParticle(pos, vel, i, type, initial) {
  const i3 = i * 3;
  pos[i3] = (Math.random() - 0.5) * 120;
  pos[i3 + 1] = initial ? Math.random() * 60 : 40 + Math.random() * 20;
  pos[i3 + 2] = (Math.random() - 0.3) * 200;
  if (type === 'snow') {
    vel[i3] = (Math.random() - 0.5) * 2; vel[i3 + 1] = -3 - Math.random() * 2; vel[i3 + 2] = (Math.random() - 0.5) * 2;
  } else if (type === 'rain') {
    vel[i3] = -2; vel[i3 + 1] = -55 - Math.random() * 25; vel[i3 + 2] = -8;
  } else if (type === 'petals') {
    vel[i3] = (Math.random() - 0.5) * 4; vel[i3 + 1] = -2 - Math.random() * 1.5; vel[i3 + 2] = (Math.random() - 0.5) * 3;
  } else { // dust
    vel[i3] = (Math.random() - 0.5) * 6; vel[i3 + 1] = -0.5 - Math.random(); vel[i3 + 2] = (Math.random() - 0.5) * 5;
  }
}

function updateParticles(dt) {
  if (!particleData) return;
  const { positions, vel, count, type } = particleData;
  const cx = vehicleGroup ? vehicleGroup.position.x : 0;
  const cz = vehicleGroup ? vehicleGroup.position.z : 0;
  const t = clock.elapsedTime;
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    positions[i3] += vel[i3] * dt;
    positions[i3 + 1] += vel[i3 + 1] * dt;
    positions[i3 + 2] += vel[i3 + 2] * dt;
    if (type === 'snow' || type === 'petals') {
      positions[i3] += Math.sin(t * 1.5 + i) * dt * 1.2; // sway
    }
    if (positions[i3 + 1] < 0) {
      positions[i3] = cx + (Math.random() - 0.5) * 120;
      positions[i3 + 1] = 45 + Math.random() * 20;
      positions[i3 + 2] = cz + (Math.random() - 0.2) * 180 + 40;
    }
  }
  if (rainStreaks) {
    const L = rainStreaks.geometry.attributes.position.array, k = 0.012;   // streak ≈ 0.8 m at fall speed
    for (let i = 0; i < count; i++) {
      const i3 = i * 3, j = i * 6;
      L[j] = positions[i3]; L[j + 1] = positions[i3 + 1]; L[j + 2] = positions[i3 + 2];
      L[j + 3] = positions[i3] - vel[i3] * k; L[j + 4] = positions[i3 + 1] - vel[i3 + 1] * k; L[j + 5] = positions[i3 + 2] - vel[i3 + 2] * k;
    }
  }
  particleSystem.geometry.attributes.position.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Vehicle build
// ---------------------------------------------------------------------------
function buildVehicle() {
  glbWheels = [];
  if (vehicleGroup) { scene.remove(vehicleGroup); disposeTree(vehicleGroup); }
  vehicleGroup = new THREE.Group();
  vehicleWheels = [];

  if (selectedVehicle === 'car' || selectedVehicle === 'coupe') buildMuscleCar();   // coupe: fallback until its model loads
  else if (selectedVehicle === 'bike') buildChopper();
  else buildBigRig();

  applyLivery();               // tint the procedural body before the ink outline is cloned
  addVehicleOutline();
  buildCarLights();            // tail / brake / head lamps (js/carlights.js)
  loadVehicleModel();          // swap in a real GLB if one is bundled (re-applies livery on load)

  vehicleGroup.position.set(0, 0, 0);
  scene.add(vehicleGroup);
}

// A wheel = group of [tire, rim] so the loop can spin children[0]/[1].
function makeWheel(r, width) {
  const grp = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, width, 28), MAT.tire());
  tire.rotation.z = Math.PI / 2; tire.castShadow = true; grp.add(tire);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.62, width + 0.04, 28), MAT.chrome());
  rim.rotation.z = Math.PI / 2; grp.add(rim);
  // 6 spokes carried by the rim so they spin with it
  for (let i = 0; i < 6; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(width + 0.06, r * 1.1, 0.07), MAT.chrome());
    spoke.rotation.x = (i / 6) * Math.PI;
    rim.add(spoke);
  }
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.2, width + 0.08, 12), MAT.dark());
  cap.rotation.z = Math.PI / 2; rim.add(cap);
  return grp;
}
function addWheel(r, width, x, z) {
  const w = makeWheel(r, width);
  w.position.set(x, r, z);
  vehicleGroup.add(w); vehicleWheels.push(w);
  return w;
}
// dark wheel-arch flare to visually seat the wheels into the body
function archFlare(x, z, r, color) {
  const flare = new THREE.Mesh(new THREE.TorusGeometry(r * 1.15, 0.13, 8, 16, Math.PI), MAT.matte(color));
  flare.position.set(x, r + 0.02, z);
  flare.rotation.y = Math.PI / 2;
  vehicleGroup.add(flare);
}
function slab(w, h, l, color) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, l), MAT.matte(color)); }

// ---------- American muscle car ----------
function buildMuscleCar() {
  const RED = 0xc0392f, RED_D = 0x962a23, STRIPE = 0xeee9dc, GLASS = 0x1d2a34;
  // low wide main body (rounded)
  const body = panel(2.0, 0.66, 4.9, RED, 0.32, 0.06);
  body.position.y = 0.66; body.castShadow = true; body.receiveShadow = true; vehicleGroup.add(body);
  // long sculpted hood + raised cowl
  const hood = panel(1.84, 0.34, 2.05, RED, 0.22, 0.05);
  hood.position.set(0, 0.96, 1.35); hood.castShadow = true; vehicleGroup.add(hood);
  // rear deck / haunches
  const deck = panel(1.92, 0.42, 1.7, RED, 0.26, 0.05);
  deck.position.set(0, 1.0, -1.55); deck.castShadow = true; vehicleGroup.add(deck);
  // fastback greenhouse — sloped, rear-biased
  const cabin = panel(1.66, 0.56, 2.25, RED_D, 0.3, 0.05);
  cabin.position.set(0, 1.34, -0.35); cabin.castShadow = true; vehicleGroup.add(cabin);
  // glass: raked windshield + fastback rear + side windows
  const ws = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.6, 0.08), MAT.glass());
  ws.position.set(0, 1.4, 0.78); ws.rotation.x = 0.62; vehicleGroup.add(ws);
  const rg = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.62, 0.08), MAT.glass());
  rg.position.set(0, 1.36, -1.5); rg.rotation.x = -0.78; vehicleGroup.add(rg);
  [0.8, -0.8].forEach(x => { const sw = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 1.7), MAT.glass()); sw.position.set(x, 1.42, -0.4); vehicleGroup.add(sw); });
  // hood scoop
  const scoop = panel(0.62, 0.2, 0.8, 0x2a2d33, 0.08, 0.03);
  scoop.position.set(0, 1.18, 1.5); vehicleGroup.add(scoop);
  // rear ducktail spoiler
  const spoiler = panel(1.86, 0.1, 0.4, RED_D, 0.05, 0.02);
  spoiler.position.set(0, 1.28, -2.35); vehicleGroup.add(spoiler);
  // dual racing stripes hugging the top
  [-0.3, 0.3].forEach(x => {
    const st = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 4.85), MAT.matte(STRIPE));
    st.position.set(x, 1.0, 0.1); vehicleGroup.add(st);
  });
  // chrome bumpers + blacked grille
  const fb = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.26, 0.3), MAT.chrome()); fb.position.set(0, 0.5, 2.5); vehicleGroup.add(fb);
  const rb = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.26, 0.3), MAT.chrome()); rb.position.set(0, 0.55, -2.52); vehicleGroup.add(rb);
  const grille = slab(1.4, 0.34, 0.12, 0x1a1c20); grille.position.set(0, 0.74, 2.52); vehicleGroup.add(grille);
  const splitter = slab(2.0, 0.08, 0.5, 0x202225); splitter.position.set(0, 0.34, 2.45); vehicleGroup.add(splitter);
  // round headlights + tail bar
  [-0.66, 0.66].forEach(x => {
    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 16), MAT.light(0xfff6dc));
    hl.rotation.x = Math.PI / 2; hl.position.set(x, 0.82, 2.55); vehicleGroup.add(hl);
  });
  const tail = slab(1.5, 0.16, 0.06, 0xe2483a); tail.position.set(0, 0.9, -2.6); vehicleGroup.add(tail);
  // wheels — fat rear, tucked into arches
  [[1.0, 1.55, 0.46, 0.34], [-1.0, 1.55, 0.46, 0.34], [1.04, -1.6, 0.54, 0.46], [-1.04, -1.6, 0.54, 0.46]]
    .forEach(([x, z, r, w]) => { addWheel(r, w, x, z); archFlare(x, z, r, RED_D); });
}

// ---------- American chopper ----------
function buildChopper() {
  const FRAME = 0x191b1f, TANK = 0xca5a2e, TANK2 = 0xe98a3c;
  // backbone frame tube
  const frame = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.4, 12), MAT.paint(FRAME));
  frame.rotation.x = Math.PI / 2; frame.position.set(0, 0.72, -0.15); vehicleGroup.add(frame);
  const downtube = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.1, 12), MAT.paint(FRAME));
  downtube.position.set(0, 0.6, 0.35); downtube.rotation.x = 0.5; vehicleGroup.add(downtube);
  // teardrop fuel tank with flame-orange top
  const tank = new THREE.Mesh(new THREE.SphereGeometry(0.4, 18, 14), MAT.paint(TANK));
  tank.scale.set(1, 0.82, 1.8); tank.position.set(0, 0.98, 0.2); tank.castShadow = true; vehicleGroup.add(tank);
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), MAT.paint(TANK2));
  flame.scale.set(1, 0.5, 1.6); flame.position.set(0, 1.12, 0.2); vehicleGroup.add(flame);
  // finned V-twin engine
  const engine = panel(0.5, 0.52, 0.6, 0x2c3036, 0.1, 0.03); engine.position.set(0, 0.6, -0.05); vehicleGroup.add(engine);
  [-0.16, 0.16].forEach(x => {
    const jug = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.5, 12), MAT.chrome());
    jug.position.set(x, 0.78, 0.05); jug.rotation.z = x > 0 ? -0.3 : 0.3; vehicleGroup.add(jug);
  });
  // raked front fork to a far-forward wheel
  [-0.2, 0.2].forEach(x => {
    const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.3, 10), MAT.chrome());
    fork.position.set(x, 0.95, 1.4); fork.rotation.x = -0.6; vehicleGroup.add(fork);
  });
  // ape-hanger bars
  const bars = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.95, 10), MAT.chrome());
  bars.rotation.z = Math.PI / 2; bars.position.set(0, 1.5, 0.6); vehicleGroup.add(bars);
  [-0.47, 0.47].forEach(x => { const g = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.32, 10), MAT.dark()); g.position.set(x, 1.36, 0.6); vehicleGroup.add(g); });
  // seat + rear fender
  const seat = panel(0.46, 0.16, 0.85, 0x141518, 0.07, 0.02); seat.position.set(0, 1.02, -0.6); vehicleGroup.add(seat);
  const fender = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.08, 8, 18, Math.PI), MAT.paint(TANK));
  fender.position.set(0, 0.62, -1.05); fender.rotation.y = Math.PI / 2; vehicleGroup.add(fender);
  // staggered exhaust pipes
  [-0.3, 0.3].forEach((x, i) => {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 1.9, 12), MAT.chrome());
    pipe.rotation.x = Math.PI / 2 + 0.05; pipe.position.set(x, 0.42 + i * 0.06, -0.75); vehicleGroup.add(pipe);
  });
  // rider leaning back (Cylinder torso — r128 has no CapsuleGeometry)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.95, 12), MAT.matte(0x2b2e34));
  torso.position.set(0, 1.36, -0.45); torso.rotation.x = 0.3; torso.castShadow = true; vehicleGroup.add(torso);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.23, 16, 12), MAT.paint(0x14151a));
  helmet.position.set(0, 1.92, -0.22); vehicleGroup.add(helmet);
  // headlight
  const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.1, 16), MAT.light(0xfff6dc));
  hl.rotation.x = Math.PI / 2 - 0.15; hl.position.set(0, 1.06, 1.1); vehicleGroup.add(hl);
  // wheels
  addWheel(0.5, 0.16, 0, 2.0);
  addWheel(0.62, 0.3, 0, -1.05);
}

// ---------- Optimus-style big rig ----------
function buildBigRig() {
  const BLUE = 0x2f63b8, BLUE_D = 0x244f95, RED = 0xc23030, GLASS = 0x1d2a34;
  // chassis rail
  const chassis = slab(2.2, 0.5, 6.4, 0x202327); chassis.position.y = 0.95; vehicleGroup.add(chassis);
  // red sculpted hood
  const hood = panel(2.3, 1.45, 2.7, RED, 0.3, 0.06); hood.position.set(0, 1.55, 1.85); hood.castShadow = true; vehicleGroup.add(hood);
  // blue cab
  const cab = panel(2.45, 2.4, 2.3, BLUE, 0.34, 0.06); cab.position.set(0, 2.55, -0.55); cab.castShadow = true; vehicleGroup.add(cab);
  // sleeper
  const sleeper = panel(2.35, 2.05, 1.7, BLUE_D, 0.3, 0.06); sleeper.position.set(0, 2.35, -2.45); sleeper.castShadow = true; vehicleGroup.add(sleeper);
  // wrap windshield + side glass
  const ws = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.95, 0.1), MAT.glass()); ws.position.set(0, 3.12, 0.6); ws.rotation.x = 0.16; vehicleGroup.add(ws);
  [1.2, -1.2].forEach(x => { const sg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 1.2), MAT.glass()); sg.position.set(x, 2.85, -0.3); vehicleGroup.add(sg); });
  // blue cowl band over the red hood (Optimus look)
  const band = panel(2.34, 0.55, 2.7, BLUE, 0.18, 0.04); band.position.set(0, 2.45, 1.85); vehicleGroup.add(band);
  // chrome grille bars + bull bar
  for (let i = 0; i < 6; i++) { const bar = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.06), MAT.chrome()); bar.position.set(0, 1.0 + i * 0.18, 3.28); vehicleGroup.add(bar); }
  const bull = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.18, 0.18), MAT.chrome()); bull.position.set(0, 0.85, 3.32); vehicleGroup.add(bull);
  // round headlights
  [-0.95, 0.95].forEach(x => {
    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 18), MAT.light(0xfff6dc));
    hl.rotation.x = Math.PI / 2; hl.position.set(x, 1.5, 3.3); vehicleGroup.add(hl);
  });
  // twin chrome exhaust stacks
  [-1.32, 1.32].forEach(x => {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 3.1, 14), MAT.chrome());
    stack.position.set(x, 2.7, -0.85); stack.castShadow = true; vehicleGroup.add(stack);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.13, 0.25, 14), MAT.chrome());
    tip.position.set(x, 4.3, -0.85); vehicleGroup.add(tip);
  });
  // 6 big wheels
  const r = 0.68;
  [[1.3, 2.25], [-1.3, 2.25], [1.32, -1.35], [-1.32, -1.35], [1.32, -2.65], [-1.32, -2.65]]
    .forEach(([x, z]) => addWheel(r, 0.46, x, z));
}

// ---------------------------------------------------------------------------
// Scenery recycling — placed by (arc-length, side, lateral) and sat on terrain
// ---------------------------------------------------------------------------
const onRoadKind = (k) => k === 'fence' || k === 'sign' || k === 'barricade' || k === 'bridge' || k === 'ramp' || k === 'oil' || k === 'puddle' || k === 'mud';
const acrossRoad = (k) => k === 'barricade' || k === 'bridge';
const facesRoad = (k) => k === 'fence' || k === 'sign' || k === 'building' || k === 'church' || k === 'pizza' || k === 'watertank' || k === 'park' || k === 'stall' || k === 'market' || k === 'fuelstation' || k === 'ramp';
function updateScenery(dt) {
  sceneryPool.forEach(o => {
    if (o.s < State.s - 36) {                 // recycle behind → ahead (respawn intact)
      o.s += SCENERY_SPAN;
      o.side = Math.random() > 0.5 ? 1 : -1;
      o.broken = false; o.breakT = 0; o.mesh.rotation.set(0, 0, 0); o.mesh.visible = true;
    }
    if (o._regS !== o.s) { o._regS = o.s; o.hidden = sceneryHidden(o); o.mesh.visible = !o.hidden; }
    if (o.hidden) return;                       // region doesn't use this piece on this pass
    const sp = samplePath(o.s, _sp);
    const wx = sp.x + sp.nx * o.side * o.off;
    const wz = sp.z + sp.nz * o.side * o.off;
    o.wx = wx; o.wz = wz;                 // cache for collision resolution
    // o.off is the perpendicular lateral distance from the centerline at o.s, and sp.y is
    // that centerline's elevation — so we can skip the full nearestPathInfo scan here.
    const wy = onRoadKind(o.kind) ? sp.y : heightFromPath(sp.y, o.side * o.off, wx, wz, o.s);
    if (o.broken) {                       // smashed: topple over + sink, then settle
      o.breakT += dt || 0.016;
      const k = Math.min(1, o.breakT * 3.5);
      o.mesh.position.set(wx, wy - k * 0.4, wz);
      o.mesh.rotation.set(k * 1.5, (onRoadKind(o.kind) ? Math.atan2(sp.hx, sp.hz) + Math.PI / 2 : o.spin), k * 0.6);
      return;
    }
    o.mesh.position.set(wx, wy, wz);
    const head = Math.atan2(sp.hx, sp.hz);
    if (acrossRoad(o.kind)) o.mesh.rotation.y = head + Math.PI / 2;   // barricade, bridge
    else if (facesRoad(o.kind)) o.mesh.rotation.y = head;            // fence/sign/landmarks line the road
    else o.mesh.rotation.y = o.spin;
  });
}

// ---------------------------------------------------------------------------
// Living actors — animals that graze + bolt across the road, and pedestrians that
// walk the roadside. Unlike scenery (fixed lateral offset), an actor's lateral
// position `lat` changes over time: that's what makes a deer dash across in front
// of you. Pooled + recycled ahead exactly like scenery so the world stays alive
// without unbounded object growth.
// ---------------------------------------------------------------------------
const ANIMAL_KINDS = {
  deer:  { body: 0x9c6b3f, h: 1.3, len: 1.7, legR: 1.0, antler: true,  grazeOff: [8, 18], flee: 11 },
  cow:   { body: 0xe9e4dc, h: 1.5, len: 2.2, legR: 1.0, horns: true,   grazeOff: [10, 22], flee: 6.5 },
  sheep: { body: 0xe7e2d6, h: 1.0, len: 1.3, legR: 0.8, wool: true,    grazeOff: [9, 20], flee: 7.5 },
  dog:   { body: 0x8a6a44, h: 0.8, len: 1.2, legR: 0.7,                grazeOff: [6, 14], flee: 12 }
};
function makeAnimal(kind) {
  const A = ANIMAL_KINDS[kind], g = new THREE.Group();
  const skin = A.wool ? MAT.matte(A.body) : MAT.matte(A.body);
  const bodyGeo = A.wool ? new THREE.SphereGeometry(A.h * 0.5, 7, 6) : new THREE.BoxGeometry(A.h * 0.62, A.h * 0.55, A.len);
  const body = new THREE.Mesh(bodyGeo, skin);
  body.position.y = A.h * 0.62; body.castShadow = true;
  if (A.wool) body.scale.set(1.25, 1, 1.5);
  g.add(body);
  // head + neck at the front (+Z)
  const head = new THREE.Mesh(new THREE.BoxGeometry(A.h * 0.42, A.h * 0.42, A.h * 0.5), MAT.matte(A.wool ? 0x33312e : A.body));
  head.position.set(0, A.h * (kind === 'deer' ? 0.95 : 0.7), A.len * 0.5 + A.h * 0.1);
  head.castShadow = true; g.add(head);
  if (A.antler) [-1, 1].forEach(sx => {
    const an = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.5, 4), MAT.matte(0x6e5638));
    an.position.set(sx * 0.14, A.h * 1.2, A.len * 0.5); an.rotation.z = sx * 0.4; g.add(an);
  });
  if (A.horns) [-1, 1].forEach(sx => {
    const hn = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.3, 4), MAT.matte(0xcfc6b2));
    hn.position.set(sx * 0.18, A.h * 0.92, A.len * 0.52); hn.rotation.z = sx * 0.9; g.add(hn);
  });
  // 4 legs (front pair / back pair) — stored for the gallop animation
  const legs = [], lw = A.h * 0.1, lh = A.h * 0.55;
  [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([sx, sz]) => {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(lw, lh, lw), MAT.matte(A.wool ? 0x33312e : 0x5b4630));
    leg.position.set(sx * A.h * 0.24, lh * 0.5, sz * A.len * 0.32);
    leg.userData.front = sz > 0; leg.userData.baseY = lh * 0.5; leg.userData.lh = lh;
    g.add(leg); legs.push(leg);
  });
  g.userData.legs = legs;
  return g;
}
const SHIRTS = [0xc0392f, 0x2f63b8, 0x4a8c4a, 0xe8a13a, 0x6a4fb0, 0xd23f7a, 0x3aa6a0];
function makePerson() {
  const g = new THREE.Group();
  const skin = 0xe0b48c, shirt = SHIRTS[Math.floor(Math.random() * SHIRTS.length)], pants = 0x394b63;
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.6, 0.26), MAT.matte(shirt));
  torso.position.y = 1.15; torso.castShadow = true; g.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 7, 6), MAT.matte(skin));
  head.position.y = 1.62; head.castShadow = true; g.add(head);
  const legs = [], arms = [];
  [-1, 1].forEach(sx => {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.7, 0.16), MAT.matte(pants));
    leg.position.set(sx * 0.11, 0.45, 0); leg.userData.baseY = 0.45; g.add(leg); legs.push(leg);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.55, 0.13), MAT.matte(shirt));
    arm.position.set(sx * 0.3, 1.18, 0); g.add(arm); arms.push(arm);
  });
  g.userData.legs = legs; g.userData.arms = arms;
  return g;
}

// --- Oncoming traffic ---------------------------------------------------------
// Pooled low-poly cars driving toward the player in the left lane. Dodge them (near-miss =
// coins) or crash (condition hit). Excluded from Time Trial/Practice to keep those clean.
// Placement/colours use a dedicated PRNG (not Math.random) so traffic never perturbs the
// procedural-scenery RNG (and the deterministic harness).
const TRAFFIC_COLORS = [0xd94f4f, 0x4f7fd9, 0xe0b23a, 0x5fae6a, 0x9a5fd0, 0xd97f3a, 0xdfe4ea];
let trafficGroup = null, trafficPool = [], trafficEnabled = true;
let _trSeed = 0x2c9e1f;
function trRand() { _trSeed ^= _trSeed << 13; _trSeed ^= _trSeed >>> 17; _trSeed ^= _trSeed << 5; _trSeed >>>= 0; return _trSeed / 4294967296; }
function makeTrafficCar(color) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(chamferBox(1.9, 0.7, 4.0, 0.18, 0.04), MAT.paint(color));
  body.position.y = 0.62; body.castShadow = true; g.add(body);
  const cabin = new THREE.Mesh(chamferBox(1.55, 0.55, 2.0, 0.16, 0.04), MAT.glass());
  cabin.position.set(0, 1.15, -0.15); g.add(cabin);
  const wheelGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.32, 12);
  [[-0.95, 1.25], [0.95, 1.25], [-0.95, -1.25], [0.95, -1.25]].forEach(([x, z]) => {
    const w = new THREE.Mesh(wheelGeo, MAT.tire());
    w.rotation.z = Math.PI / 2; w.position.set(x, 0.4, z); g.add(w);
  });
  // monsoon: headlights ignore fog so oncoming cars read through the murk
  const lampMat = selectedSeason === 'monsoon' ? new THREE.MeshBasicMaterial({ color: 0xfff3c0, fog: false }) : MAT.light(0xfff3c0);
  [-0.6, 0.6].forEach(x => { const l = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), lampMat); l.position.set(x, 0.7, -2.02); g.add(l); });
  return g;
}
function buildTraffic() {
  if (trafficGroup) { scene.remove(trafficGroup); disposeTree(trafficGroup); }
  trafficGroup = new THREE.Group(); scene.add(trafficGroup); trafficPool = [];
  if (!trafficEnabled || State.mode === 'timetrial' || State.mode === 'practice') return;
  const q = Settings.quality;
  const N = q === 'low' ? 0 : (q === 'high' ? 5 : 3);
  if (!N) return;
  _trSeed = 0x2c9e1f;
  for (let i = 0; i < N; i++) {
    const mesh = makeTrafficCar(TRAFFIC_COLORS[i % TRAFFIC_COLORS.length]);
    trafficGroup.add(mesh);
    trafficPool.push({ mesh, s: 90 + i * (SCENERY_SPAN / N) + trRand() * 40, speed: 15 + trRand() * 5, credited: false });
  }
}
const NEAR_MISS_D2 = 18;   // squared metres (~4.2 m): outer near-miss ring around a traffic car (crash ring is 9)
function updateTraffic(dt) {
  if (!trafficPool.length) return;
  // Oncoming sits near the LEFT edge, so a centred driver passes safely — only straying into
  // the oncoming lane risks a near-miss (reward) or crash (penalty). Keeps autodrive clean.
  const lat = -(ROAD_WIDTH / 2 - 1.6);
  for (let i = 0; i < trafficPool.length; i++) {
    const o = trafficPool[i];
    o.s -= o.speed * dt;                                 // travels toward the player
    if (o.s < State.s - 30) { o.s = State.s + SCENERY_SPAN * (0.5 + trRand() * 0.5); o.credited = false; o.speed = 15 + trRand() * 5; }
    const sp = samplePath(o.s, _sp);
    const wx = sp.x + sp.nx * lat, wz = sp.z + sp.nz * lat;
    o.mesh.position.set(wx, sp.y, wz);
    o.mesh.rotation.y = Math.atan2(-sp.hx, -sp.hz);      // face the way it travels (toward player)
    o.wx = wx; o.wz = wz;
    // only interact when the player is moving AND has drifted toward the oncoming lane — a
    // driver holding the centre/right lane (or sitting still) passes safely.
    const pLat = State.lateral || 0;
    if (pLat > -1.0 || Math.abs(State.speed) < 4 || isAmbientMode()) continue;   // screensaver: traffic is scenery
    const dx = State.carX - wx, dz = State.carZ - wz, d2 = dx * dx + dz * dz;
    if (d2 < 9) {                                        // ~3 m: collision
      const d = Math.sqrt(d2) || 0.01, push = 3 - d;
      State.carX += (dx / d) * push; State.carZ += (dz / d) * push;
      State.speed *= 0.5; shakeCamera(0.4, 'roll');
      if (typeof playSmash === 'function') playSmash('rock');
      if (State.mode === 'challenge') damageVehicle(10);
      o.credited = true;
    } else if (!o.credited && !isCalmMode() && d2 < NEAR_MISS_D2 && (Math.abs(State.speed) + o.speed) > 28) {   // near-miss at speed
      o.credited = true; addCoins(15); State.nearMisses++;
      if (actorMsgCool <= 0) { showToast('🚗 Close pass!', '+15 — near miss'); actorMsgCool = 2.2; }
    }
  }
}

// Time-Trial finish gate — a visible checkered arch at the finish arc-length, so there's a
// real thing to race toward (the minimap already plots it; now the world shows it too).
let finishGate = null;
function buildFinishGate() {
  if (finishGate) { scene.remove(finishGate); disposeTree(finishGate); finishGate = null; }
  if (State.mode !== 'timetrial' || typeof TT_DIST === 'undefined') return;
  const sp = samplePath(TT_DIST);
  const g = new THREE.Group();
  const hw = ROAD_WIDTH / 2 + 1.2, postH = 6;
  const postGeo = new THREE.BoxGeometry(0.6, postH, 0.6);
  [-1, 1].forEach(side => {
    const p = new THREE.Mesh(postGeo, MAT.paint(0xdadfe6));
    p.position.set(sp.x + sp.nx * hw * side, sp.y + postH / 2, sp.z + sp.nz * hw * side);
    p.castShadow = true; g.add(p);
  });
  const beam = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 1.1, 0.4), makeCheckerMat());
  beam.position.set(sp.x, sp.y + postH, sp.z);
  beam.rotation.y = Math.atan2(sp.nx, sp.nz);
  g.add(beam);
  const label = makeLabelSprite('🏁 FINISH');
  if (label) { label.position.set(sp.x, sp.y + postH + 1.4, sp.z); label.scale.set(6, 1.5, 1); g.add(label); }
  finishGate = g; scene.add(g);
}
function makeCheckerMat() {
  if (typeof document === 'undefined') return MAT.paint(0xffffff);
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  if (g.fillRect) { for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = ((x + y) % 2) ? '#1b2027' : '#f2f4f7'; g.fillRect(x * 8, y * 8, 8, 8); } }
  const tex = new THREE.CanvasTexture(c);
  return new THREE.MeshBasicMaterial({ map: tex });
}

function buildActors() {
  if (actorGroup) { scene.remove(actorGroup); disposeTree(actorGroup); }
  actorGroup = new THREE.Group();
  scene.add(actorGroup);
  actorPool = [];
  const q = Settings.quality;
  const animalN = q === 'low' ? 8 : (q === 'high' ? 20 : 14);
  const peopleN = q === 'low' ? 6 : (q === 'high' ? 18 : 12);
  const animalKinds = Object.keys(ANIMAL_KINDS);
  const total = animalN + peopleN;
  for (let i = 0; i < total; i++) {
    const isAnimal = i < animalN;
    const kind = isAnimal ? animalKinds[i % animalKinds.length] : 'pedestrian';
    const mesh = isAnimal ? makeAnimal(kind) : makePerson();
    actorGroup.add(mesh);
    const side = (i % 2 === 0) ? 1 : -1;
    const A = isAnimal ? ANIMAL_KINDS[kind] : null;
    const homeOff = isAnimal ? (A.grazeOff[0] + Math.random() * (A.grazeOff[1] - A.grazeOff[0]))
                             : (ROAD_WIDTH / 2 + 2.5 + Math.random() * 5);   // people on the verge
    actorPool.push({
      mesh, kind, isAnimal,
      s: (i / total) * SCENERY_SPAN + Math.random() * 8,
      side, lat: side * homeOff, homeOff,
      state: 'idle', phase: Math.random() * Math.PI * 2, t: 0,
      cr: isAnimal ? (A.len * 0.35 + 0.4) : 0.5,
      crossSpeed: isAnimal ? A.flee : 1.1,
      target: 0, credited: false, hop: 0,
      walkDir: Math.random() > 0.5 ? 1 : -1
    });
  }
}

// Stylized impact burst — round soft particles (a radial-gradient sprite, not raw square
// points). Per-particle colour via vertexColors: red only when Settings.gore is on, else a
// white/pale "poof" so pedestrian hits read as a cartoon puff, not gore. Also reused as the
// off-road dust kick and the unlock-celebration confetti.
let bloodSys = null, bloodData = null, dotTex = null;
const BLOOD_MAX = 220;
// Dedicated PRNG for particle VFX so cosmetic bursts never draw from Math.random — keeps
// physics/procedural placement (and the deterministic test harness) independent of VFX.
let _vfxSeed = 0x1a2b3c4d >>> 0;
function vfxRand() { _vfxSeed ^= _vfxSeed << 13; _vfxSeed ^= _vfxSeed >>> 17; _vfxSeed ^= _vfxSeed << 5; _vfxSeed >>>= 0; return _vfxSeed / 4294967296; }
function makeDotTexture() {
  if (dotTex) return dotTex;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.beginPath(); g.arc(16, 16, 16, 0, Math.PI * 2); g.fill();
  dotTex = new THREE.CanvasTexture(c);
  return dotTex;
}
function buildBlood() {
  if (bloodSys) { scene.remove(bloodSys); bloodSys = null; }
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(BLOOD_MAX * 3);
  const col = new Float32Array(BLOOD_MAX * 3);
  for (let i = 0; i < BLOOD_MAX; i++) pos[i * 3 + 1] = -1000;   // park offscreen
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size: 0.6, map: makeDotTexture(), vertexColors: true,
    transparent: true, opacity: 0.95, depthWrite: false, alphaTest: 0.04, sizeAttenuation: true });
  bloodSys = new THREE.Points(geo, mat); bloodSys.frustumCulled = false; scene.add(bloodSys);
  bloodData = { vx: new Float32Array(BLOOD_MAX), vy: new Float32Array(BLOOD_MAX), vz: new Float32Array(BLOOD_MAX), life: new Float32Array(BLOOD_MAX), head: 0 };
}
// style: 'red' (gore), 'poof' (white), 'dust' (tan), 'confetti' (multi). rgb overrides.
function spawnBlood(x, y, z, n, style) {
  if (!bloodData) return;
  const pos = bloodSys.geometry.attributes.position.array;
  const col = bloodSys.geometry.attributes.color.array;
  for (let k = 0; k < (n || 14); k++) {
    const i = bloodData.head; bloodData.head = (bloodData.head + 1) % BLOOD_MAX;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    const a = vfxRand() * Math.PI * 2, sp = 2 + vfxRand() * 5.5;
    bloodData.vx[i] = Math.cos(a) * sp; bloodData.vy[i] = 3 + vfxRand() * 4.5; bloodData.vz[i] = Math.sin(a) * sp;
    bloodData.life[i] = 0.6 + vfxRand() * 0.5;
    let r, gc, b;
    if (style === 'red')            { r = 0.70 + vfxRand() * 0.25; gc = 0.06; b = 0.09; }
    else if (style === 'dust')      { r = 0.62; gc = 0.56; b = 0.44; bloodData.vy[i] *= 0.45; }
    else if (style === 'confetti')  { const h = vfxRand(); const cc = new THREE.Color().setHSL(h, 0.85, 0.6); r = cc.r; gc = cc.g; b = cc.b; bloodData.vy[i] += 3; }
    else                            { r = 1; gc = 1; b = 1; }   // 'poof'
    col[i * 3] = r; col[i * 3 + 1] = gc; col[i * 3 + 2] = b;
  }
  bloodSys.geometry.attributes.position.needsUpdate = true;
  bloodSys.geometry.attributes.color.needsUpdate = true;
}
function updateBlood(dt) {
  if (!bloodData) return;
  const pos = bloodSys.geometry.attributes.position.array; let any = false;
  for (let i = 0; i < BLOOD_MAX; i++) {
    if (bloodData.life[i] <= 0) continue; any = true;
    bloodData.life[i] -= dt; bloodData.vy[i] -= 15 * dt;
    pos[i * 3] += bloodData.vx[i] * dt; pos[i * 3 + 1] += bloodData.vy[i] * dt; pos[i * 3 + 2] += bloodData.vz[i] * dt;
    if (bloodData.life[i] <= 0 || pos[i * 3 + 1] < 0) { pos[i * 3 + 1] = -1000; bloodData.life[i] = 0; }
  }
  if (any) bloodSys.geometry.attributes.position.needsUpdate = true;
}

// near-miss credit + spook fan-out live here so update() stays readable
let actorMsgCool = 0;
function updateActors(dt) {
  if (!actorPool.length) return;
  if (actorMsgCool > 0) actorMsgCool -= dt;
  const carAhead = State.s;                       // car's arc-length
  for (let i = 0; i < actorPool.length; i++) {
    const o = actorPool[i];
    o.t += dt; o.phase += dt;
    if (o.broken) {                       // hit: crumple over, sink + fade, then respawn ahead intact
      o.breakT += dt;
      const k = Math.min(1, o.breakT * 2.0);
      o.mesh.position.set(o.wx, (o.wy || 0) - k * 0.5, o.wz);
      o.mesh.rotation.set(k * 1.7, o.mesh.rotation.y, k * 0.6);
      o.mesh.scale.setScalar(Math.max(0.15, 1 - 0.5 * k));
      if (o.breakT > 1.5) {
        o.s += SCENERY_SPAN; o.broken = false; o.breakT = 0;
        o.side = Math.random() > 0.5 ? 1 : -1; o.lat = o.side * o.homeOff;
        o.state = 'idle'; o.credited = false; o.hop = 0;
        o.mesh.scale.setScalar(1); o.mesh.rotation.set(0, 0, 0);
      }
      continue;
    }
    // recycle behind → ahead, reset to a calm roadside graze/walk
    if (o.s < State.s - 40) {
      o.s += SCENERY_SPAN;
      o.side = Math.random() > 0.5 ? 1 : -1;
      o.lat = o.side * o.homeOff; o.state = 'idle'; o.credited = false; o.hop = 0;
    }
    const sp = samplePath(o.s, _sp);
    const aheadGap = o.s - carAhead;              // >0 means actor is in front of the car
    const dxC = State.carX - (sp.x + sp.nx * o.lat);
    const dzC = State.carZ - (sp.z + sp.nz * o.lat);
    const distCar = Math.sqrt(dxC * dxC + dzC * dzC);

    if (o.isAnimal) {
      // FSM: idle/graze → flee (bolt across to the far side) → idle again
      if (o.state === 'idle' || o.state === 'graze') {
        // spook when the car is close, ahead, and moving with some pace
        if (aheadGap > -4 && aheadGap < 34 && distCar < 30 && Math.abs(State.speed) > 6 && !isAmbientMode() && !(State.mode === 'zen' && State.autodrive)) {
          o.state = 'flee';
          // Most animals run AWAY from the road; about one in four panics across it. (Every animal
          // crossing made the road a constant stampede and near-miss bonuses a free coin tap.)
          // Pure function of the actor + stretch of road, so it needs no RNG.
          const crosses = (i * 7 + Math.floor(o.s / 60)) % 4 === 0;
          o.target = crosses ? -Math.sign(o.lat || 1) * (o.homeOff * 0.9 + 4)   // dash to the opposite verge
                             : Math.sign(o.lat || 1) * (Math.abs(o.lat) + 9);   // bolt further into the field
          o.credited = false;
        } else {
          o.lat += (o.side * o.homeOff - o.lat) * Math.min(1, dt * 2);  // ease home
        }
      } else if (o.state === 'flee') {
        const dir = Math.sign(o.target - o.lat) || 1;
        o.lat += dir * o.crossSpeed * dt;
        // near-miss reward: bolting across, close in front, but you didn't clobber it
        if (!o.credited && !isCalmMode() && Math.abs(o.lat) < ROAD_WIDTH / 2 + 1 && distCar > o.cr + CAR_R && distCar < 5.5 && Math.abs(State.speed) > 11) {
          o.credited = true; addCoins(8); State.nearMisses++;
          if (actorMsgCool <= 0) { showToast('🦌 Close one!', '+8 — near miss'); actorMsgCool = 2.2; }
        }
        if ((dir > 0 && o.lat >= o.target) || (dir < 0 && o.lat <= o.target)) {
          o.state = 'graze'; o.side = Math.sign(o.lat) || 1; o.homeOff = Math.abs(o.lat);
        }
      }
    } else {
      // pedestrian: stroll along the verge; flinch back a step if the car barrels close
      if (distCar < 7 && aheadGap > -3 && aheadGap < 18) {
        o.lat += (o.side * (o.homeOff + 2.5) - o.lat) * Math.min(1, dt * 4);  // step away from road
      } else {
        o.lat += (o.side * o.homeOff - o.lat) * Math.min(1, dt * 2);
        o.s += o.walkDir * 1.0 * dt;             // amble along the route
      }
    }

    // place on terrain + face travel direction
    const wx = sp.x + sp.nx * o.lat, wz = sp.z + sp.nz * o.lat;
    const wy = heightFromPath(sp.y, o.lat, wx, wz, o.s);
    o.wx = wx; o.wz = wz; o.wy = wy;
    // contact: at speed the car ploughs through — the figure crumples with an impact
    // burst (red only if gore is enabled, else a stylized white poof); a crawl shoves aside.
    if (o.cr && !o.broken) {
      const dd = dxC * dxC + dzC * dzC, minD = o.cr + CAR_R;
      if (dd < minD * minD && dd > 1e-4) {
        if (Math.abs(State.speed) > 7) {
          o.broken = true; o.breakT = 0;
          spawnBlood(wx, wy + (o.isAnimal ? 0.6 : 1.0), wz, o.isAnimal ? 18 : 14, Settings.gore ? 'red' : 'poof');
          State.speed *= 0.9; shakeCamera(0.3, 'roll');
          if (typeof playSmash === 'function') playSmash('bush');
        } else {
          const d = Math.sqrt(dd), push = minD - d;
          State.carX += (dxC / d) * push; State.carZ += (dzC / d) * push; State.speed *= 0.9;
        }
      }
    }
    if (o.hop > 0) o.hop = Math.max(0, o.hop - dt * 1.6);
    o.mesh.position.set(wx, wy + (o.hop > 0 ? Math.sin((0.5 - o.hop) * Math.PI / 0.5) * 0.6 : 0), wz);

    // heading: face the way it's moving (across the road when fleeing, else along it)
    let hx, hz;
    if (o.isAnimal && o.state === 'flee') { const dir = Math.sign(o.target - o.lat) || 1; hx = sp.nx * dir; hz = sp.nz * dir; }
    else { hx = sp.hx; hz = sp.hz; if (!o.isAnimal) { hx *= o.walkDir; hz *= o.walkDir; } }
    o.mesh.rotation.y = Math.atan2(hx, hz);

    // limb animation: gait speed scales with how fast it's moving
    const legs = o.mesh.userData.legs;
    if (legs) {
      const moving = (o.isAnimal ? (o.state === 'flee') : (distCar >= 7 || aheadGap <= -3 || aheadGap >= 18));
      const sw = moving ? Math.sin(o.phase * (o.isAnimal ? 14 : 7)) : Math.sin(o.phase * 1.5) * 0.12;
      legs.forEach((leg, li) => {
        const ph = (li % 2 === 0) ? sw : -sw;
        leg.rotation.x = ph * (o.isAnimal ? 0.9 : 0.7);
      });
      const arms = o.mesh.userData.arms;
      if (arms) arms.forEach((arm, ai) => { arm.rotation.x = ((ai % 2 === 0) ? -sw : sw) * 0.7; });
    }
  }
}

// Collisions: above the vehicle's smashMs the car PLOWS THROUGH breakable objects (they topple,
// with a smash sound + small speed loss); below that, or vs solid rocks, it's a soft
// push-out (slide around, no wall). CAR_R is the car's collision radius.
const CAR_R = 1.4;
let smashCooldown = 0;
let dmgCool = 0;               // debounce condition damage so a wall-scrape doesn't drain instantly
function resolveCollisions(dt) {
  if (smashCooldown > 0) smashCooldown -= dt;
  if (dmgCool > 0) dmgCool -= dt;
  const V = VEHICLES[selectedVehicle];
  const fast = Math.abs(State.speed) > V.smashMs;
  let bumped = false;
  for (let i = 0; i < sceneryPool.length; i++) {
    const o = sceneryPool[i];
    if (!o.cr || o.broken || o.hidden || o.wx === undefined) continue;
    const dx = State.carX - o.wx, dz = State.carZ - o.wz;
    const minD = o.cr + CAR_R;
    const d2 = dx * dx + dz * dz;
    if (d2 < minD * minD && d2 > 1e-4) {
      if (fast && o.breakable) {
        o.broken = true; o.breakT = 0;          // smash through it
        State.speed *= 0.92;
        addCoins(V.smashCoins);                  // reward for demolition (per vehicle)
        State.smashCount++;
        if (smashCooldown <= 0) { playSmash(o.kind); shakeCamera(0.35, 'roll'); smashCooldown = 0.12; }
      } else {
        const preHit = Math.abs(State.speed);
        const d = Math.sqrt(d2);                 // soft push-out (immovable: rock/building/rail)
        const push = minD - d;
        State.carX += (dx / d) * push;
        State.carZ += (dz / d) * push;
        State.speed *= 0.86;
        bumped = true;
        // Challenge stakes: slamming an immovable object at speed dents the vehicle.
        if (State.mode === 'challenge' && preHit > 9 && dmgCool <= 0) {
          dmgCool = 0.8;   // debounce so continuous scraping drains gradually, not instantly
          damageVehicle(5 + Math.min(7, (preHit - 9) * 0.6));
        }
      }
    }
  }
  if (bumped && Math.abs(State.speed) > 10) shakeCamera(0.1);

  // road-surface hazards + launch ramps (cr = 0, so handled apart from collisions).
  // gripMod feeds next frame's grip calc; drag/launch apply now.
  let gm = 1;
  for (let i = 0; i < sceneryPool.length; i++) {
    const o = sceneryPool[i];
    if (!o.hazard || o.hidden || o.wx === undefined) continue;
    const dx = State.carX - o.wx, dz = State.carZ - o.wz;
    const inside = (dx * dx + dz * dz) < o.hr * o.hr;
    if (inside) {
      if (o.hazard === 'oil') gm = Math.min(gm, 0.16);                 // slick → the back steps out
      else if (o.hazard === 'mud') { gm = Math.min(gm, 0.62); State.speed *= (1 - dt * 1.3); }  // grip + heavy drag
      else if (o.hazard === 'puddle') {
        gm = Math.min(gm, 0.82); State.speed *= (1 - dt * 0.55);
        if (!o._wet) { o._wet = true; playSplash(); } triggerSplash(State.carX, State.carZ);
      } else if (o.hazard === 'ramp') {
        if (Math.abs(State.speed) > 11 && State.jumpY < 0.3 && !o._launched) {
          State.vy = Math.min(18, 6 + Math.abs(State.speed) * 0.55); o._launched = true;   // big air
        }
      }
    } else {
      if (o.hazard === 'puddle') o._wet = false;
      if (o.hazard === 'ramp') o._launched = false;
    }
  }
  State.gripMod = gm;
}

// ---------------------------------------------------------------------------
// Game loop
// ---------------------------------------------------------------------------
function update(dt) {
  const V = VEHICLES[selectedVehicle];
  const maxMs = V.maxSpeed / 3.6;

  // 3-2-1-GO start: while counting, skip all physics (car sits still) and hold the clock at
  // zero, then flash "GO!". Keys are left untouched, so a throttle held through the countdown
  // launches cleanly at GO. Only challenge/time-trial arm it (countdown stays 0 otherwise).
  if (State.countdown > -0.9) {
    State.countdown -= dt;
    showCountdown(State.countdown);
    if (State.countdown > 0) {
      State.runStart = clock.elapsedTime;   // timer/ghost start from GO, not from now
      if (vehicleGroup) updateCamera(dt, 0);
      updateHUD();
      return;
    }
  }

  maybeRebase();                        // floating origin: keep the car near 0,0 on endless drives
  if (State.mode === 'live') updateLivePacer(dt);

  // --- autodrive: hands-off cruising (Zen Drive). User input overrides it. ---
  const userThrottle = keys.up || keys.down || keys.brake;
  const userSteer = keys.left || keys.right;
  const autoOn = State.autodrive;

  // --- throttle / brake / reverse ---
  // analog mobile pad scales torque by how far it's pushed; keyboard/gamepad = full (1)
  const thrScale = State.touchThrottle != null ? Math.min(1, Math.abs(State.touchThrottle)) : 1;
  // engine torque tapers as you approach top speed (feels punchy off the line)
  State.autoBrake = false;                                  // autodrive shedding speed (brake lamps)
  if (keys.brake) {
    const dec = V.brake || 60; // per-vehicle stopping power (bike bites hardest, rig least)
    if (State.speed > 0) State.speed = Math.max(0, State.speed - dec * dt);
    else if (State.speed < 0) State.speed = Math.min(0, State.speed + dec * dt);
    State.launchT = 0;
  } else if (keys.up) {
    // Launch control: brief full-torque window off the line, then the taper eases in so
    // the top end is still earned (was a flat 0.85 taper — felt gutless from a standstill).
    State.launchT = Math.min(0.35, State.launchT + dt);
    const launch = 1 - State.launchT / 0.35;                 // 1 → 0 over the first 0.35s
    const taper = (0.6 - 0.45 * launch) * Math.max(0, State.speed) / maxMs;
    const torque = V.accel * (1 - taper) * thrScale;
    State.speed += torque * dt;
  } else if (keys.down) {
    State.launchT = 0;
    // brake first if moving forward, otherwise accelerate in reverse (now punchier)
    if (State.speed > 0.5) State.speed -= V.accel * 1.3 * thrScale * dt;
    else State.speed -= V.accel * 0.75 * thrScale * dt;
  } else if (autoOn && !userThrottle) {
    // ease toward a relaxed cruise (~62% of top speed; ambient modes cruise slower / pace live)
    // …capped by the bends coming up, so tight (Winding) roads are taken at a speed that holds the lane
    const cruise = Math.min(ambientCruise(maxMs), autoCurveLimit(State.s, State.speed));
    State.autoBrake = cruise < State.speed - 2;
    State.speed += (cruise - State.speed) * Math.min(1, dt * (cruise < State.speed ? 1.6 : 0.6));
  } else {
    // coast: rolling + aero drag (stronger at speed)
    const drag = (4 + Math.abs(State.speed) * 0.18) * dt;
    if (State.speed > 0) State.speed = Math.max(0, State.speed - drag);
    else if (State.speed < 0) State.speed = Math.min(0, State.speed + drag);
    State.launchT = 0;   // lifting off re-arms the next standstill launch
  }
  if (keys.drift && State.speed > 0) State.speed *= (1 - dt * 0.5);   // handbrake bleeds speed
  State.speed = Math.max(-maxMs * 0.28, Math.min(maxMs, State.speed));

  // --- steering → free-roam heading (you can turn and drive anywhere) ---
  const absSpeed = Math.abs(State.speed);
  const speedFactor = Math.min(1, absSpeed / 9);
  if (autoOn && !userSteer) {
    // hands-off: ease the heading toward the road's tangent, nudged to rejoin it
    const info = nearestPathInfo(State.carX, State.carZ);
    // bias the target heading back toward the centerline (independent of STEER_DIR)
    const tgt = Math.atan2(info.hx, info.hz) + info.lateral * 0.02;
    let dAng = ((tgt - State.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    State.heading += dAng * Math.min(1, dt * 1.3);
    // feed-forward the road's own yaw rate so the easing above only corrects the residual error
    // (on its own it lags the tangent and runs wide on tight bends)
    // sampled a touch ahead: the velocity vector trails the heading (grip model), so lead the bend
    State.heading += curvatureAt(State.s + State.speed * 0.3) * State.speed * dt;
    State.steer += (0 - State.steer) * Math.min(1, dt * 6);
  } else {
    // analog joystick steers proportionally; keyboard/gamepad fall back to ±1
    const steerInput = State.touchSteer != null ? State.touchSteer : ((keys.left ? 1 : 0) - (keys.right ? 1 : 0));
    const returnRate = Math.abs(steerInput) < 0.01 ? 9 : 7;
    State.steer += (steerInput - State.steer) * Math.min(1, dt * returnRate);
    // Authority reaches full by ~3.5 m/s instead of 7 (tight turns/donuts come alive once
    // rolling) but is still 0 at a true standstill (no tank-pivot). High-speed bleed is
    // gentler too (was 0.42 → felt mushy up top; 0.2 keeps it carveable).
    const lowAuth = Math.min(1, absSpeed / 3.5);
    const highAuth = 1 - 0.2 * Math.min(1, absSpeed / maxMs);
    const turnAuth = V.turn * V.grip * lowAuth * highAuth;
    State.heading += State.steer * turnAuth * dt * Math.sign(State.speed || 1) * STEER_DIR;
  }

  // --- advance with grip/drift: velocity vector lags the heading by a grip factor ---
  const dir = { x: Math.sin(State.heading), z: Math.cos(State.heading) };
  const desVx = dir.x * State.speed, desVz = dir.z * State.speed;   // forward intent
  // grip = how fast velocity realigns to heading. Lower when handbraking, braking
  // hard, or steering hard at speed → the back slides (drift).
  const fastTurn = Math.abs(State.steer) * Math.min(1, absSpeed / maxMs);
  const grip = V.grip * (State.gripMod || 1) * (SEASONS[selectedSeason].roadGrip || 1) * (keys.drift ? 0.14 : (keys.brake ? 0.5 : 1)) * (1 - 0.34 * fastTurn);
  const gl = Math.min(1, grip * 3.2 * dt);
  State.vx += (desVx - State.vx) * gl;
  State.vz += (desVz - State.vz) * gl;
  State.carX += State.vx * dt;
  State.carZ += State.vz * dt;
  // slip angle drives skid-sound + extra body lean while drifting
  State.slip = Math.abs(State.vx * dir.z - State.vz * dir.x) / (Math.abs(State.speed) + 4);
  const fwdProgress = (State.vx * dir.x + State.vz * dir.z) * dt;
  State.distance += Math.max(0, fwdProgress);
  // +1 coin per 50 m travelled
  // (Zen: full rate only while the player drives; autodrive cruising earns a reduced share)
  if (State.distance - State._lastCoinD >= 50) {
    const zenAuto = State.mode === 'zen' && autoOn && !userThrottle;
    addCoins(Math.floor((State.distance - State._lastCoinD) / 50) * (zenAuto ? ZEN_AUTODRIVE_COIN_RATE : 1));
    State._lastCoinD = State.distance;
  }

  // --- drift reward: sustained sideways slip at speed banks distance → coins ---
  if (State.slip > 0.35 && absSpeed > 8) {
    State.driftDist += absSpeed * dt;
    if (State.driftDist - State._driftReward >= 50) {
      State._driftReward = State.driftDist;
      addCoins(10);
      showToast('🌀 Drift! +10', Math.round(State.driftDist) + ' m banked');
    }
  } else if (State.slip < 0.15) {
    State.driftDist = State._driftReward = 0;   // chain breaks when grip recovers
  }

  // road keeps generating ahead of wherever the car projects onto it; off-road
  // is true terrain you can roam (just slower), not a bounded side-offset.
  resolveCollisions(dt);                // smash-through (fast) or soft push-out (slow)
  resolveLayoutCollisions();            // houses, barns, lamps, billboards: soft push-out

  const proj = nearestPathInfo(State.carX, State.carZ);
  State.s = proj.s;
  State.lateral = proj.lateral;   // signed offset from centerline (negative = oncoming side)
  pathMaintain(State.s);
  State.offRoad = proj.d > ROAD_WIDTH / 2;
  vergeCollide(proj);                   // stone walls (break/bump) + tree-line trunks
  if (State.offRoad && absSpeed > 5) {
    const terrainDrag = selectedSeason === 'winter' ? 0.22 : (selectedSeason === 'desert' ? 0.2 : 0.14);
    State.speed *= (1 - dt * terrainDrag);
    if (absSpeed > 14) shakeCamera(0.05);
    // dust kick-up off the rear wheels sells the speed / surface change
    if (absSpeed > 8.3 && Settings.quality !== 'low' && typeof spawnBlood === 'function') {
      State._dustCool = (State._dustCool || 0) - dt;
      if (State._dustCool <= 0) {
        State._dustCool = 0.04;
        const rx = State.carX - Math.sin(State.heading) * (V.len + 0.6);
        const rz = State.carZ - Math.cos(State.heading) * (V.len + 0.6);
        spawnBlood(rx, vehicleGroup.position.y + 0.12, rz, 1, 'dust');
      }
    }
  }

  // --- jump / vertical physics ---
  if (State.vy !== 0 || State.jumpY > 0) {
    State.jumpY += State.vy * dt;
    State.vy -= 34 * dt; // gravity
    if (State.jumpY <= 0) {
      State.jumpY = 0;
      if (State.airborne) {                 // touchdown: compress the suspension + sproing
        State.airborne = false;
        State.suspComp = -0.45; State.suspVel = 0;
        shakeCamera(0.35); playLanding();
      }
      State.vy = 0;
    }
  }
  // big air takes a real launch — only tall jumps count
  State.airborne = State.jumpY > 1.4;

  // --- mission checks (continuous; Challenge Run only) ---
  const kmh = Math.abs(State.speed) * 3.6;
  if (State.mode === 'challenge') {
    if (kmh >= missionKmh('speed80')) Missions.complete('speed80');
    if (kmh >= missionKmh('speed120')) Missions.complete('speed120');
    // hold 70+ (vehicle-scaled) for a sustained 8s
    if (kmh >= missionKmh('hold70')) { State.hold70 += dt; if (State.hold70 >= 8) Missions.complete('hold70'); }
    else State.hold70 = 0;
    updateMissionProgress();
    // big air: must clear a genuine height off a ramp
    if (State.jumpY > 2.4 && !State.falling) Missions.complete('jump');
    // emergency stop: reached 80+ km/h, then braked to a standstill with Space
    if (kmh > 80) State.wasMoving = true;
    if (State.wasMoving && keys.brake && Math.abs(State.speed) < 0.4) {
      Missions.complete('stop');
      State.wasMoving = false;
    }
    // reverse distance — now a longer 40 m
    if (State.speed < -0.2) { State.reverseDist += -State.speed * dt; if (State.reverseDist >= 40) Missions.complete('reverse'); }
    // --- additional pooled-mission checks ---
    if (kmh >= missionKmh('speed150')) Missions.complete('speed150');
    if (kmh >= missionKmh('hold100')) { State.hold100 += dt; if (State.hold100 >= 6) Missions.complete('hold100'); } else State.hold100 = 0;
    if (State.smashCount >= 5) Missions.complete('smash5');
    if (State.smashCount >= 8) Missions.complete('smash8');
    if (State.driftDist >= 150) Missions.complete('drift150');
    if (State.nearMisses >= 3) Missions.complete('nearmiss3');
    if (State.offRoad) State.offRoadDist += (kmh / 3.6) * dt;
    if (State.offRoadDist >= 400) Missions.complete('offroad400');
    if (State.distance >= 3000) Missions.complete('dist3k');
    if (Progress.coins - (State._coinsStart || 0) >= 250) Missions.complete('coins250');
    if (State.airborne && !State._wasAir && !State.falling) State.jumpCount++;
    State._wasAir = State.airborne;
    if (State.jumpCount >= 2) Missions.complete('bigair2');
  }

  // --- place the car, conforming to the ground slope, with sprung suspension ---
  const L = V.len;
  const cy = heightAt(State.carX, State.carZ);
  const fy = heightAt(State.carX + dir.x * L, State.carZ + dir.z * L);
  const ry = heightAt(State.carX - dir.x * L, State.carZ - dir.z * L);
  const baseY = Math.max(cy, (fy + ry) / 2);          // never dip below a crest
  // Driving off a bridge deck: the ground under the car drops several metres in one frame.
  // Turn that into a fall under gravity rather than a snap down to the river bed. It is not
  // a jump, so it earns no big-air credit (State.falling).
  const drop = State._baseY === undefined ? 0 : State._baseY - baseY;
  if (drop > 1.2 && riverCut(State.s, 0, true) > 0) { State.jumpY += drop; State.falling = true; }
  else if (State.jumpY === 0) State.falling = false;
  State._baseY = baseY;
  seaDrive(cy, dt);                                   // coast: wading drags + sprays
  riverDrive(cy, dt);                                 // fording a river does the same (js/water.js)
  updateCarLights(dt);

  // weight transfer: nose lifts under power, dives under braking
  const accelLong = (State.speed - State.prevSpeed) / Math.max(dt, 1e-3);
  State.prevSpeed = State.speed;
  const dive = Math.max(-0.06, Math.min(0.06, -accelLong * 0.011));
  const slopePitch = Math.atan2(ry - fy, 2 * L);
  const pitchTarget = State.airborne ? -State.vy * 0.02 : slopePitch + dive;
  State.pitchS += (pitchTarget - State.pitchS) * Math.min(1, dt * 7);
  // body roll: leans outward as you turn (heavier vehicles lean more)
  const rollTarget = State.steer * speedFactor * 0.13 * Math.min(1.4, V.mass);
  State.rollS += (rollTarget - State.rollS) * Math.min(1, dt * 7);
  // vertical suspension spring (settles bumps, compresses+rebounds on landing) —
  // per-vehicle: truck stiff & well-damped, chopper soft & floppy, car balanced
  State.suspVel += (-State.suspComp) * (V.suspK || 90) * dt - State.suspVel * (V.suspD || 13) * dt;
  State.suspComp += State.suspVel * dt;
  const bounce = Math.sin(clock.elapsedTime * 8) * 0.012 * speedFactor;

  vehicleGroup.position.set(State.carX, baseY + State.jumpY + bounce + State.suspComp, State.carZ);
  vehicleGroup.rotation.set(State.pitchS, State.heading, State.rollS);

  // spin wheels
  const wheelSpin = State.speed * dt / (VEHICLES[selectedVehicle].wheel.r);
  vehicleWheels.forEach((wg, idx) => {
    wg.children[0].rotation.x -= wheelSpin;
    wg.children[1].rotation.x -= wheelSpin;
    // steer front wheels
    const isFront = wg.position.z > 0.5;
    if (isFront) wg.rotation.y = State.steer * 0.4;
  });
  // loaded-model (GLB) wheels: roll about their local axle on top of the rest pose
  if (glbWheels.length) {
    const spin = State.speed * dt / 0.4;
    glbWheels.forEach(w => { w.node.rotation.x = w.baseX - (w.spin = (w.spin || 0) + spin); });
  }

  updateTerrain(false);
  updateRoadRibbon();
  updateBridges();
  updateScenery(dt);
  updateLayout(dt);
  updateDayNight(dt);
  updateActors(dt);
  updateTraffic(dt);
  updateBlood(dt);
  if (!isCalmMode()) updateInteractables(dt);      // zen + screensavers: no mission props on the road
  updateSplash(dt);
  updateParticles(dt);
  updateFx(dt);
  updateCamera(dt, speedFactor);
  updateAudio(dt, maxMs);
  updateTimeTrial(dt);
  updateTutorial(dt);
  updateAmbient(dt);
  if (updateHUD(dt)) drawMinimap();
}

const _camTarget = new THREE.Vector3(), _camLook = new THREE.Vector3();
function updateCamera(dt, speedFactor) {
  if (isAmbientMode() && updateDirector(dt)) return;   // cinematic shot director owns the camera
  const v = vehicleGroup.position;
  const hx = Math.sin(State.heading), hz = Math.cos(State.heading);  // car forward
  let dist, height, lerp;
  // chase: low and close enough that the car reads and the horizon sits near mid-frame (the old
  // 12 m back / 5 m up framing filled half the screen with asphalt)
  if (State.camMode === 0) { dist = 7.8; height = 2.8 + speedFactor * 0.4; lerp = 4; }
  else if (State.camMode === 1) { dist = 7.5; height = 3.3; lerp = 6; }                    // close
  else { dist = -2.4; height = 2.2; lerp = 11; }                                           // hood (ahead of car)

  const target = _camTarget.set(v.x - hx * dist, v.y + height, v.z - hz * dist);
  // always look ahead of the car along its heading — keeps it framed on or off road
  const look = _camLook.set(v.x + hx * 24, v.y + (State.camMode === 0 ? 2.0 : 1.6), v.z + hz * 24);

  camera.position.lerp(target, Math.min(1, dt * lerp));
  if (camShake > 0.001 && !Settings.reduceMotion) {
    camera.position.x += (vfxRand() - 0.5) * camShake;   // vfxRand (not Math.random) so shake
    camera.position.y += (vfxRand() - 0.5) * camShake * 0.6;  // never perturbs gameplay RNG
    camShake *= Math.max(0, 1 - dt * camShakeDecay);
  }
  // heavy hits also roll the horizon briefly, which reads more like an impact than jitter
  if (camShakeRoll > 0.0005 && !Settings.reduceMotion) {
    camShakeRoll *= Math.max(0, 1 - dt * 3.5);
    look.x += (vfxRand() - 0.5) * camShakeRoll * 30;
  }
  camera.lookAt(look);

  // FOV widens with speed → sense of velocity (eased; only touch the matrix when it moves)
  const maxMsC = VEHICLES[selectedVehicle].maxSpeed / 3.6;
  const targetFov = 62 + 12 * Math.min(1, Math.abs(State.speed) / maxMsC);
  if (Math.abs(camera.fov - targetFov) > 0.08) {
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 2);
    camera.updateProjectionMatrix();
  }

  followSunSky(dt);
}
// sun/shadow + sky ride with the action (shared by the chase cam and the ambient director)
// Per-frame cosmetics: water clock, atmosphere particles, grade + light shafts.
function updateFx(dt) { updateWater(dt); updateAtmos(dt); updatePostFx(); }
function followSunSky(dt) {
  const v = vehicleGroup.position;
  sunLight.position.set(v.x + SUN_DIR.x * SUN_DIST, v.y + SUN_DIR.y * SUN_DIST, v.z + SUN_DIR.z * SUN_DIST);
  sunLight.target.position.set(v.x, v.y, v.z);
  if (skyDome) skyDome.position.copy(camera.position);
  if (cloudGroup) cloudGroup.rotation.y += 0.004 * dt;   // slow drift
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------
let hudAccum = 0;
const HUD_INTERVAL = 1 / 12;    // DOM HUD + minimap refresh at ~12 Hz
const hudEls = {};
function hudText(id, str) {     // cached lookup; only touch the DOM when the text changes
  const el = hudEls[id] || (hudEls[id] = document.getElementById(id));
  if (el && el.textContent !== str) el.textContent = str;
}
// Radial speed-blur vignette that fades in above ~120 km/h — reads as velocity without a
// shader pass. Built lazily in JS so it needs no HTML/CSS edits (carries to the extension
// via the game.js copy). Pointer-events off so it never blocks input.
let speedFxEl = null;
function updateSpeedFX(kmh) {
  if (!speedFxEl) {
    const host = document.getElementById('game'); if (!host) return;
    speedFxEl = document.createElement('div');
    speedFxEl.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:5;opacity:0;' +
      'transition:opacity .25s ease;background:radial-gradient(ellipse at center,' +
      'rgba(255,255,255,0) 42%,rgba(255,255,255,0.10) 70%,rgba(255,255,255,0.28) 100%);';
    host.appendChild(speedFxEl);
  }
  const t = Math.max(0, Math.min(1, (kmh - 120) / 90));   // 120→0, 210→1
  speedFxEl.style.opacity = Settings.reduceMotion ? '0' : (t * 0.9).toFixed(3);
}

// 3-2-1-GO countdown overlay — built lazily in JS (no HTML/CSS deps).
let cdEl = null, cdLast = '';
function showCountdown(t) {
  if (!cdEl) {
    const host = document.getElementById('game'); if (!host) return;
    cdEl = document.createElement('div');
    cdEl.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;' +
      'pointer-events:none;z-index:8;font:800 130px/1 system-ui,sans-serif;color:#fff;' +
      'text-shadow:0 4px 24px rgba(0,0,0,.5);opacity:0;transition:opacity .15s;';
    host.appendChild(cdEl);
  }
  let label;
  if (t > 0) label = String(Math.ceil(t));
  else label = 'GO!';
  if (label !== cdLast) { cdEl.textContent = label; cdLast = label; }
  cdEl.style.opacity = t > 0 ? '0.95' : (t > -0.8 ? '0.95' : '0');   // hold "GO!" ~0.8s then fade
  if (t <= -0.8) { cdLast = ''; }
}

// Vehicle-condition bar (challenge only) — built lazily in JS, no HTML/CSS deps.
let condWrap = null, condFill = null;
function updateConditionHUD() {
  const show = State.mode === 'challenge' && State.running;
  if (!condWrap) {
    const host = document.getElementById('game'); if (!host) return;
    condWrap = document.createElement('div');
    condWrap.style.cssText = 'position:absolute;left:20px;bottom:182px;width:150px;z-index:6;pointer-events:none;' +
      'font:600 12px/1 system-ui,sans-serif;color:#e8eef5;text-shadow:0 1px 2px rgba(0,0,0,.5);';
    condWrap.innerHTML = '<div style="letter-spacing:2px;text-transform:uppercase;opacity:.9;margin-bottom:4px;display:flex;justify-content:space-between"><span>Condition</span><span id="cond-pct">100%</span></div>' +
      '<div style="height:8px;border-radius:5px;background:rgba(0,0,0,.35);overflow:hidden">' +
      '<div id="cond-fill" style="height:100%;width:100%;border-radius:5px;transition:width .2s,background .2s"></div></div>';
    host.appendChild(condWrap);
    condFill = condWrap.querySelector('#cond-fill');
  }
  condWrap.style.display = show ? 'block' : 'none';
  if (show && condFill) {
    const c = Math.max(0, Math.min(100, State.condition));
    condFill.style.width = c + '%';
    const cp = condWrap.querySelector('#cond-pct'); if (cp) cp.textContent = Math.round(c) + '%';
    condFill.style.background = c > 55 ? 'linear-gradient(90deg,#7ee0a8,#aee0cc)'
      : (c > 25 ? 'linear-gradient(90deg,#e8c65a,#f0d98a)' : 'linear-gradient(90deg,#e0645a,#f08a7a)');
  }
}

// dt given → throttled to HUD_INTERVAL, returns true on frames that refreshed the DOM.
// No dt → refresh now. Top-speed tracking still runs every frame.
function updateHUD(dt) {
  const kmh = Math.abs(State.speed) * 3.6;
  if (kmh > State.topSpeedRun) State.topSpeedRun = kmh;
  if (dt !== undefined) {
    hudAccum += dt;
    if (hudAccum < HUD_INTERVAL) return false;
    hudAccum = 0;
  }
  updateSpeedFX(kmh);
  updateConditionHUD();
  hudText('speed-val', String(Math.round(kmh)));
  hudText('dist-val', (State.distance / 1000).toFixed(2) + ' km');
  const best = Math.max(State.best, State.distance);
  hudText('best-val', (best / 1000).toFixed(2) + ' km');
  hudText('coin-val', String(Math.floor(Progress.coins)));
  let gear = 'D';
  if (State.speed < -0.3) gear = 'R';
  else if (Math.abs(State.speed) < 0.3) gear = 'N';
  hudText('gear-val', gear);
  return true;
}

// ---------------------------------------------------------------------------
// Mission UI
// ---------------------------------------------------------------------------
function updateModePill() {
  const pill = document.getElementById('mode-pill');
  if (!pill) return;
  document.getElementById('mode-name').textContent = (MODES[State.daily ? 'daily' : State.mode] || {}).name || 'Challenge';
  pill.classList.toggle('auto', State.autodrive);
}

const MISSIONS_SHOWN = 4;
function renderMissionList() {
  const list = document.getElementById('m-list');
  list.innerHTML = '';
  let firstOpen = MISSIONS.find(m => !Missions.done[m.id]);
  // Show only the next few open objectives (the count in the header carries the rest): ten
  // lines of small text was more than anyone reads at speed. Hidden rows stay in the DOM so
  // progress updates and completion still reach them.
  let open = 0, hidden = 0;
  MISSIONS.forEach(m => {
    const done = Missions.done[m.id];
    const li = document.createElement('li');
    const hide = done || ++open > MISSIONS_SHOWN;
    if (hide && !done) hidden++;
    li.className = (done ? 'done' : '') + (firstOpen && m.id === firstOpen.id ? ' active-m' : '') + (hide ? ' m-hide' : '');
    li.dataset.id = m.id;
    li.innerHTML = `<span class="box">${done ? '✓' : ''}</span><span class="txt">${m.label}</span>` +
      (m.hasProgress ? `<span class="prog" data-prog="${m.id}"></span><span class="pbar"><i data-bar="${m.id}"></i></span>` : '');
    list.appendChild(li);
  });
  if (hidden) { const more = document.createElement('li'); more.className = 'm-more'; more.textContent = '+ ' + hidden + ' more after these'; list.appendChild(more); }
  document.getElementById('m-count').textContent = Missions.count + ' / ' + MISSIONS.length;
}

function setMissionProg(id, frac, text) {
  if (Missions.done[id]) return;
  const t = document.querySelector('[data-prog="' + id + '"]');
  if (t) t.textContent = text;
  const bar = document.querySelector('[data-bar="' + id + '"]');
  if (bar) bar.style.width = Math.max(0, Math.min(100, frac * 100)).toFixed(0) + '%';
}
function updateMissionProgress() {
  setMissionProg('hold70', State.hold70 / 8, Math.min(8, State.hold70).toFixed(1) + 's');
  setMissionProg('reverse', State.reverseDist / 40, Math.min(40, State.reverseDist).toFixed(0) + 'm');
  setMissionProg('pond', State.pondTime / 1.1, Math.min(100, Math.round(State.pondTime / 1.1 * 100)) + '%');
  const cp = (window.__coneProg || '0/6').split('/');
  setMissionProg('cones', (parseInt(cp[0], 10) || 0) / (parseInt(cp[1], 10) || 6), window.__coneProg || '0/6');
  // pooled missions
  setMissionProg('hold100', State.hold100 / 6, Math.min(6, State.hold100).toFixed(1) + 's');
  setMissionProg('smash5', State.smashCount / 5, Math.min(5, State.smashCount) + '/5');
  setMissionProg('smash8', State.smashCount / 8, Math.min(8, State.smashCount) + '/8');
  setMissionProg('drift150', State.driftDist / 150, Math.min(150, State.driftDist).toFixed(0) + 'm');
  setMissionProg('nearmiss3', State.nearMisses / 3, Math.min(3, State.nearMisses) + '/3');
  setMissionProg('offroad400', State.offRoadDist / 400, Math.min(400, State.offRoadDist).toFixed(0) + 'm');
  setMissionProg('dist3k', State.distance / 3000, (State.distance / 1000).toFixed(1) + '/3km');
  setMissionProg('bigair2', State.jumpCount / 2, Math.min(2, State.jumpCount) + '/2');
  const earned = Math.max(0, Math.floor(Progress.coins - (State._coinsStart || 0)));
  setMissionProg('coins250', earned / 250, Math.min(250, earned) + '/250');
}

let toastTimer = null;
function showToast(title, sub) {
  const t = document.getElementById('toast');
  t.innerHTML = title + (sub ? `<div class="sub">${sub}</div>` : '');
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// Chip the vehicle's condition on a hard hit (challenge only). At 0 the run ends.
function damageVehicle(amount) {
  if (State.mode !== 'challenge' || !State.running) return;
  State.condition = Math.max(0, State.condition - amount * (VEHICLES[selectedVehicle].dmgMult || 1));
  shakeCamera(0.22, 'roll');
  if (State.condition <= 0) failRun();
}

// Extra run-summary stats injected into the win-overlay's .wstat row (idempotent, no HTML edit).
function fillSummaryStats() {
  const row = document.querySelector('#win-overlay .wstat');
  if (!row) return;
  const earned = Math.max(0, Math.floor(Progress.coins - (State._coinsStart || 0)));
  const stats = [
    ['sum-top', Math.round(State.topSpeedRun) + '', 'Top km/h'],
    ['sum-near', State.nearMisses + '', 'Near misses'],
    ['sum-smash', State.smashCount + '', 'Smashes'],
    ['sum-coins', '+' + earned, 'Coins']
  ];
  stats.forEach(([id, val, label]) => {
    let cell = document.getElementById(id);
    if (!cell) {
      cell = document.createElement('div');
      cell.innerHTML = `<div class="v" id="${id}"></div><div class="k">${label}</div>`;
      row.appendChild(cell);
      cell = document.getElementById(id);
    }
    cell.textContent = val;
  });
}

function showRunSummary(title, sub) {
  const elapsed = clock.elapsedTime - State.runStart;
  const mm = Math.floor(elapsed / 60), ss = Math.floor(elapsed % 60);
  const tEl = document.getElementById('win-title'); if (tEl) tEl.innerHTML = title;
  const sEl = document.getElementById('win-sub'); if (sEl) sEl.textContent = sub;
  document.getElementById('win-time').textContent = mm + ':' + String(ss).padStart(2, '0');
  document.getElementById('win-dist').textContent = (State.distance / 1000).toFixed(2) + ' km';
  fillSummaryStats();
  document.getElementById('win-overlay').classList.add('show');
  focusEl('replay-btn');
  clearRunHud();
  if (Audio.engineGain && Audio.ctx) Audio.engineGain.gain.setTargetAtTime(0, Audio.ctx.currentTime, 0.3);
}

function winRun() {
  State.won = true;
  State.running = false;
  addCoins(RUN_BONUS.full); saveProgress();   // completion bonus
  showRunSummary('🏁 <span class="accent">All Missions Complete!</span>', 'You cleared the whole list. Nicely driven.');
  playFanfare();
}

function failRun() {
  State.running = false;
  // Bronze finish: most of the list cleared still pays a partial bonus. Paid direct (not via
  // addCoins) so the damaged-vehicle half-rate — always active at 0 condition — doesn't cut it.
  const bronze = Missions.count >= RUN_BONUS.bronzeAt;
  if (bronze) Progress.coins += RUN_BONUS.bronze;
  saveProgress();
  showRunSummary('🛠️ <span class="accent">Limped Home</span>', bronze
    ? '🥉 Bronze finish: ' + Missions.count + ' / ' + MISSIONS.length + ' missions, +' + RUN_BONUS.bronze + ' coins. Ease off the hard hits next run.'
    : 'Your vehicle took too much damage. Ease off the hard hits next run.');
}

function fmtTime(s) {
  const mm = Math.floor(s / 60), ss = Math.floor(s % 60), cs = Math.floor((s % 1) * 100);
  return mm + ':' + String(ss).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
}

// ---------------------------------------------------------------------------
// Minimap — heading-up top-down radar of the road, objectives, finish & ghost
// ---------------------------------------------------------------------------
// hide run-only HUD + drop the ghost when a run ends or we return to the menu
function clearRunHud() {
  exitAmbient();
  const mm = document.getElementById('minimap'); if (mm) mm.style.display = 'none';
  if (condWrap) condWrap.style.display = 'none';
  if (speedFxEl) speedFxEl.style.opacity = 0;
  if (cdEl) { cdEl.style.opacity = 0; cdLast = ''; }
  showTutBanner(null);
  if (ghostGroup) { scene.remove(ghostGroup); ghostGroup = null; }
}
const MINIMAP_RANGE = 150;   // metres from centre to edge
let mmCanvas = null, mmCtx = null;
function drawMinimap() {
  const cv = mmCanvas || (mmCanvas = document.getElementById('minimap'));
  if (!cv || cv.style.display === 'none') return;
  const g = mmCtx || (mmCtx = cv.getContext('2d'));
  if (!g || !PATH.nodes.length) return;
  const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, R = W / 2;
  const scale = R / MINIMAP_RANGE;
  const ch = Math.cos(State.heading), sh = Math.sin(State.heading);
  // world → heading-up screen (car forward = up)
  const toScreen = (wx, wz) => {
    const dx = wx - State.carX, dz = wz - State.carZ;
    return [cx + (dx * ch - dz * sh) * scale, cy - (dx * sh + dz * ch) * scale];
  };
  g.clearRect(0, 0, W, H);
  g.save();
  g.beginPath(); g.arc(cx, cy, R - 2, 0, Math.PI * 2); g.clip();
  // road ribbon
  const n = PATH.nodes;
  g.lineWidth = Math.max(3, ROAD_WIDTH * scale);
  g.strokeStyle = 'rgba(185,205,225,0.55)'; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i < n.length; i++) { const [sx, sy] = toScreen(n[i].x, n[i].z); i ? g.lineTo(sx, sy) : g.moveTo(sx, sy); }
  g.stroke();
  // challenge objectives still outstanding
  if (State.mode === 'challenge') {
    interactables.forEach(o => {
      if (o.hit || o.broken || !o.mesh) return;
      const [sx, sy] = toScreen(o.mesh.position.x, o.mesh.position.z);
      g.fillStyle = '#ffd27a'; g.beginPath(); g.arc(sx, sy, 3.4, 0, Math.PI * 2); g.fill();
    });
  }
  // time-trial finish + ghost blip
  if (State.mode === 'timetrial' && !State.ttFinished) {
    const remain = TT_DIST - State.distance;
    if (remain > 0 && remain < PATH_AHEAD) {
      const sp = samplePath(State.s + remain); const [sx, sy] = toScreen(sp.x, sp.z);
      g.fillStyle = '#aee0cc'; g.fillRect(sx - 5, sy - 5, 10, 10);
    }
    if (ghostGroup) { const [gx, gy] = toScreen(ghostGroup.position.x, ghostGroup.position.z); g.fillStyle = '#9ad0ff'; g.beginPath(); g.arc(gx, gy, 3.4, 0, Math.PI * 2); g.fill(); }
  }
  g.restore();
  // car arrow (always points up) + bezel
  g.fillStyle = '#ff6a4d';
  g.beginPath(); g.moveTo(cx, cy - 7); g.lineTo(cx - 5, cy + 6); g.lineTo(cx + 5, cy + 6); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.22)'; g.lineWidth = 2;
  g.beginPath(); g.arc(cx, cy, R - 2, 0, Math.PI * 2); g.stroke();
}

// ---------------------------------------------------------------------------
// Practice tutorial — guided control walkthrough, advances as you do each thing
// ---------------------------------------------------------------------------
const Tut = { baseHeading: 0, baseCam: 0, wasFast: false };
const TUT_STEPS = [
  { msg: '▲  Hold UP (or W) to accelerate', done: () => Math.abs(State.speed) * 3.6 > 25 },
  { msg: '◀ ▶  Steer with LEFT / RIGHT', done: () => Math.abs(((State.heading - Tut.baseHeading + Math.PI * 3) % (Math.PI * 2)) - Math.PI) > 0.6 },
  { msg: 'SPACE  — get some speed, then brake to a full stop', done: () => Tut.wasFast && Math.abs(State.speed) < 1.2 },
  { msg: 'SHIFT  — hold it while turning hard to drift', done: () => State.slip > 0.45 },
  { msg: 'C  — press to cycle the camera view', done: () => State.camMode !== Tut.baseCam },
  { msg: "🎉  You're ready! Open the menu (Esc) to pick Challenge, Time Trial or Zen.", done: () => false, hold: 5 }
];
function showTutBanner(msg) {
  const b = document.getElementById('tut-banner');
  if (!b) return;
  if (msg == null) { b.style.display = 'none'; return; }
  b.textContent = msg; b.style.display = 'block';
}
function startTutorial() {
  State.tutStep = 0; State.tutT = 0;
  Tut.baseHeading = State.heading; Tut.baseCam = State.camMode; Tut.wasFast = false;
  showTutBanner(TUT_STEPS[0].msg);
}
function updateTutorial(dt) {
  if (State.mode !== 'practice' || State.tutStep < 0) return;
  State.tutT += dt;
  if (Math.abs(State.speed) * 3.6 > 55) Tut.wasFast = true;
  const step = TUT_STEPS[State.tutStep];
  if (step.done()) {
    playDing();
    State.tutStep++;
    if (State.tutStep >= TUT_STEPS.length) { showTutBanner(null); State.tutStep = -1; return; }
    State.tutT = 0; Tut.baseHeading = State.heading; Tut.baseCam = State.camMode; Tut.wasFast = false;
    showTutBanner(TUT_STEPS[State.tutStep].msg);
  } else if (step.hold && State.tutT > step.hold) {
    showTutBanner(null); State.tutStep = -1;
  }
}

// ---------------------------------------------------------------------------
// Time Trial + ghost replay — race a fixed track against your best run
// ---------------------------------------------------------------------------
const TT_SEED = 73501;   // fixed track for fair comparison
const TT_DIST = 2000;    // metres to the finish
let ghostGroup = null, ghostData = null, ghostBestMs = 0, ghostRec = [], ttMile = 0;
function ttKeyBest() { return State.daily ? dailyKey('best', State.dailyYmd, selectedVehicle) : 'openroads_tt_best_' + selectedVehicle; }
function ttKeyGhost() { return State.daily ? dailyKey('ghost', State.dailyYmd, selectedVehicle) : 'openroads_tt_ghost_' + selectedVehicle; }
// A saved ghost is usable only if dt is a positive finite number and every sample is [x,z,heading] of finite numbers.
function validGhost(gd) {
  return !!gd && Number.isFinite(gd.dt) && gd.dt > 0 && Array.isArray(gd.samples) && gd.samples.length > 0 &&
    gd.samples.every(a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite));
}

// Daily Route — a time trial whose track seed derives from the local date, so everyone gets
// a fresh shared route each day. Best/ghost are stored per date; only the newest keepDays
// dates are kept (index key below) so storage never grows. Bonus is claimed once per date.
const DAILY = { bonus: 200, keepDays: 2 };
const DAILY_INDEX_KEY = 'openroads_daily_dates', DAILY_BONUS_KEY = 'openroads_daily_bonus';
function dailyYmd(d) { return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
function dailySeed(ymd) { return (Math.imul(ymd, 2654435761) >>> 0) % 1e6; }   // spread YYYYMMDD over the seed range
function dailyKey(kind, ymd, v) { return 'openroads_daily_' + kind + '_' + ymd + '_' + v; }
function pruneDailyKeys(today) {
  let dates;
  try { dates = JSON.parse(lsGet(DAILY_INDEX_KEY, '[]')); } catch (e) { dates = []; }
  if (!Array.isArray(dates)) dates = [];
  const others = dates.filter(d => Number.isInteger(d) && d >= 19700101 && d <= 99991231 && d !== today).sort((a, b) => b - a);
  const keep = [today].concat(others).slice(0, DAILY.keepDays);   // today always survives (clock skew)
  others.filter(d => !keep.includes(d)).forEach(d => Object.keys(VEHICLES).forEach(v => {
    lsDel(dailyKey('best', d, v)); lsDel(dailyKey('ghost', d, v));
  }));
  lsSet(DAILY_INDEX_KEY, JSON.stringify(keep));
}
function claimDailyBonus() {
  if (lsGet(DAILY_BONUS_KEY, '') === String(State.dailyYmd)) return false;
  addCoins(DAILY.bonus); lsSet(DAILY_BONUS_KEY, State.dailyYmd);
  return true;
}
function loadGhost() {
  ghostData = null;
  ghostBestMs = parseFloat(lsGet(ttKeyBest(), '')) || 0;
  try { const raw = lsGet(ttKeyGhost(), ''); if (raw) { const gd = JSON.parse(raw); if (validGhost(gd)) ghostData = gd; } } catch (e) { ghostData = null; }
}
function buildGhost() {
  if (ghostGroup) { scene.remove(ghostGroup); ghostGroup = null; }
  if (!ghostData || !vehicleGroup || typeof vehicleGroup.clone !== 'function') return;
  ghostGroup = vehicleGroup.clone(true);
  ghostGroup.traverse(o => {
    if (o.material) {
      o.material = (o.material.clone ? o.material.clone() : o.material);
      if (o.material) { o.material.transparent = true; o.material.opacity = 0.32; o.material.depthWrite = false; }
    }
  });
  const plate = makeLabelSprite('🏁 BEST');   // floating nameplate so you notice you're racing it
  if (plate) { plate.position.set(0, 3.2, 0); ghostGroup.add(plate); }
  scene.add(ghostGroup);
}
// Small billboard text label (canvas → sprite). Used for the ghost nameplate.
function makeLabelSprite(text) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(20,28,40,0.7)'; if (g.fillRect) g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#aee0ff'; g.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(c);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
  sp.scale.set(4, 1, 1);
  return sp;
}
function recordGhostSample(dt) {
  State.ttSampleT += dt;
  if (State.ttSampleT >= 0.1) {
    State.ttSampleT -= 0.1;
    ghostRec.push([+State.carX.toFixed(2), +State.carZ.toFixed(2), +State.heading.toFixed(3)]);
  }
}
function playGhost(elapsed) {
  if (!ghostGroup || !ghostData) return;
  const s = ghostData.samples, idx = elapsed / ghostData.dt, i0 = Math.floor(idx);
  if (i0 >= s.length - 1) { const L = s[s.length - 1]; ghostGroup.position.set(L[0], heightAt(L[0], L[1]) + 0.1, L[1]); ghostGroup.rotation.y = L[2]; return; }
  const a = s[i0], b = s[i0 + 1], f = idx - i0;
  const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f;
  ghostGroup.position.set(x, heightAt(x, z) + 0.1, z);
  let dh = ((b[2] - a[2] + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  ghostGroup.rotation.y = a[2] + dh * f;
}
function ttComplete() {
  State.ttFinished = true; State.running = false;
  const elapsed = clock.elapsedTime - State.runStart;
  const prevBest = ghostBestMs;
  const isRecord = !prevBest || elapsed < prevBest;
  // medal vs your best (first-ever completion = gold record). Rewards scale with the medal.
  let medal, coins;
  if (!prevBest || isRecord)          { medal = '🥇 Gold'; coins = 200; }
  else if (elapsed <= prevBest * 1.08) { medal = '🥈 Silver'; coins = 140; }
  else if (elapsed <= prevBest * 1.20) { medal = '🥉 Bronze'; coins = 90; }
  else                                 { medal = null; coins = 60; }
  addCoins(coins);
  if (isRecord) { lsSet(ttKeyBest(), elapsed); lsSet(ttKeyGhost(), JSON.stringify({ dt: 0.1, samples: ghostRec })); }
  const dailyBonus = State.daily && claimDailyBonus();
  saveProgress();
  const title = isRecord ? '⏱️ <span class="accent">New Record!</span>'
                         : (medal ? medal.split(' ')[0] + ' <span class="accent">' + medal.split(' ')[1] + '</span>' : '⏱️ <span class="accent">Finished</span>');
  let sub = isRecord ? 'Your fastest run yet — ghost saved for next time.'
                     : (medal ? medal + ' · best ' + fmtTime(prevBest) : 'Best so far: ' + fmtTime(prevBest));
  if (State.daily) sub += ' · Today\'s best ' + fmtTime(isRecord ? elapsed : prevBest) + (dailyBonus ? ' · +' + DAILY.bonus + ' daily bonus' : '');
  showRunSummary(title, sub);
  document.getElementById('win-time').textContent = fmtTime(elapsed);
  playFanfare();
}
function updateTimeTrial(dt) {
  if (State.mode !== 'timetrial' || State.ttFinished) return;
  recordGhostSample(dt);
  playGhost(clock.elapsedTime - State.runStart);
  const mile = Math.floor(State.distance / 500);
  if (mile > ttMile) { ttMile = mile; const left = TT_DIST - State.distance; if (left > 0) showToast('⏱️ ' + (left / 1000).toFixed(1) + ' km to go', ''); }
  if (State.distance >= TT_DIST) ttComplete();
}

// ---------------------------------------------------------------------------
// Audio (WebAudio synthesised engine + ambient)
// ---------------------------------------------------------------------------
const Audio = {
  ctx: null, started: false,
  engineOsc: null, engineOsc2: null, engineOsc3: null, engineSub: null,
  engineGain: null, engineFilter: null, engineShaper: null,
  tyreSrc: null, tyreFilter: null, tyreGain: null,
  windFilter: null, windGain: null,
  ambGain: null, ambNodes: [], masterGain: null, limiter: null, pan: null,
  // sampled (CC0) sounds
  buffers: {}, sampleEngine: null, sampleEngineGain: null, useSample: false, skidCD: 0,
  gear: 1, gearBlip: 0   // simulated gearbox for engine pitch (discrete RPM bands)
};
const NUM_GEARS = 5;

// CC0 Kenney racing audio (decoded into AudioBuffers; synth is the fallback)
const SOUND_URLS = { engine: 'assets/audio/engine.ogg', engineBike: 'assets/audio/engine-bike.ogg',
                     impact: 'assets/audio/impact.ogg', skid: 'assets/audio/skid.ogg' };
function loadSounds() {
  const ctx = Audio.ctx; if (!ctx || typeof fetch !== 'function') return;
  Object.entries(SOUND_URLS).forEach(([name, url]) => {
    fetch(url).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b)).then(buf => {
      Audio.buffers[name] = buf;
      const engKey = selectedVehicle === 'bike' ? 'engineBike' : 'engine';
      if (name === engKey) applyVehicleAudio();
    }).catch(() => { /* keep synth fallback */ });
  });
}
function startSampledEngine(buf) {
  const ctx = Audio.ctx; if (!ctx) return;
  Audio.useSample = true;
  Audio.sampleEngineGain = ctx.createGain(); Audio.sampleEngineGain.gain.value = 0;
  Audio.sampleEngineGain.connect(Audio.masterGain);
  Audio.sampleEngine = ctx.createBufferSource();
  Audio.sampleEngine.buffer = buf; Audio.sampleEngine.loop = true;
  Audio.sampleEngine.connect(Audio.sampleEngineGain);
  Audio.sampleEngine.start();
  // fade the synth engine out — the sample takes over
  Audio.engineGain.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
}
function playSample(name, gain, rate) {
  const ctx = Audio.ctx, buf = Audio.buffers[name];
  if (!ctx || State.muted || !buf) return false;
  const src = ctx.createBufferSource(); src.buffer = buf; if (rate) src.playbackRate.value = rate;
  const g = ctx.createGain(); g.gain.value = gain == null ? 1 : gain;
  src.connect(g); g.connect(Audio.masterGain);
  src.onended = () => { try { src.disconnect(); g.disconnect(); } catch (e) {} };
  src.start();
  return true;
}

function makeNoiseBuffer(ctx, seconds) {
  const len = ctx.sampleRate * seconds;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}
function makeDistCurve(amount) {
  const n = 256, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * amount); }
  return c;
}

// Match engine voice to the selected vehicle: shaper grit + sampled loop (bike vs car/truck).
// Called every run start; safe before samples decode (loadSounds re-calls it) or without audio.
function applyVehicleAudio() {
  const ctx = Audio.ctx; if (!ctx || !Audio.engineShaper) return;
  const grit = selectedVehicle === 'truck' ? 1.5 : (selectedVehicle === 'bike' ? 3.8 : 2.4);
  Audio.engineShaper.curve = makeDistCurve(grit);
  const key = selectedVehicle === 'bike' ? 'engineBike' : 'engine', buf = Audio.buffers[key];
  if (!buf || Audio.sampleKey === key) return;
  if (Audio.sampleEngine) { try { Audio.sampleEngine.stop(); Audio.sampleEngine.disconnect(); Audio.sampleEngineGain.disconnect(); } catch (e) {} }
  Audio.sampleKey = key;
  startSampledEngine(buf);
}

function initAudio() {
  if (Audio.started) { applyVehicleAudio(); return; }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  Audio.ctx = new Ctx();
  const ctx = Audio.ctx;

  Audio.masterGain = ctx.createGain();
  Audio.masterGain.gain.value = State.muted ? 0 : Settings.volume;
  // Bus everything through a limiter before the speakers: synth engine + sampled engine +
  // tyre + wind + one-shot SFX can sum past 0 dBFS and clip. A compressor tames the peaks
  // and keeps loudness steady instead of jumping when several sources hit at once.
  if (ctx.createDynamicsCompressor) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -6; comp.knee.value = 6; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.25;
    Audio.masterGain.connect(comp); comp.connect(ctx.destination);
    Audio.limiter = comp;
  } else {
    Audio.masterGain.connect(ctx.destination);
  }
  // stereo placement for rolling noise (panned by steering/slip so corners feel directional)
  Audio.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (Audio.pan) Audio.pan.connect(Audio.masterGain);

  // --- Engine: sub + 3 detuned voices → waveshaper grit → lowpass ---
  // grit differs per vehicle: truck = smooth rumble, car = muscle, bike = raspy
  Audio.engineShaper = ctx.createWaveShaper();
  const grit = selectedVehicle === 'truck' ? 1.5 : (selectedVehicle === 'bike' ? 3.8 : 2.4);
  Audio.engineShaper.curve = makeDistCurve(grit);
  Audio.engineFilter = ctx.createBiquadFilter();
  Audio.engineFilter.type = 'lowpass';
  Audio.engineFilter.frequency.value = 600;
  Audio.engineFilter.Q.value = 0.8;
  Audio.engineGain = ctx.createGain();
  Audio.engineGain.gain.value = 0.0;

  Audio.engineSub = ctx.createOscillator(); Audio.engineSub.type = 'sine';
  Audio.engineOsc = ctx.createOscillator(); Audio.engineOsc.type = 'sawtooth';
  Audio.engineOsc2 = ctx.createOscillator(); Audio.engineOsc2.type = 'square'; Audio.engineOsc2.detune.value = -10;
  Audio.engineOsc3 = ctx.createOscillator(); Audio.engineOsc3.type = 'sawtooth'; Audio.engineOsc3.detune.value = 14;
  [Audio.engineSub, Audio.engineOsc, Audio.engineOsc2, Audio.engineOsc3].forEach(o => o.connect(Audio.engineShaper));
  Audio.engineShaper.connect(Audio.engineFilter);
  Audio.engineFilter.connect(Audio.engineGain);
  Audio.engineGain.connect(Audio.masterGain);
  [Audio.engineSub, Audio.engineOsc, Audio.engineOsc2, Audio.engineOsc3].forEach(o => o.start());

  // --- Tyre/road roar + wind: one noise source, two filtered buses (speed-scaled) ---
  const noiseBuf = makeNoiseBuffer(ctx, 2);
  Audio.tyreSrc = ctx.createBufferSource(); Audio.tyreSrc.buffer = noiseBuf; Audio.tyreSrc.loop = true;
  Audio.tyreFilter = ctx.createBiquadFilter(); Audio.tyreFilter.type = 'bandpass';
  Audio.tyreFilter.frequency.value = 900; Audio.tyreFilter.Q.value = 0.7;
  Audio.tyreGain = ctx.createGain(); Audio.tyreGain.gain.value = 0;
  const roadBus = Audio.pan || Audio.masterGain;
  Audio.tyreSrc.connect(Audio.tyreFilter); Audio.tyreFilter.connect(Audio.tyreGain); Audio.tyreGain.connect(roadBus);
  Audio.windFilter = ctx.createBiquadFilter(); Audio.windFilter.type = 'highpass'; Audio.windFilter.frequency.value = 2200;
  Audio.windGain = ctx.createGain(); Audio.windGain.gain.value = 0;
  Audio.tyreSrc.connect(Audio.windFilter); Audio.windFilter.connect(Audio.windGain); Audio.windGain.connect(roadBus);
  Audio.tyreSrc.start();

  buildAmbient();
  buildMusic();        // generative ambient soundtrack (no assets)
  loadSounds();        // async-load CC0 samples; sampled engine swaps in when ready
  Audio.started = true;
}

// Generative soundtrack: a slow triangle-wave pad through a soft lowpass, retuned through
// a gentle vi–IV–I–V chord loop. Fully synthesised (no audio files), mixes under the engine
// via masterGain (so master volume + mute + the limiter all apply).
const MUSIC_CHORDS = [
  [110.0, 261.6, 329.6],   // Am
  [87.31, 220.0, 261.6],   // F
  [130.8, 329.6, 392.0],   // C
  [98.00, 246.9, 293.7]    // G
];
function buildMusic() {
  const ctx = Audio.ctx; if (!ctx) return;
  Audio.musicFilter = ctx.createBiquadFilter();
  Audio.musicFilter.type = 'lowpass'; Audio.musicFilter.frequency.value = 950; Audio.musicFilter.Q.value = 0.4;
  Audio.musicGain = ctx.createGain(); Audio.musicGain.gain.value = 0;
  Audio.musicFilter.connect(Audio.musicGain); Audio.musicGain.connect(Audio.masterGain);
  Audio.musicVoices = [0, 1, 2].map((i) => {
    const o = ctx.createOscillator(); o.type = i === 0 ? 'sine' : 'triangle';
    o.frequency.value = MUSIC_CHORDS[0][i]; o.detune.value = (i - 1) * 4;
    const g = ctx.createGain(); g.gain.value = i === 0 ? 0.5 : 0.34;
    o.connect(g); g.connect(Audio.musicFilter); o.start();
    return { o, g };
  });
  Audio.musicT = 0; Audio.musicChord = 0;
}
function updateMusic(dt, t) {
  if (!Audio.musicVoices) return;
  const BAR = 6;                                   // seconds per chord
  Audio.musicT += dt;
  if (Audio.musicT >= BAR) {
    Audio.musicT -= BAR;
    Audio.musicChord = (Audio.musicChord + 1) % MUSIC_CHORDS.length;
    const ch = MUSIC_CHORDS[Audio.musicChord];
    Audio.musicVoices.forEach((v, i) => v.o.frequency.setTargetAtTime(ch[i % ch.length], t, 0.9));
  }
  // slow breathing swell; duck a touch at speed so it never competes with the engine
  const speedDuck = 1 - 0.4 * Math.min(1, Math.abs(State.speed) / 40);
  const level = Settings.musicOn ? (0.07 + 0.025 * Math.sin(t * 0.25)) * speedDuck : 0;
  Audio.musicGain.gain.setTargetAtTime(level, t, 0.6);
}

function buildAmbient() {
  // remove old ambient
  Audio.ambNodes.forEach(n => { try { n.stop && n.stop(); n.disconnect && n.disconnect(); } catch (e) {} });
  Audio.ambNodes = [];
  const ctx = Audio.ctx;
  if (!ctx) return;
  const S = SEASONS[selectedSeason];

  Audio.ambGain = ctx.createGain();
  Audio.ambGain.gain.value = 0.0;
  Audio.ambGain.connect(Audio.masterGain);

  // pink-ish noise buffer for wind/rain
  const bufLen = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, bufLen, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < bufLen; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.5;
  }
  const noise = ctx.createBufferSource();
  noise.buffer = buffer; noise.loop = true;

  const filt = ctx.createBiquadFilter();
  if (S.sound === 'rain') { filt.type = 'highpass'; filt.frequency.value = 1200; }
  else if (S.sound === 'wind') { filt.type = 'lowpass'; filt.frequency.value = 500; }
  else { filt.type = 'lowpass'; filt.frequency.value = 800; }

  noise.connect(filt); filt.connect(Audio.ambGain);
  noise.start();
  Audio.ambNodes.push(noise);

  // birds / cicada chirps via scheduled oscillators handled in updateAudio
  Audio.ambGain.gain.setTargetAtTime(S.sound === 'rain' ? 0.5 : (S.sound === 'wind' ? 0.4 : 0.18), ctx.currentTime, 1.0);
}

let chirpTimer = 0;
function updateAudio(dt, maxMs) {
  if (!Audio.started || !Audio.ctx) return;
  const ctx = Audio.ctx;
  const t = ctx.currentTime;
  const sp = Math.abs(State.speed) / maxMs; // 0..1
  const V = VEHICLES[selectedVehicle];

  // engine pitch base by vehicle type; idle hum even at rest
  const base = V.engine === 'low' ? 36 : (V.engine === 'high' ? 76 : 52);
  // Gearbox: split the speed range into gears so RPM sweeps up within a gear then drops
  // on the shift, instead of one flat linear sweep. Pitch tracks in-gear revs, not raw speed.
  const gear = Math.min(NUM_GEARS, 1 + Math.floor(sp * NUM_GEARS * 0.999));
  if (gear !== Audio.gear) {
    if (gear > Audio.gear) { Audio.gearBlip = 0.09; playGearShift(); }  // brief cut + clunk on upshift
    Audio.gear = gear;
  }
  if (Audio.gearBlip > 0) Audio.gearBlip = Math.max(0, Audio.gearBlip - dt);
  const gearLo = (gear - 1) / NUM_GEARS, gearHi = gear / NUM_GEARS;
  const inGear = gearHi > gearLo ? (sp - gearLo) / (gearHi - gearLo) : 0;   // 0..1 revs within gear
  const rpm = base + (0.35 + 0.65 * inGear) * (V.engine === 'high' ? 360 : 230);
  Audio.engineOsc.frequency.setTargetAtTime(rpm, t, 0.05);
  Audio.engineOsc2.frequency.setTargetAtTime(rpm * 0.5, t, 0.05);
  Audio.engineOsc3.frequency.setTargetAtTime(rpm * 1.01, t, 0.05);
  Audio.engineSub.frequency.setTargetAtTime(rpm * 0.5, t, 0.05);
  // brighter under throttle (engine "load"), darker when coasting; tone per vehicle
  const load = keys.up ? 1 : (keys.down || keys.brake ? 0.4 : 0.62);
  const toneBase = V.engine === 'low' ? 260 : (V.engine === 'high' ? 620 : 420);   // truck darker, bike brighter
  const toneRange = V.engine === 'low' ? 1400 : (V.engine === 'high' ? 2400 : 1900);
  Audio.engineFilter.frequency.setTargetAtTime(toneBase + sp * toneRange + load * 500, t, 0.09);
  const blipDuck = Audio.gearBlip > 0 ? 0.35 : 1;   // throttle cut during an upshift
  const targetGain = (0.05 + sp * 0.11) * (0.7 + load * 0.5) * (V.engine === 'low' ? 1.15 : 1) * blipDuck;
  Audio.engineGain.gain.setTargetAtTime(Audio.useSample ? 0 : targetGain, t, 0.05);

  // sampled engine (CC0): pitch tracks in-gear revs (not raw speed) + throttle-load volume,
  // matching the synth gearbox so the swap is seamless; ducks on the shift blip too
  if (Audio.useSample && Audio.sampleEngine) {
    Audio.sampleEngine.playbackRate.setTargetAtTime(0.7 + (gear - 1) * 0.18 + inGear * 0.9, t, 0.05);
    Audio.sampleEngineGain.gain.setTargetAtTime((0.25 + sp * 0.5) * (0.7 + load * 0.5) * blipDuck, t, 0.06);
  }

  // tyre/road roar grows with speed (louder & grittier off-road), wind at high speed;
  // tyre timbre shifts per surface so wet/sandy/dry seasons sound distinct
  const tyre = (0.015 + sp * 0.14) * (State.offRoad ? 1.7 : 1);
  const tyreHz = State.offRoad ? 600 : (SEASONS[selectedSeason].sound === 'rain' ? 1300 : (selectedSeason === 'desert' ? 1450 : 1100));
  Audio.tyreFilter.frequency.setTargetAtTime(tyreHz, t, 0.2);
  Audio.tyreGain.gain.setTargetAtTime(Math.abs(State.speed) > 1 ? tyre : 0, t, 0.15);
  Audio.windGain.gain.setTargetAtTime(sp * sp * 0.09, t, 0.15);

  // stereo pan: corner load + slip slide the rolling noise toward the turn
  if (Audio.pan) {
    const p = Math.max(-1, Math.min(1, State.steer * 0.5 + (State.vx * Math.cos(State.heading) - State.vz * Math.sin(State.heading)) * 0.03));
    Audio.pan.pan.setTargetAtTime(p, t, 0.1);
  }

  updateMusic(dt, t);

  // skid sample on hard braking OR while drifting (tyres screech)
  if (Audio.skidCD > 0) Audio.skidCD -= dt;
  const skidding = Math.abs(State.speed) > 12 && (keys.brake || State.slip > 0.3);
  if (skidding && Audio.skidCD <= 0) {
    // louder & more frequent the harder you're sliding (sparse 0.9s → tight 0.45s)
    if (playSample('skid', Math.min(0.8, 0.4 + State.slip * 0.5))) Audio.skidCD = State.slip > 0.5 ? 0.45 : 0.9;
  }

  // ambient chirps (birds / cicada)
  const S = SEASONS[selectedSeason];
  if (S.sound === 'birds' || S.sound === 'cicada') {
    chirpTimer -= dt;
    if (chirpTimer <= 0) {
      chirpTimer = 0.4 + Math.random() * 1.6;
      playChirp(S.sound);
    }
  }
}

function playChirp(kind) {
  const ctx = Audio.ctx;
  if (!ctx || State.muted) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = kind === 'cicada' ? 'sawtooth' : 'sine';
  const f = kind === 'cicada' ? 2400 + Math.random() * 600 : 1800 + Math.random() * 1400;
  o.frequency.value = f;
  g.gain.value = 0;
  o.connect(g); g.connect(Audio.masterGain);
  const t = ctx.currentTime;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(kind === 'cicada' ? 0.04 : 0.06, t + 0.03);
  if (kind === 'birds') o.frequency.linearRampToValueAtTime(f * 1.5, t + 0.12);
  g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'cicada' ? 0.5 : 0.22));
  o.onended = () => { try { o.disconnect(); g.disconnect(); } catch (e) {} };
  o.start(t); o.stop(t + 0.6);
}

// short rising two-note "objective complete" ding
function playDing() {
  const ctx = Audio.ctx;
  if (!ctx || State.muted) return;
  [880, 1320].forEach((f, i) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    o.connect(g); g.connect(Audio.masterGain);
    const t = ctx.currentTime + i * 0.09;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.onended = () => { try { o.disconnect(); g.disconnect(); } catch (e) {} };
    o.start(t); o.stop(t + 0.3);
  });
}

// impact thud for crashes / landings (filtered noise burst)
function playThud(strength) {
  const ctx = Audio.ctx;
  if (!ctx || State.muted) return;
  const len = Math.floor(ctx.sampleRate * 0.25);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 220;
  const g = ctx.createGain(); g.gain.value = Math.min(0.5, 0.25 * strength);
  src.connect(filt); filt.connect(g); g.connect(Audio.masterGain);
  src.onended = () => { try { src.disconnect(); filt.disconnect(); g.disconnect(); } catch (e) {} };
  src.start();
}

// short filtered-noise burst helper (used by splash/smash)
function noiseBurst(dur, gain, filterType, freq, q) {
  const ctx = Audio.ctx;
  if (!ctx || State.muted) return;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const filt = ctx.createBiquadFilter(); filt.type = filterType; filt.frequency.value = freq; if (q) filt.Q.value = q;
  const g = ctx.createGain(); g.gain.value = gain;
  src.connect(filt); filt.connect(g); g.connect(Audio.masterGain);
  const t = ctx.currentTime;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.onended = () => { try { src.disconnect(); filt.disconnect(); g.disconnect(); } catch (e) {} };
  src.start();
}

// water splash — bright, swishy noise (pond crossing)
function playSplash() {
  if (!Audio.ctx || State.muted) return;
  noiseBurst(0.4, 0.28, 'highpass', 1600, 0.6);
  noiseBurst(0.25, 0.18, 'bandpass', 2600, 1.2);
}

// crash/smash — real CC0 impact sample if loaded, else synth crunch + thump.
// `kind` gives each material its own voice: tin barrels ring high, crates thunk mid,
// mailboxes/signs click thin, hay/bush is a soft dull pad, trees/huts a heavy crack.
const SMASH_VOICE = {
  barrel:   { rate: 1.25, freq: 2400, q: 1.4, dur: 0.22, gain: 0.34, thud: 0.5 },
  crate:    { rate: 0.95, freq: 700,  q: 1.0, dur: 0.30, gain: 0.40, thud: 0.9 },
  mailbox:  { rate: 1.4,  freq: 4200, q: 2.0, dur: 0.10, gain: 0.30, thud: 0.3 },
  sign:     { rate: 1.35, freq: 3600, q: 1.8, dur: 0.12, gain: 0.30, thud: 0.3 },
  haybale:  { rate: 0.8,  freq: 420,  q: 0.6, dur: 0.30, gain: 0.30, thud: 0.5 },
  bush:     { rate: 1.1,  freq: 3000, q: 0.5, dur: 0.16, gain: 0.22, thud: 0.2 },
  fence:    { rate: 1.0,  freq: 1200, q: 1.0, dur: 0.26, gain: 0.36, thud: 0.7 },
  barricade:{ rate: 1.0,  freq: 1000, q: 1.0, dur: 0.28, gain: 0.40, thud: 0.9 }
};
function playSmash(kind) {
  if (!Audio.ctx || State.muted) return;
  const v = SMASH_VOICE[kind] || { rate: 1.0, freq: 900, q: 1.0, dur: 0.35, gain: 0.4, thud: 1.1 };
  if (playSample('impact', 0.7, v.rate * (0.92 + Math.random() * 0.16))) { playThud(v.thud); return; }
  noiseBurst(v.dur, v.gain, 'bandpass', v.freq, v.q);
  playThud(v.thud);
}

// quick gearbox "clunk" on an upshift — short bandpassed noise tick
function playGearShift() {
  if (!Audio.ctx || State.muted) return;
  noiseBurst(0.06, 0.12, 'bandpass', 1400, 1.6);
}

// jump touchdown — thud + a quick "sproing" rebound from the suspension
function playLanding() {
  const ctx = Audio.ctx;
  playThud(0.55);
  if (!ctx || State.muted) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine';
  const t = ctx.currentTime;
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(60, t + 0.18);   // downward boing
  g.gain.setValueAtTime(0.18, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  o.connect(g); g.connect(Audio.masterGain);
  o.onended = () => { try { o.disconnect(); g.disconnect(); } catch (e) {} };
  o.start(t); o.stop(t + 0.24);
}

// victory arpeggio
function playFanfare() {
  const ctx = Audio.ctx;
  if (!ctx || State.muted) return;
  [523, 659, 784, 1047].forEach((f, i) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    o.connect(g); g.connect(Audio.masterGain);
    const t = ctx.currentTime + i * 0.14;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.14, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.onended = () => { try { o.disconnect(); g.disconnect(); } catch (e) {} };
    o.start(t); o.stop(t + 0.55);
  });
}

function setMuted(m) {
  State.muted = m;
  if (Audio.masterGain && Audio.ctx) {
    Audio.masterGain.gain.setTargetAtTime(m ? 0 : Settings.volume, Audio.ctx.currentTime, 0.1);
  }
  showToast(m ? '🔇 Muted' : '🔊 Sound on', 'Press M to toggle');
}

// ---------------------------------------------------------------------------
// Main animation frame
// ---------------------------------------------------------------------------
function animate() {
  requestAnimationFrame(animate);
  // Tab hidden: don't simulate or render — no point drawing an invisible canvas, and it
  // saves real CPU/GPU/battery. clock.getDelta keeps accumulating, so the first visible
  // frame just gets clamped to the 0.05 cap below rather than a huge catch-up step.
  if (document.hidden) return;
  pollGamepad();
  const frame = clock.getDelta(), dt = Math.min(0.05, frame);
  perfGuard(frame);              // High only: eases the costliest effects if the frame rate sags (js/postfx.js)
  if (State.running && !State.paused) {
    update(dt);
  } else {
    // idle: still spin slight ambient
    updateParticles(dt);
    if (!State.paused) updateFx(dt);
  }
  if (postReady && composer) { renderShaftMask(); composer.render(); } else renderer.render(scene, camera);
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
function bindInput() {
  window.addEventListener('keydown', e => {
    // focused menu widgets handle their own keys: chips act on Enter/Space, buttons/sliders keep native behaviour
    const t = e.target;
    if (t && t.classList && t.classList.contains('choice')) {
      if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); t.click(); }
      return;
    }
    if (t && (t.tagName === 'BUTTON' || t.tagName === 'INPUT') && (e.code === 'Enter' || e.code === 'Space')) return;
    // Browsers start the AudioContext suspended until a user gesture. Keyboard players
    // would otherwise get a silent game until they touched the UI — wake it on any key.
    if (Audio.ctx && Audio.ctx.state === 'suspended' && !State.paused) Audio.ctx.resume();
    switch (e.code) {
      case 'ArrowUp': case 'KeyW': keys.up = true; e.preventDefault(); break;
      case 'ArrowDown': case 'KeyS': keys.down = true; e.preventDefault(); break;
      case 'ArrowLeft': case 'KeyA': keys.left = true; e.preventDefault(); break;
      case 'ArrowRight': case 'KeyD': keys.right = true; e.preventDefault(); break;
      case 'Space': keys.brake = true; e.preventDefault(); break;
      case 'ShiftLeft': case 'ShiftRight': keys.drift = true; break;   // handbrake / drift
      case 'KeyC': if (State.running) { if (isAmbientMode()) nextShot(true); else State.camMode = (State.camMode + 1) % 3; } break;
      case 'KeyH': if (State.running && isAmbientMode()) toggleAmbientHud(); break;
      case 'KeyF': if (State.running) {
          State.autodrive = !State.autodrive;
          updateModePill();
          showToast(State.autodrive ? '🌿 Autodrive ON' : 'Autodrive OFF', 'Press F to toggle');
        } break;
      case 'KeyM': setMuted(!State.muted); break;
      case 'KeyK': {
        Settings.musicOn = !Settings.musicOn; lsSet('openroads_music', Settings.musicOn ? '1' : '0');
        showToast(Settings.musicOn ? '🎵 Music on' : '🎵 Music off', 'Press K to toggle');
      } break;
      case 'KeyN': if (State.running) {
          State.minimap = !State.minimap;
          const nav = (State.mode === 'challenge' || State.mode === 'timetrial');
          document.getElementById('minimap').style.display = (nav && State.minimap) ? 'block' : 'none';
          showToast(State.minimap ? '🗺️ Minimap on' : 'Minimap off', '');
        } break;
      case 'KeyP': case 'Escape': if (State.running) togglePause(); break;
    }
  });
  window.addEventListener('keyup', e => {
    switch (e.code) {
      case 'ArrowUp': case 'KeyW': keys.up = false; break;
      case 'ArrowDown': case 'KeyS': keys.down = false; break;
      case 'ArrowLeft': case 'KeyA': keys.left = false; break;
      case 'ArrowRight': case 'KeyD': keys.right = false; break;
      case 'Space': keys.brake = false; break;
      case 'ShiftLeft': case 'ShiftRight': keys.drift = false; break;
    }
  });
  // pause when tab hidden
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && State.running && !State.paused) togglePause();
  });

  // losing window focus must not leave keys/touch "held" (stuck throttle) — release all and pause
  window.addEventListener('blur', releaseAllInputs);

  setupTouch();
}
// Clear every held input (keyboard flags + analog touch) and pause an active run.
function releaseAllInputs() {
  for (const k in keys) keys[k] = false;
  State.touchSteer = null; State.touchThrottle = null;
  if (State.running && !State.paused && !isAmbientMode()) togglePause();   // a frame on a 2nd screen keeps playing
}

// ---------------------------------------------------------------------------
// Gamepad — standard mapping. Polled once per frame from animate(). To coexist
// with keyboard/touch (which write `keys` directly), the pad only clears the
// inputs IT asserted last frame, so an idle/plugged-in controller never fights
// the keyboard.
// ---------------------------------------------------------------------------
const GP = { set: {}, cam: false, pause: false, auto: false };
function pollGamepad() {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
  let gp = null;
  const pads = navigator.getGamepads();
  for (let i = 0; i < pads.length; i++) { if (pads[i] && pads[i].connected) { gp = pads[i]; break; } }
  // release whatever the pad held last frame (leaves keyboard/touch flags alone)
  for (const k in GP.set) { if (GP.set[k]) keys[k] = false; }
  GP.set = {};
  if (!gp) return;
  const btn = gp.axes && gp.buttons ? gp.buttons : [];
  const ax = gp.axes || [];
  const val = i => (btn[i] ? btn[i].value : 0);
  const down = i => (btn[i] ? btn[i].pressed : false);
  const assert = (k, on) => { if (on) { keys[k] = true; GP.set[k] = true; } };

  const sx = Math.abs(ax[0] || 0) > 0.22 ? ax[0] : 0;   // left stick X (deadzoned)
  assert('left',  sx < -0.22 || down(14));
  assert('right', sx >  0.22 || down(15));
  assert('up',    val(7) > 0.15 || down(12));            // RT / dpad-up = accelerate
  assert('down',  val(6) > 0.15 || down(13));            // LT / dpad-down = reverse
  assert('brake', down(0));                              // A = brake
  assert('drift', down(5) || down(1));                   // RB / B = handbrake
  if (Audio.ctx && Audio.ctx.state === 'suspended' && !State.paused &&
      (val(7) > 0.1 || val(6) > 0.1 || down(0))) Audio.ctx.resume();

  // edge-triggered toggles (Y = camera, Start = pause, X = autodrive)
  if (down(3) && !GP.cam && State.running) State.camMode = (State.camMode + 1) % 3;
  GP.cam = down(3);
  if (down(9) && !GP.pause && State.running) togglePause();
  GP.pause = down(9);
  if (down(2) && !GP.auto && State.running) {
    State.autodrive = !State.autodrive; updateModePill();
    showToast(State.autodrive ? '🌿 Autodrive ON' : 'Autodrive OFF', 'Press F / ✕ to toggle');
  }
  GP.auto = down(2);
}

// On-screen buttons drive the same `keys` flags as the keyboard.
function setupTouch() {
  const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  if (isTouch) document.body.classList.add('touch');
  document.querySelectorAll('#touch .tbtn').forEach(btn => {
    const k = btn.dataset.k;
    const press = (e) => { e.preventDefault(); keys[k] = true; if (Audio.ctx && Audio.ctx.state === 'suspended') Audio.ctx.resume(); };
    const release = (e) => { e.preventDefault(); keys[k] = false; };
    btn.addEventListener('touchstart', press, { passive: false });
    btn.addEventListener('touchend', release, { passive: false });
    btn.addEventListener('touchcancel', release, { passive: false });
    btn.addEventListener('mousedown', press);
    btn.addEventListener('mouseup', release);
    btn.addEventListener('mouseleave', release);
  });
  setupAnalogPad('t-joy', 'horizontal');    // steering joystick
  setupAnalogPad('t-thr', 'vertical');      // throttle / reverse pad
}

// A draggable analog pad: horizontal drives State.touchSteer, vertical drives
// State.touchThrottle. It also sets the matching binary `keys` so all the existing
// keys-based logic (audio load, autodrive override, mission detection) keeps working.
function setupAnalogPad(id, axis) {
  const pad = document.getElementById(id);
  if (!pad) return;
  const knob = pad.querySelector('.t-knob');
  let active = null;                       // active touch identifier (or 'mouse')
  const reset = () => {
    active = null;
    if (knob) knob.style.transform = 'translate(0,0)';
    if (axis === 'horizontal') { State.touchSteer = null; keys.left = keys.right = false; }
    else { State.touchThrottle = null; keys.up = keys.down = false; }
  };
  const apply = (clientX, clientY) => {
    const r = pad.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const rad = r.width / 2;
    if (axis === 'horizontal') {
      const v = Math.max(-1, Math.min(1, (clientX - cx) / rad));
      State.touchSteer = -v;               // drag right → turn right (matches keyboard sign)
      keys.left = v < -0.15; keys.right = v > 0.15;
      if (knob) knob.style.transform = 'translate(' + (v * rad * 0.55).toFixed(0) + 'px,0)';
    } else {
      const v = Math.max(-1, Math.min(1, -(clientY - cy) / rad));   // up = accelerate
      State.touchThrottle = v;
      keys.up = v > 0.15; keys.down = v < -0.15;
      if (knob) knob.style.transform = 'translate(0,' + (-v * rad * 0.55).toFixed(0) + 'px)';
    }
    if (Audio.ctx && Audio.ctx.state === 'suspended' && !State.paused) Audio.ctx.resume();
  };
  pad.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; active = t.identifier; apply(t.clientX, t.clientY); }, { passive: false });
  pad.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === active) { apply(t.clientX, t.clientY); break; }
  }, { passive: false });
  const endTouch = (e) => { for (const t of e.changedTouches) if (t.identifier === active) { reset(); break; } };
  pad.addEventListener('touchend', endTouch, { passive: false });
  pad.addEventListener('touchcancel', endTouch, { passive: false });
  // mouse fallback (desktop testing)
  pad.addEventListener('mousedown', (e) => { e.preventDefault(); active = 'mouse'; apply(e.clientX, e.clientY); });
  window.addEventListener('mousemove', (e) => { if (active === 'mouse') apply(e.clientX, e.clientY); });
  window.addEventListener('mouseup', () => { if (active === 'mouse') reset(); });
}

function togglePause() {
  if (!State.running) return;
  State.paused = !State.paused;
  const pm = document.getElementById('pause-menu');
  pm.classList.toggle('show', State.paused);
  if (State.paused) {                       // sync the menu controls to current settings
    const pv = document.getElementById('p-vol');
    pv.value = Math.round(Settings.volume * 100);
    document.getElementById('p-vol-val').textContent = pv.value;
    refreshWorldUi();
    document.querySelectorAll('#p-quality .choice').forEach(c => c.classList.toggle('active', c.dataset.key === Settings.quality));
  }
  if (Audio.ctx) { if (State.paused) Audio.ctx.suspend(); else Audio.ctx.resume(); }
  if (State.paused) focusEl('resume-btn');
}
function focusEl(id) { const e = document.getElementById(id); if (e && e.focus) e.focus(); }

// ---------------------------------------------------------------------------
// Menu wiring
// ---------------------------------------------------------------------------
const MODES = {
  challenge: { name: 'Challenge Run', icon: '🏁', desc: '10 objectives along the route' },
  timetrial: { name: 'Time Trial',    icon: '⏱️', desc: 'Same track · race your ghost' },
  daily:     { name: 'Daily Route',   icon: '📅', desc: 'New track each day · daily bonus', base: 'timetrial' },
  zen:       { name: 'Zen Drive',     icon: '🌿', desc: 'Just cruise · autodrive (F)' },
  practice:  { name: 'Practice',      icon: '🎓', desc: 'Learn the controls, no pressure' },
  frame:     { name: 'Ambient Frame', icon: '🖼️', desc: 'Endless screensaver road trip · no HUD' },
  live:      { name: 'Live Road',     icon: '🔴', desc: 'Same road, same moment, for everyone' }
};
// graphics quality presets (sub-label shown on each chip)
const QOPTS = [['low', 'Low', 'Best performance'], ['med', 'Medium', 'Balanced'], ['high', 'High', 'Best visuals']];
const AOPTS = [['cel', 'Cel-Shaded', 'Inked comic look'], ['flat', 'Flat Low-Poly', 'Faceted polygon look'], ['real', 'Realistic', 'PBR materials, reflections']];

// Coin celebration: a short DOM confetti burst on a purchase/unlock. Self-contained (no
// CSS/HTML deps) so it works on the menu overlay and carries to the extension via game.js.
const CONFETTI_COLORS = ['#f4c542', '#e0709a', '#1f9c9c', '#00e5a0', '#c0392f', '#6a4fb0', '#e7ebf0'];
function coinCelebration() {
  if (Settings.reduceMotion) return;
  if (typeof document === 'undefined' || !document.body || typeof requestAnimationFrame !== 'function') return;
  const host = document.body;
  const cx = window.innerWidth / 2, cy = window.innerHeight * 0.32;
  const bits = [];
  for (let i = 0; i < 28; i++) {
    const d = document.createElement('div');
    const col = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    d.style.cssText = 'position:fixed;left:0;top:0;width:9px;height:9px;border-radius:2px;pointer-events:none;z-index:9999;' +
      'background:' + col + ';will-change:transform,opacity;';
    host.appendChild(d);
    const ang = (Math.PI * 2 * i) / 28 + (vfxRand() - 0.5) * 0.4;
    const spd = 240 + vfxRand() * 260;
    bits.push({ el: d, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 260, x: cx, y: cy, rot: vfxRand() * 360, vr: (vfxRand() - 0.5) * 720 });
  }
  let t = 0;
  const step = () => {
    const dt = 1 / 60; t += dt;
    bits.forEach(b => {
      b.vy += 900 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt;
      b.el.style.transform = `translate(${b.x}px,${b.y}px) rotate(${b.rot}deg)`;
      b.el.style.opacity = Math.max(0, 1 - t / 1.3);
    });
    if (t < 1.3) requestAnimationFrame(step);
    else bits.forEach(b => b.el.remove());
  };
  requestAnimationFrame(step);
}

// Repaint vehicle chips with lock/cost state + refresh coin balances (menu + win).
function refreshMenu() {
  const vc = document.getElementById('vehicle-choices');
  if (vc) vc.querySelectorAll('.choice').forEach(el => {
    const key = el.dataset.key, v = VEHICLES[key], locked = !isUnlocked(key);
    el.className = 'choice' + (key === selectedVehicle ? ' active' : '') + (locked ? ' locked' : '');
    el.innerHTML = `<div class="icon">${v.icon}</div><div class="name">${v.name}</div>` +
      (locked ? `<div class="lock">🔒 ${UNLOCK_COST[key]} coins</div>` : `<div class="desc">${v.desc}</div>`);
  });
  const lc = document.getElementById('livery-choices');
  if (lc) lc.querySelectorAll('.choice').forEach(el => {
    const liv = LIVERIES.find(l => l.id === el.dataset.key); if (!liv) return;
    const locked = !liveryUnlocked(liv.id), sel = Progress.livery === liv.id;
    el.className = 'choice livery' + (sel ? ' active' : '') + (locked ? ' locked' : '');
    const sw = liv.color == null
      ? 'background:repeating-linear-gradient(45deg,#888,#888 4px,#aaa 4px,#aaa 8px)'
      : 'background:#' + new THREE.Color(liv.color).getHexString();
    el.innerHTML = `<div class="swatch" style="${sw};height:18px;border-radius:6px;margin-bottom:5px;"></div>` +
      `<div class="name">${liv.name}</div>` +
      (locked ? `<div class="lock">🔒 ${liv.cost}</div>` : '');
  });
  const cb = document.getElementById('coin-bal-n'); if (cb) cb.textContent = Math.floor(Progress.coins);
}

function buildMenu() {
  if (!State.best && !Progress.coins) State.mode = 'practice';   // first-time player: gentle tutorial mode, not the failable Challenge
  const mc = document.getElementById('mode-choices');
  Object.entries(MODES).forEach(([key, m]) => {
    const el = document.createElement('div');
    el.className = 'choice' + (key === State.mode ? ' active' : '');
    el.dataset.key = key;
    el.innerHTML = `<div class="icon">${m.icon}</div><div class="name">${m.name}</div><div class="desc">${m.desc}</div>`;
    el.addEventListener('click', () => {
      State.mode = m.base || key; State.daily = key === 'daily';   // daily = time trial on today's seed
      mc.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
      const labels = { zen: 'Start Driving →', timetrial: 'Start Time Trial →', daily: 'Start Daily Route →', practice: 'Start Practice →', challenge: 'Start the Run →', frame: 'Start the Frame →', live: 'Join the Live Road →' };
      document.getElementById('start-btn').textContent = labels[key] || 'Start →';
    });
    mc.appendChild(el);
  });

  const vc = document.getElementById('vehicle-choices');
  Object.entries(VEHICLES).forEach(([key, v]) => {
    const el = document.createElement('div');
    el.className = 'choice';                 // so refreshMenu's selector finds it
    el.dataset.key = key;
    el.addEventListener('click', () => {
      if (!isUnlocked(key)) {                 // locked → try to buy it
        if (tryUnlock(key)) { showToast('🔓 ' + v.name + ' unlocked!', ''); playDing(); coinCelebration(); refreshMenu(); }
        else { showToast('🔒 Need ' + UNLOCK_COST[key] + ' coins', 'You have ' + Math.floor(Progress.coins)); return; }
      }
      selectedVehicle = key;
      vc.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
    });
    vc.appendChild(el);
  });

  // (re)paint vehicle chips with lock state + costs; also refreshes coin balances
  refreshMenu();

  const sc = document.getElementById('season-choices');
  Object.entries(SEASONS).forEach(([key, s]) => {
    const el = document.createElement('div');
    el.className = 'choice' + (key === selectedSeason ? ' active' : '');
    el.dataset.key = key;
    const c1 = '#' + new THREE.Color(s.ground).getHexString();
    const c2 = '#' + new THREE.Color(s.sky).getHexString();
    el.innerHTML = `<div class="name">${s.name}</div>
      <div class="swatch" style="background:linear-gradient(90deg,${c2},${c1})"></div>`;
    el.addEventListener('click', () => {
      selectedSeason = key;
      sc.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
    });
    sc.appendChild(el);
  });

  // livery / paint chips
  const lc = document.getElementById('livery-choices');
  if (lc) {
    LIVERIES.forEach(liv => {
      const el = document.createElement('div');
      el.className = 'choice livery';
      el.dataset.key = liv.id;
      el.style.minWidth = '74px'; el.style.padding = '8px 8px';
      el.addEventListener('click', () => {
        if (!liveryUnlocked(liv.id)) {
          if (tryUnlockLivery(liv.id)) { showToast('🎨 ' + liv.name + ' unlocked!', ''); playDing(); coinCelebration(); }
          else { showToast('🔒 Need ' + liv.cost + ' coins', 'You have ' + Math.floor(Progress.coins)); refreshMenu(); return; }
        }
        Progress.livery = liv.id; saveProgress();
        if (vehicleGroup && !State.running) { buildVehicle(); }   // live preview on the menu backdrop
        refreshMenu();
      });
      lc.appendChild(el);
    });
    refreshMenu();   // paint livery chips now that they exist (initial call ran before this)
  }

  const startLabels = { zen: 'Start Driving →', timetrial: 'Start Time Trial →', practice: 'Start Practice →', challenge: 'Start the Run →', frame: 'Start the Frame →', live: 'Join the Live Road →' };
  document.getElementById('start-btn').textContent = startLabels[State.mode] || 'Start →';

  // settings: volume slider + quality chips
  const vol = document.getElementById('vol'), volVal = document.getElementById('vol-val');
  vol.value = Math.round(Settings.volume * 100); volVal.textContent = vol.value;
  vol.addEventListener('input', () => { volVal.textContent = vol.value; setVolume(vol.value / 100); });
  const qc = document.getElementById('quality-choices');
  QOPTS.forEach(([key, label, desc]) => {
    const el = document.createElement('div');
    el.className = 'choice' + (key === Settings.quality ? ' active' : '');
    el.dataset.key = key;
    el.innerHTML = `<div class="name">${label}</div><div class="desc">${desc}</div>`;
    el.addEventListener('click', () => {
      setQuality(key);
      qc.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
      document.querySelectorAll('#p-quality .choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
    });
    qc.appendChild(el);
  });

  // reduced-motion chips (camera shake/roll, speed vignette, confetti, forced fullscreen)
  const mo = document.getElementById('motion-choices');
  if (mo) {
    [[false, 'Full motion', 'Shake, speed blur, effects'], [true, 'Reduced motion', 'Calmer camera, no effects']].forEach(([val, label, desc]) => {
      const el = document.createElement('div');
      el.className = 'choice' + (val === Settings.reduceMotion ? ' active' : '');
      el.dataset.key = String(val);
      el.innerHTML = `<div class="name">${label}</div><div class="desc">${desc}</div>`;
      el.addEventListener('click', () => {
        setReduceMotion(val);
        mo.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === String(val)));
      });
      mo.appendChild(el);
    });
  }

  // art-style chips (cel-shaded ↔ flat low-poly) — applies live
  const ac = document.getElementById('art-choices');
  if (ac) {
    AOPTS.forEach(([key, label, desc]) => {
      const el = document.createElement('div');
      el.className = 'choice' + (key === Settings.artStyle ? ' active' : '');
      el.dataset.key = key;
      el.innerHTML = `<div class="name">${label}</div><div class="desc">${desc}</div>`;
      el.addEventListener('click', () => {
        setArtStyle(key);
        ac.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
      });
      ac.appendChild(el);
    });
  }
  if (document.body) document.body.classList.toggle('flat', Settings.artStyle === 'flat');

  // --- in-drive pause menu controls ---
  const pVol = document.getElementById('p-vol'), pVolVal = document.getElementById('p-vol-val');
  pVol.addEventListener('input', () => { pVolVal.textContent = pVol.value; setVolume(pVol.value / 100); vol.value = pVol.value; volVal.textContent = pVol.value; });
  const pq = document.getElementById('p-quality');
  QOPTS.forEach(([key, label, desc]) => {
    const el = document.createElement('div');
    el.className = 'choice' + (key === Settings.quality ? ' active' : '');
    el.dataset.key = key;
    el.innerHTML = `<div class="name">${label}</div><div class="desc">${desc}</div>`;
    el.addEventListener('click', () => {
      setQuality(key);
      pq.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
      qc.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
    });
    pq.appendChild(el);
  });
  document.getElementById('pause-btn').addEventListener('click', togglePause);
  document.getElementById('resume-btn').addEventListener('click', () => { if (State.paused) togglePause(); });
  document.getElementById('pmenu-btn').addEventListener('click', () => {
    State.paused = false;
    document.getElementById('pause-menu').classList.remove('show');
    State.running = false;
    clearRunHud();
    saveProgress(); refreshMenu();
    document.getElementById('overlay').classList.remove('hidden');
    if (Audio.ctx) Audio.ctx.resume();
  });

  document.getElementById('best-val').textContent = (State.best / 1000).toFixed(2) + ' km';
  document.getElementById('start-btn').addEventListener('click', startGame);
  document.getElementById('replay-btn').addEventListener('click', () => {
    clearRunHud();
    saveProgress(); refreshMenu();
    document.getElementById('win-overlay').classList.remove('show');
    document.getElementById('overlay').classList.remove('hidden');
  });
  renderMissionList();
  buildAmbientMenu();
  buildWorldMenu();
  buildDock();                 // quick-start card + in-drive scenery dock (js/dock.js)
  makeChipsAccessible();
}
// Chips are divs: give them button semantics, keyboard focus, and an aria-pressed that tracks .active.
function makeChipsAccessible() {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  const sync = el => el.setAttribute('aria-pressed', el.classList.contains('active') ? 'true' : 'false');
  document.querySelectorAll('.choice').forEach(el => { el.setAttribute('role', 'button'); el.tabIndex = 0; sync(el); });
  new MutationObserver(ms => ms.forEach(m => { if (m.target.classList && m.target.classList.contains('choice')) sync(m.target); }))
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
}

function startGame() {
  // reset run state
  State.speed = 0; State.distance = 0; State.s = 0;
  State.carX = 0; State.carZ = 0; State.heading = 0;
  State.vx = 0; State.vz = 0; State.slip = 0;
  State.steer = 0;
  State.camMode = 0;
  State.prevSpeed = 0; State.pitchS = 0; State.rollS = 0; State.suspComp = 0; State.suspVel = 0;
  State._lastCoinD = 0;
  ROUTE_SEED = Math.floor(Math.random() * 1e6);   // a fresh, varied route every run
  State.jumpY = 0; State.vy = 0; State.airborne = false; State.falling = false; State._baseY = undefined;
  State.hold70 = 0; State.pondTime = 0; State.reverseDist = 0;
  State.launchT = 0; State.driftDist = 0; State._driftReward = 0;
  State.touchSteer = null; State.touchThrottle = null;
  State.wasMoving = false; State.offRoad = false; State.won = false;
  State.condition = 100; State.topSpeedRun = 0; State.nearMisses = 0; State.smashCount = 0;
  State.hold100 = 0; State.offRoadDist = 0; State.jumpCount = 0; State._wasAir = false;
  State._coinsStart = Progress.coins; dmgCool = 0;
  State.countdown = (State.mode === 'challenge' || State.mode === 'timetrial') ? 3.2 : 0;
  State.ttFinished = false; State.ttSampleT = 0; ghostRec = []; ttMile = 0;
  State.tutStep = -1; State.tutT = 0;
  window.__coneProg = '0/6';
  // Time Trial pins a fixed seed so the track (and your ghost) are identical every run.
  State.daily = State.daily && State.mode === 'timetrial';
  if (State.daily) { State.dailyYmd = dailyYmd(new Date()); pruneDailyKeys(State.dailyYmd); }
  ROUTE_SEED = (State.mode === 'timetrial') ? (State.daily ? dailySeed(State.dailyYmd) : TT_SEED) : Math.floor(Math.random() * 1e6);
  if (State.mode === 'live') ROUTE_SEED = liveSeed(Date.now());   // shared: everyone drives today's live road
  applyWorld();                                                   // road style + pinned world code (js/worldcode.js)
  resetOrigin();
  State.jumpY = 0; State.vy = 0; State.airborne = false;
  State.hold70 = 0; State.pondTime = 0; State.reverseDist = 0;
  Missions.reset();
  State.runStart = clock.elapsedTime;
  // Zen starts hands-off & objective-free; Challenge/Trial/Practice are manual
  State.autodrive = isCalmMode();
  document.getElementById('missions').style.display = (State.mode === 'challenge') ? 'block' : 'none';
  // minimap aids navigation in goal modes; off for zen/practice
  const navMode = (State.mode === 'challenge' || State.mode === 'timetrial');
  document.getElementById('minimap').style.display = (navMode && State.minimap) ? 'block' : 'none';
  showTutBanner(null);
  updateModePill();

  document.getElementById('win-overlay').classList.remove('show');

  if (State.mode === 'timetrial') loadGhost();
  buildWorld();
  buildVehicle();
  if (State.mode === 'timetrial') buildGhost();

  // place camera behind
  camera.position.set(0, 5.2, -11);
  if (State.mode === 'live') liveSeat(Date.now());   // jump to where the shared live drive is right now
  enterAmbient();                                    // HUD/camera/wake-lock for frame + live (no-op otherwise)

  initAudio();
  if (Audio.ctx && Audio.ctx.state === 'suspended') Audio.ctx.resume();

  State.running = true;
  State.paused = false;
  document.getElementById('overlay').classList.add('hidden');

  // briefing: orient the player to the mode they just started
  if (State.mode === 'challenge') showToast('🏁 ' + MISSIONS.length + ' objectives', 'First up: ' + MISSIONS[0].label);
  else if (State.mode === 'timetrial') showToast((State.daily ? '📅 Daily · ' : '⏱️ ') + (TT_DIST / 1000).toFixed(1) + ' km sprint', ghostData ? 'Beat your ghost: ' + fmtTime(ghostBestMs) : 'Set a time — a ghost saves for next run');
  else if (State.mode === 'practice') startTutorial();
  else if (isAmbientMode()) showAmbientIntro();
  else showToast('🌿 Zen Drive', 'Just cruise · F toggles autodrive');

  dockRunStart();                                    // scenery dock + help panel timer (js/dock.js)

  // try fullscreen (best effort; ignored if blocked)
  const el = document.documentElement;
  if (el.requestFullscreen && !Settings.reduceMotion) el.requestFullscreen().catch(() => {});
}

// persist best score + earned coins periodically
setInterval(() => {
  if (State.running) {
    const best = isAmbientMode() ? State.best : Math.max(State.best, State.distance);   // a screensaver can't set records
    if (best > State.best) {
      State.best = best;
      lsSet('openroads_best', best);
    }
    saveProgress();
  }
}, 2000);

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function boot() {
  if (typeof THREE === 'undefined') {
    document.getElementById('loader').textContent = 'Failed to load 3D engine. Check your connection.';
    return;
  }
  initThree();
  buildMenu();
  bindInput();
  // build a calm idle world behind the menu
  buildWorld();
  buildVehicle();
  // lay the road/terrain/scenery out once so the menu backdrop is composed
  const sp0 = samplePath(0);
  vehicleGroup.position.set(sp0.x, sp0.y, sp0.z);
  vehicleGroup.rotation.y = Math.atan2(sp0.hx, sp0.hz);
  updateTerrain(true);
  updateRoadRibbon();
  positionProps();
  updateScenery();
  camera.position.set(6, 4.5, -10);
  camera.lookAt(0, 1.4, 6);
  document.getElementById('loader').style.display = 'none';
  animate();
}

window.addEventListener('load', boot);
