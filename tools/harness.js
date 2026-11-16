// Headless smoke/behaviour harness for Open Roads.
// Stubs THREE + DOM with auto-vivifying Proxies so the REAL game physics runs in Node.
// Boots the game, drives each vehicle, and asserts missions complete + no runtime throws.
// Run: node --check game.js && node tools/harness.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// --- generic auto-stub: any property access returns a callable chainable Proxy ---
function autoStub() {
  const fn = function () { return autoStub(); };
  return new Proxy(fn, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;       // numeric/string coercion → 0/""
      if (p === 'then') return undefined;                  // not a thenable
      if (p in t) return t[p];
      if (p === 'length') return 0;
      return autoStub();
    },
    set() { return true; },
    apply() { return autoStub(); },
    construct() { return autoStub(); }
  });
}
const THREE = autoStub();

// Deterministic Math for the sandbox: a seeded PRNG replaces Math.random so the whole
// run is reproducible (procedural scenery/route placement no longer makes the harness
// flaky). All other Math.* methods pass through to the real implementation.
function seededMath() {
  let a = 0x9e3779b9 >>> 0;                          // fixed seed
  const rand = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const M = Object.create(Math);                     // inherit sin/cos/hypot/... ; override random
  M.random = rand;
  return M;
}

// Date whose now() can be frozen/advanced by the tests (live road pacing runs in simulated
// time, not wall time). Unfrozen it is the real clock.
const clockCtl = { frozen: null };
function fakeDate() {
  return class extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clockCtl.frozen == null ? Date.now() : clockCtl.frozen); }
    static now() { return clockCtl.frozen == null ? Date.now() : clockCtl.frozen; }
  };
}

// --- DOM stubs ---
function elStub() {
  return new Proxy({
    style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    dataset: {}, textContent: '', value: '0', innerHTML: '', children: [],
    appendChild() {}, removeChild() {}, addEventListener() {}, removeEventListener() {},
    querySelector() { return elStub(); }, querySelectorAll() { return []; },
    getContext() { return ctx2d(); }, requestFullscreen() { return Promise.resolve(); },
    focus() {}, getBoundingClientRect() { return { width: 1280, height: 800 }; }, remove() {}
  }, { get(t, p) { return p in t ? t[p] : autoStub(); }, set(t, p, v) { t[p] = v; return true; } });
}
function ctx2d() {
  // every method returns a gradient-like object so createRadialGradient().addColorStop() works
  const grad = { addColorStop() {} };
  return new Proxy({}, { get() { return () => grad; }, set() { return true; } });
}
const documentStub = new Proxy({
  getElementById() { return elStub(); }, querySelector() { return elStub(); },
  querySelectorAll() { return []; }, createElement() { return elStub(); },
  addEventListener() {}, body: elStub(), documentElement: elStub(), hidden: false
}, { get(t, p) { return p in t ? t[p] : autoStub(); } });

const listeners = {};
const windowStub = new Proxy({
  innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
  addEventListener(ev, fn) { listeners[ev] = fn; },
  AudioContext: undefined, webkitAudioContext: undefined,   // → initAudio bails (browser-only)
  requestAnimationFrame() { return 0; }
}, { get(t, p) { return p in t ? t[p] : autoStub(); }, set(t, p, v) { t[p] = v; return true; } });

const store = {};
const localStorageStub = {
  getItem(k) { return k in store ? store[k] : null; },
  setItem(k, v) { store[k] = String(v); },
  removeItem(k) { delete store[k]; }
};

const sandbox = {
  THREE, window: windowStub, document: documentStub,
  navigator: { maxTouchPoints: 0 },          // no getGamepads → pollGamepad returns early
  localStorage: localStorageStub,
  requestAnimationFrame() { return 0; },     // no-op: animate() runs once, no recursion
  cancelAnimationFrame() {},
  setInterval() { return 0; }, clearInterval() {}, setTimeout() { return 0; }, clearTimeout() {},
  performance: { now: () => 0 }, console, fetch: undefined, Math: seededMath(), JSON, Date: fakeDate(), Object, Array
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);

// Load game.js + the feature modules in the same order index.html does (shared global scope).
const MODULES = ['game.js', 'js/origin.js', 'js/daynight.js', 'js/weather.js', 'js/layout.js', 'js/layout-pieces.js',
                 'js/billboards.js', 'js/director.js', 'js/ambient.js', 'js/live.js'];
let code = MODULES.map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n;\n');
// expose internals + a season/vehicle setter (they're lexical consts/lets in game.js)
code += `
;globalThis.__game = {
  update: (typeof update !== 'undefined') ? update : null,
  startGame: (typeof startGame !== 'undefined') ? startGame : null,
  State: (typeof State !== 'undefined') ? State : null,
  Missions: (typeof Missions !== 'undefined') ? Missions : null,
  activeMissionIds: () => (typeof MISSIONS !== 'undefined') ? MISSIONS.map(m => m.id) : [],
  poolSize: () => (typeof MISSION_POOL !== 'undefined') ? MISSION_POOL.length : 0,
  completeAllActive: () => { if (typeof MISSIONS !== 'undefined') MISSIONS.slice().forEach(m => Missions.complete(m.id)); },
  setTraffic: (b) => { if (typeof trafficEnabled !== 'undefined') trafficEnabled = b; },
  trafficCount: () => (typeof trafficPool !== 'undefined') ? trafficPool.length : 0,
  // lateral offsets of every on-road obstacle — used to prove the centre corridor stays clear
  obstacleLanes: () => (typeof sceneryPool !== 'undefined')
    ? sceneryPool.filter(o => ['barricade', 'haybale', 'crate', 'barrel', 'ramp'].includes(o.kind)).map(o => o.side * o.off)
    : [],
  keys: (typeof keys !== 'undefined') ? keys : null,
  Settings: (typeof Settings !== 'undefined') ? Settings : null,
  Progress: (typeof Progress !== 'undefined') ? Progress : null,
  ghostData: () => ghostData,
  playGhost: (t) => playGhost(t),
  camShake: () => camShake,
  shakeCamera: (a, t) => shakeCamera(a, t),
  VEHICLES: (typeof VEHICLES !== 'undefined') ? VEHICLES : null,
  setVehicle: (v) => { selectedVehicle = v; },
  setSeason: (s) => { selectedSeason = s; },
  setMode: (m) => { State.mode = m; State.daily = false; },
  setDaily: () => { State.mode = 'timetrial'; State.daily = true; },
  routeSeed: () => ROUTE_SEED,
  dailyYmd, dailySeed, dailyKey, pruneDailyKeys, ttComplete, damageVehicle, failRun,
  DAILY, RUN_BONUS, MISSION_POOL, Progress, missions: () => MISSIONS,
  TT_DIST: (typeof TT_DIST !== 'undefined') ? TT_DIST : 2000,
  ghostStored: () => !!localStorage.getItem('openroads_tt_ghost_car'),
  hasGhost: () => (typeof ghostData !== 'undefined') && !!ghostData,
  // compare the O(1) scenery-height shortcut against the exact nearestPathInfo scan
  heightEquivMaxErr: () => {
    let maxErr = 0;
    for (let k = 0; k < 200; k++) {
      const s = (PATH.nodes[2].s) + k * 3.1;
      const sp = samplePath(s);
      for (const off of [2, 8, 16, 28, 45, 70]) {
        for (const side of [1, -1]) {
          const wx = sp.x + sp.nx * side * off, wz = sp.z + sp.nz * side * off;
          const err = Math.abs(heightFromPath(sp.y, off, wx, wz) - heightAt(wx, wz));
          if (err > maxErr) maxErr = err;
        }
      }
    }
    return maxErr;
  },
  // nearestPathInfo (hint + hill-climb + pruned scan) vs the original brute-force linear
  // scan, on random points near/far from the road, including after pathMaintain trims nodes.
  npiMaxErr: () => {
    const ref = (x, z) => {
      const n = PATH.nodes; let best = Infinity, bi = 0;
      for (let i = 0; i < n.length; i += 1) {
        const dx = x - n[i].x, dz = z - n[i].z, d2 = dx * dx + dz * dz;
        if (d2 < best) { best = d2; bi = i; }
      }
      const proj = (a, b) => {
        const abx = b.x - a.x, abz = b.z - a.z, L2 = abx * abx + abz * abz || 1e-9;
        let t = ((x - a.x) * abx + (z - a.z) * abz) / L2;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        const dx = x - (a.x + abx * t), dz = z - (a.z + abz * t);
        return { d2: dx * dx + dz * dz, t, a, b };
      };
      let sol = null;
      if (bi > 0) sol = proj(n[bi - 1], n[bi]);
      if (bi < n.length - 1) { const c = proj(n[bi], n[bi + 1]); if (!sol || c.d2 < sol.d2) sol = c; }
      const lf = (k) => sol.a[k] + (sol.b[k] - sol.a[k]) * sol.t;
      const nx = lf('nx'), nz = lf('nz');
      return { d: Math.sqrt(sol.d2), y: lf('y'), s: lf('s'), hx: lf('hx'), hz: lf('hz'), nx, nz,
               lateral: (x - lf('x')) * nx + (z - lf('z')) * nz };
    };
    let maxErr = 0, n = 0;
    for (let round = 0; round < 4; round++) {
      if (round) pathMaintain(PATH.nodes[0].s + PATH_BEHIND + 37 * round);   // shift node indices
      const N = PATH.nodes, s0 = N[0].s, span = N[N.length - 1].s - s0;
      for (let k = 0; k < 1500; k++) {
        const sp = samplePath(s0 + Math.random() * span);
        const lat = (Math.random() - 0.5) * (k % 3 === 0 ? 600 : 40);
        const x = sp.x + sp.nx * lat + (Math.random() - 0.5) * 6, z = sp.z + sp.nz * lat + (Math.random() - 0.5) * 6;
        const a = nearestPathInfo(x, z), b = ref(x, z);
        for (const f of ['d', 'y', 's', 'hx', 'hz', 'nx', 'nz', 'lateral']) maxErr = Math.max(maxErr, Math.abs(a[f] - b[f]));
        n++;
      }
    }
    return { maxErr, n };
  },
  // road-cover: terrain at the centerline must sit exactly the trench-depth (0.18m) below
  // the road elevation, so the ribbon always covers it (no green poke-through).
  roadCoverMaxErr: () => {
    let maxErr = 0;
    for (let k = 0; k < 200; k++) {
      const s = (PATH.nodes[2].s) + k * 3.1;
      const sp = samplePath(s);
      const err = Math.abs(heightAt(sp.x, sp.z) - (sp.y - 0.18));
      if (err > maxErr) maxErr = err;
    }
    return maxErr;
  },
  // perfect-driver helper: snap heading to the road tangent so a straight full-throttle
  // run stays on asphalt (otherwise the harness wanders off the procedural curves).
  // Match the game's own autodrive: aim along the tangent PLUS a centerline-return bias
  // (info.lateral * 0.02) so the driver stays on the road through curves instead of wandering
  // off (the game's autodrive does exactly this — see the autoOn branch in update()).
  followRoad: () => { const i = nearestPathInfo(State.carX, State.carZ); State.heading = Math.atan2(i.hx, i.hz) + i.lateral * 0.02; },
  // followRoad + an extra lateral bias so the test driver can dodge a blocking obstacle.
  ORIGIN, PATH, LAYOUT, PIECES, DN, WX, LIVE, sceneryPool: () => sceneryPool,
  rebaseCount: () => rebaseCount, rebaseWorld, heightAt, samplePath, nearestPathInfo,
  regionAt, regionAtIdx, placeName, sceneryHidden, layoutActiveCount, layoutSignature, padAtten,
  skyFactors, liveSeat, liveTargetS, liveHour, liveSeed, utcYmd, integratePath, weatherKindAt,
  sanitizeBillboardMsg, billboardCopy, isAmbientMode, NIGHT_MATS, nextShot, DIR,
  setTOD: (v) => setTimeOfDay(v), setRouteSeed: (v) => { ROUTE_SEED = v; },
  steerTo: (bias) => { const i = nearestPathInfo(State.carX, State.carZ); State.heading = Math.atan2(i.hx, i.hz) + i.lateral * 0.02 + (bias || 0); }
};`;

// corrupt saves present BEFORE boot: boot must survive and fall back to plain objects
store['openroads_unlocked'] = '5';
store['openroads_liveries'] = '[]';

let failures = 0;
function check(name, cond) { console.log((cond ? '  ✓ ' : '  ✗ ') + name); if (!cond) failures++; }

try {
  vm.runInContext(code, sandbox, { filename: 'game.js' });
} catch (e) {
  console.error('FATAL: game.js threw on load:', e && e.stack || e);
  process.exit(1);
}

// trigger boot (registered on window 'load')
try { if (listeners.load) listeners.load(); } catch (e) { console.error('FATAL: boot() threw:', e.stack || e); process.exit(1); }

const G = sandbox.__game;
check('internals exposed (update/State/Missions)', !!(G && G.update && G.State && G.Missions));

// scenery-height O(1) shortcut must match the exact nearestPathInfo scan (objects sit put)
try {
  G.setSeason('summer'); G.startGame();   // build a path to sample
  const err = G.heightEquivMaxErr();
  check(`heightFromPath matches heightAt (max err ${err.toFixed(3)}m < 0.5m)`, err < 0.5);
  const npi = G.npiMaxErr();
  check(`nearestPathInfo matches brute-force scan on ${npi.n} points (max err ${npi.maxErr.toExponential(1)} < 1e-6)`, npi.maxErr < 1e-6);
  G.startGame();                          // restore the path the npi check trimmed
  const cover = G.roadCoverMaxErr();
  check(`terrain at centerline sits 0.18m under road, no poke-through (max err ${cover.toFixed(3)}m < 0.02m)`, cover < 0.02);
} catch (e) { check('height-equivalence check ran', false); console.error(e.stack || e); }

const SEASONS = ['summer', 'spring', 'winter', 'monsoon', 'desert'];
const VEHS = ['car', 'bike', 'truck'];

function resetKeys(k) { for (const p in k) k[p] = false; }

// The challenge loop tests vehicle capability + mission logic — isolate it from traffic so a
// full-throttle run isn't knocked down by oncoming cars (traffic gets its own test below).
G.setTraffic(false);

for (const veh of VEHS) {
  for (const season of SEASONS) {
    G.setVehicle(veh); G.setSeason(season); G.setMode('challenge');
    try { G.startGame(); } catch (e) { console.error(`startGame threw (${veh}/${season})`, e.stack || e); failures++; continue; }
    const k = G.keys; const S = G.State;
    const tag = `${veh}/${season}`;
    let threw = null, maxKmh = 0;

    // Phase A — clean on-road full-throttle: verify top speed + speed missions still reachable
    resetKeys(k); k.up = true;
    for (let i = 0; i < 1400 && !threw; i++) {
      try { G.followRoad(); G.update(1 / 60); } catch (e) { threw = e; }
      maxKmh = Math.max(maxKmh, Math.abs(S.speed) * 3.6);
    }
    // Phase B — stress the new paths: drift/steer/brake noise must not throw or NaN
    for (let i = 0; i < 600 && !threw; i++) {
      k.up = !(i > 550); k.drift = (i % 120 > 90); k.left = (i % 120 > 60 && i % 120 < 100); k.brake = (i > 550);
      try { G.update(1 / 60); } catch (e) { threw = e; }
    }
    if (threw) { check(`${tag}: ran without throwing`, false); console.error('   ', threw.stack || threw); continue; }
    // top speed target scales with the vehicle (truck maxes at 160 km/h)
    const target = veh === 'truck' ? 120 : 130;
    check(`${tag}: reached >${target} km/h (was ${maxKmh.toFixed(0)})`, maxKmh > target);
    // pooled missions: whichever speed-type objectives were drawn this run must be completable
    // by plain full-throttle driving (the truck can't clear 150, so exclude that one for it).
    // speed targets scale with the vehicle's top speed, so speed150 is reachable for the truck too
    const SPEEDY = ['speed80', 'speed120', 'hold70', 'hold100', 'speed150'];
    const activeSpeedy = G.activeMissionIds().filter(id => SPEEDY.includes(id));
    check(`${tag}: drawn speed missions complete after driving (${activeSpeedy.join(',') || 'none'})`, activeSpeedy.every(id => G.Missions.done[id]));
    check(`${tag}: drift distance is finite`, Number.isFinite(S.driftDist));
    check(`${tag}: no NaN in position/speed`, Number.isFinite(S.carX) && Number.isFinite(S.carZ) && Number.isFinite(S.speed));
  }
}

// Mission pool: a run draws exactly 10 from a pool of >=18, and completing all 10 wins.
try {
  check(`missions: pool has >=18 (${G.poolSize()})`, G.poolSize() >= 18);
  G.setVehicle('car'); G.setSeason('summer'); G.setMode('challenge'); G.startGame();
  check(`missions: exactly 10 drawn (${G.activeMissionIds().length})`, G.activeMissionIds().length === 10);
  G.completeAllActive();
  check('missions: completing all drawn missions wins the run', G.Missions.count === 10 && G.State.won === true);
  // a second run should redraw (different seed → usually a different set)
  G.startGame();
  check('missions: redrawn on a new run (10 active)', G.activeMissionIds().length === 10);
} catch (e) { check('missions: pool/draw ran without throwing', false); console.error(e.stack || e); }

// Oncoming traffic: spawns in challenge/zen, absent in time-trial, and driving through it
// (centre lane) neither throws nor NaNs.
try {
  G.setTraffic(true);
  G.setVehicle('car'); G.setSeason('summer'); G.setMode('challenge'); G.startGame();
  check(`traffic: cars spawn in challenge (${G.trafficCount()})`, G.trafficCount() > 0);
  resetKeys(G.keys); G.keys.up = true;
  let threw = null;
  for (let i = 0; i < 1500 && !threw; i++) { try { G.followRoad(); G.update(1 / 60); } catch (e) { threw = e; } }
  check('traffic: driving among traffic does not throw', !threw);
  check('traffic: no NaN in position/speed with traffic', Number.isFinite(G.State.carX) && Number.isFinite(G.State.speed));
  if (threw) console.error(threw.stack || threw);
  G.setMode('timetrial'); G.startGame();
  check('traffic: excluded from time trial', G.trafficCount() === 0);
  G.setMode('challenge');   // leave in a normal mode
} catch (e) { check('traffic: ran without throwing', false); console.error(e.stack || e); }

// On-road obstacles must leave a clear centre corridor (never sit on/near the centreline), so
// a car driving straight down the middle always has a passable path.
try {
  G.setVehicle('car'); G.setSeason('summer'); G.setMode('challenge'); G.startGame();
  const lanes = G.obstacleLanes();
  const minAbs = lanes.length ? Math.min(...lanes.map(Math.abs)) : 99;
  check(`obstacles: none block the centre corridor (min |lane| ${minAbs.toFixed(2)}m > 2.5m, n=${lanes.length})`, lanes.length === 0 || minAbs > 2.5);
} catch (e) { check('obstacles: corridor check ran', false); console.error(e.stack || e); }

// Zen mode smoke — clean keys, autodrive should cruise up to a steady speed
G.setVehicle('car'); G.setSeason('summer'); G.setMode('zen');
try {
  G.startGame();
  resetKeys(G.keys);
  for (let i = 0; i < 800; i++) G.update(1 / 60);
  check('zen: autodrive cruises (speed>5) without throwing', Number.isFinite(G.State.speed) && G.State.speed > 5);
} catch (e) { check('zen: ran without throwing', false); console.error(e.stack || e); }

// Time Trial — drive the fixed track to the finish; a ghost should be saved
try {
  localStorageStub.removeItem('openroads_tt_ghost_car'); localStorageStub.removeItem('openroads_tt_best_car');
  G.setVehicle('car'); G.setSeason('summer'); G.setMode('timetrial');
  G.startGame();
  resetKeys(G.keys); G.keys.up = true;
  let threw = null;
  // Drive the fixed TT route to the finish. The driver isn't naive: if distance stalls
  // (a scenery obstacle drifted onto the racing line), it dodges laterally for a beat and
  // re-aims — otherwise the non-steering follower could ram an immovable prop forever.
  let lastD = 0, stuckStreak = 0, dodge = 0, dodgeDir = 1;
  for (let i = 0; i < 9000 && !G.State.ttFinished && !threw; i++) {
    if (dodge > 0) { G.steerTo(dodgeDir * 0.55); dodge--; } else { G.followRoad(); }
    try { G.update(1 / 60); } catch (e) { threw = e; }
    if (i % 90 === 89) {                                  // ~1.5s cadence
      if (G.State.distance - lastD < 6) { stuckStreak++; dodge = 60; dodgeDir = -dodgeDir; }
      else stuckStreak = 0;
      lastD = G.State.distance;
    }
  }
  if (threw) { check('timetrial: ran without throwing', false); console.error(threw.stack || threw); }
  else {
    check(`timetrial: reached the ${(G.TT_DIST/1000).toFixed(1)}km finish (dist ${(G.State.distance).toFixed(0)}m)`, G.State.ttFinished);
    check('timetrial: ghost saved to localStorage after first run', G.ghostStored());
  }
  // second run: the saved ghost should load and replay without throwing
  G.startGame();
  check('timetrial: saved ghost loads on the next run', G.hasGhost());
  resetKeys(G.keys); G.keys.up = true;
  let threw2 = null;
  for (let i = 0; i < 400 && !threw2; i++) { try { G.followRoad(); G.update(1 / 60); } catch (e) { threw2 = e; } }
  check('timetrial: ghost replay runs without throwing', !threw2 && Number.isFinite(G.State.carX));
  if (threw2) console.error(threw2.stack || threw2);
} catch (e) { check('timetrial: ran without throwing', false); console.error(e.stack || e); }

// Analog touch input — driving via State.touchSteer/touchThrottle (the mobile joystick path)
try {
  G.setVehicle('car'); G.setSeason('summer'); G.setMode('zen'); G.startGame();
  const k = G.keys; const S = G.State; resetKeys(k); S.autodrive = false;
  let threw = null, maxKmh = 0, headingStart = S.heading;
  for (let i = 0; i < 400 && !threw; i++) {
    S.touchThrottle = 0.9;                       // analog gas
    S.touchSteer = (i > 150) ? -0.7 : 0;         // analog steer after a bit
    if (i > 150) { k.left = false; k.right = true; } // joystick would set these too
    k.up = true;
    try { G.update(1 / 60); } catch (e) { threw = e; }
    maxKmh = Math.max(maxKmh, Math.abs(S.speed) * 3.6);
  }
  check('analog: throttle/steer drive the car without throwing', !threw && Number.isFinite(S.carX));
  check(`analog: car accelerated via touchThrottle (${maxKmh.toFixed(0)} km/h)`, maxKmh > 40);
  check('analog: car turned via touchSteer', Math.abs(S.heading - headingStart) > 0.2);
  if (threw) console.error(threw.stack || threw);
} catch (e) { check('analog: ran without throwing', false); console.error(e.stack || e); }

// Practice — tutorial should advance through its steps as inputs are performed
try {
  G.setVehicle('car'); G.setSeason('summer'); G.setMode('practice');
  G.startGame();
  const k = G.keys; const S = G.State; let threw = null;
  check('practice: tutorial starts at step 0', S.tutStep === 0);
  resetKeys(k); k.up = true;                          // step 0: accelerate
  for (let i = 0; i < 200 && S.tutStep === 0 && !threw; i++) { try { G.update(1/60); } catch (e) { threw = e; } }
  check('practice: advanced past "accelerate" step', S.tutStep !== 0 || threw);
  // exercise steer/brake/drift/camera so the walkthrough can progress without throwing
  for (let i = 0; i < 1200 && !threw; i++) {
    k.up = (i % 100 < 70); k.left = (i % 120 < 60); k.drift = (i % 120 >= 60); k.brake = (i % 200 > 180);
    if (i === 600) S.camMode = (S.camMode + 1) % 3;
    try { G.update(1/60); } catch (e) { threw = e; }
  }
  check('practice: walkthrough ran without throwing', !threw);
  if (threw) console.error(threw.stack || threw);
} catch (e) { check('practice: ran without throwing', false); console.error(e.stack || e); }

// Corrupt saves: boot survived (we got here); unlocked/liveries fell back to plain objects
check('corrupt unlocked ("5") / liveries ("[]") fall back to plain objects',
  G.Progress.unlocked && typeof G.Progress.unlocked === 'object' && !Array.isArray(G.Progress.unlocked) &&
  typeof G.Progress.liveries === 'object' && !Array.isArray(G.Progress.liveries));

// Corrupt ghost JSON must never reach playGhost's math
for (const bad of ['{"dt":0.1,"samples":[null,1]}', '{"dt":0,"samples":[[1,2,3]]}', '{"dt":0.1,"samples":[[1,2,"x"]]}',
                   '{"dt":0.1,"samples":[[1,2]]}', '{"dt":-1,"samples":[[1,2,3]]}', 'not json']) {
  try {
    store['openroads_tt_ghost_car'] = bad;
    G.setVehicle('car'); G.setMode('timetrial'); G.startGame();
    let threw = null; try { G.playGhost(1.3); G.update(1 / 60); } catch (e) { threw = e; }
    check('corrupt ghost ' + bad.slice(0, 30) + ' → ghostData null, no throw', !G.ghostData() && !threw);
  } catch (e) { check('corrupt ghost ' + bad.slice(0, 30) + ' did not throw', false); console.error(e.stack || e); }
}
try {
  store['openroads_tt_ghost_car'] = '{"dt":0.1,"samples":[[0,0,0],[1,1,0.1]]}';
  G.startGame(); G.playGhost(0.05);
  check('valid ghost is still accepted', !!G.ghostData());
} catch (e) { check('valid ghost accepted', false); console.error(e.stack || e); }

// Focus loss: blur clears held keys/touch and pauses an active run
try {
  G.setMode('zen'); G.startGame();
  G.keys.up = true; G.keys.left = true; G.State.touchSteer = 0.5; G.State.touchThrottle = 1;
  listeners.blur();
  check('blur clears keys + touch inputs', !G.keys.up && !G.keys.left && G.State.touchSteer === null && G.State.touchThrottle === null);
  check('blur pauses the active run', G.State.paused === true);
} catch (e) { check('blur handling ran', false); console.error(e.stack || e); }

// Reduced motion: shakeCamera becomes a no-op
try {
  G.Settings.reduceMotion = false; G.shakeCamera(0.5, 'roll');
  const on = G.camShake();
  G.Settings.reduceMotion = true;
  const before = G.camShake(); G.shakeCamera(0.5, 'roll');
  check('shakeCamera works with full motion', on > 0);
  check('reduceMotion makes shakeCamera a no-op', G.camShake() === before);
  G.Settings.reduceMotion = false;
} catch (e) { check('reduceMotion check ran', false); console.error(e.stack || e); }

// ---- gameplay tuning (daily route, seasons, vehicles, missions, economy) ----
// Daily Route: seed is a pure function of the date; different dates → different tracks.
try {
  const d1 = G.dailyYmd(new Date(2026, 10, 5)), d2 = G.dailyYmd(new Date(2026, 10, 6));
  check(`daily: YYYYMMDD from local date (${d1})`, d1 === 20261105 && d2 === 20261106);
  check('daily: seed deterministic for a date', G.dailySeed(d1) === G.dailySeed(20261105));
  check(`daily: seed differs across dates (${G.dailySeed(d1)} vs ${G.dailySeed(d2)})`, G.dailySeed(d1) !== G.dailySeed(d2));
  G.setVehicle('car'); G.setSeason('summer'); G.setDaily(); G.startGame();
  const today = G.dailyYmd(new Date());
  check('daily: run uses today\'s seed', G.routeSeed() === G.dailySeed(today));
  // pruning: only the newest DAILY.keepDays dates survive; today always kept
  const old = [20000101, 20000102, 20000103];
  old.forEach(d => { localStorageStub.setItem(G.dailyKey('best', d, 'car'), '60'); localStorageStub.setItem(G.dailyKey('ghost', d, 'truck'), '{}'); });
  localStorageStub.setItem('openroads_daily_dates', JSON.stringify(old.concat(['junk', 1])));
  G.pruneDailyKeys(today);
  const idx = JSON.parse(localStorageStub.getItem('openroads_daily_dates'));
  check(`daily: index pruned to ${G.DAILY.keepDays} (${idx})`, idx.length === G.DAILY.keepDays && idx[0] === today && idx[1] === 20000103);
  check('daily: older best/ghost keys removed', !localStorageStub.getItem(G.dailyKey('best', 20000101, 'car')) && !localStorageStub.getItem(G.dailyKey('ghost', 20000102, 'truck')));
  check('daily: previous day kept', !!localStorageStub.getItem(G.dailyKey('best', 20000103, 'car')));
  // completion: best stored under today's key; bonus paid only on the first finish today
  localStorageStub.removeItem('openroads_daily_bonus');
  let c0 = G.Progress.coins; G.ttComplete(); const first = G.Progress.coins - c0;
  check('daily: best saved under today\'s key', localStorageStub.getItem(G.dailyKey('best', today, 'car')) !== null);
  G.setDaily(); G.startGame();
  c0 = G.Progress.coins; G.ttComplete(); const second = G.Progress.coins - c0;
  check(`daily: one-time bonus (+${first} then +${second})`, first - second === G.DAILY.bonus);
  check('daily: plain time trial still uses its fixed track', (G.setMode('timetrial'), G.startGame(), G.routeSeed() !== G.dailySeed(today)));
} catch (e) { check('daily: ran without throwing', false); console.error(e.stack || e); }

// Season roadGrip: same sideways slide, winter realigns velocity less than summer.
try {
  const slideLeft = (season) => {
    G.setVehicle('car'); G.setSeason(season); G.setMode('zen'); G.startGame();
    const S = G.State; resetKeys(G.keys); S.autodrive = false;
    S.speed = 25; S.heading = 0; S.vx = 8; S.vz = 25; S.gripMod = 1;
    G.update(1 / 60);
    return Math.abs(S.vx);
  };
  const su = slideLeft('summer'), wi = slideLeft('winter');
  check(`seasons: winter keeps more sideways slide than summer (${wi.toFixed(3)} > ${su.toFixed(3)})`, wi > su);
} catch (e) { check('seasons: grip check ran', false); console.error(e.stack || e); }

// Vehicle identity: same hit, truck loses less condition than the car.
try {
  const hit = (veh) => { G.setVehicle(veh); G.setSeason('summer'); G.setMode('challenge'); G.startGame(); G.damageVehicle(10); return 100 - G.State.condition; };
  const car = hit('car'), truck = hit('truck'), bike = hit('bike');
  check(`vehicles: truck takes less crash damage than car (${truck} < ${car})`, truck < car);
  check(`vehicles: bike takes more crash damage than car (${bike} > ${car})`, bike > car);
  check('vehicles: truck smashes at lower speed, pays more', G.VEHICLES.truck.smashMs < G.VEHICLES.car.smashMs && G.VEHICLES.truck.smashCoins > G.VEHICLES.car.smashCoins);
} catch (e) { check('vehicles: damage check ran', false); console.error(e.stack || e); }

// Missions: tiered rewards sum correctly; truck speed targets scaled; bronze finish at 7/10.
try {
  check('missions: every pool entry has a 15/25/45 reward', G.MISSION_POOL.every(m => [15, 25, 45].includes(m.reward)));
  G.setVehicle('car'); G.setSeason('summer'); G.setMode('challenge'); G.startGame();
  const expect = G.missions().reduce((a, m) => a + m.reward, 0) + G.RUN_BONUS.full;
  let c0 = G.Progress.coins; G.completeAllActive();
  check(`missions: rewards + full bonus sum (${G.Progress.coins - c0} = ${expect})`, G.Progress.coins - c0 === expect);
  G.setVehicle('truck'); G.startGame();
  check('missions: truck speed targets scale under its top speed', G.missions().filter(m => m.kmh).every(m => m.kmh < G.VEHICLES.truck.maxSpeed && !m.label.includes('{')));
  const bronzeRun = (n) => {
    G.setVehicle('car'); G.startGame();
    G.missions().slice(0, n).forEach(m => G.Missions.complete(m.id));
    const c = G.Progress.coins; G.failRun(); return G.Progress.coins - c;
  };
  check(`missions: bronze bonus at ${G.RUN_BONUS.bronzeAt}/10`, bronzeRun(7) === G.RUN_BONUS.bronze);
  check('missions: no bronze at 6/10', bronzeRun(6) === 0);
} catch (e) { check('missions: reward/bronze check ran', false); console.error(e.stack || e); }

// Zen economy: crossing a 500 m coin boundary pays 10 distance coins when driving manually, but
// only ZEN_AUTODRIVE_COIN_RATE of that while autodrive holds the throttle. One frame, so other
// coin sources (near-misses, smashes) can't pollute the measurement.
try {
  const zenStep = (auto) => {
    G.setTraffic(false); G.setVehicle('car'); G.setSeason('summer'); G.setMode('zen'); G.startGame();
    const S = G.State; resetKeys(G.keys); S.autodrive = auto; G.keys.up = !auto;
    S.speed = S.vz = 20; S.distance = 499.9; S._lastCoinD = 0;
    const c = G.Progress.coins; G.update(1 / 60); return G.Progress.coins - c;
  };
  const auto = zenStep(true), manual = zenStep(false);
  check(`zen: autodrive earns 25% distance coins (${auto} vs manual ${manual})`, manual === 10 && auto === 2.5);
} catch (e) { check('zen: economy check ran', false); console.error(e.stack || e); }


// ---- Endless road: floating origin, regions, layout, live road, day/night ----
// Rebase invariance: shifting the world must not change any terrain height or road shape.
try {
  G.setTraffic(true); G.setVehicle('car'); G.setSeason('summer'); G.setMode('zen'); G.startGame();
  const sp = G.samplePath(300), px = sp.x + sp.nx * 40, pz = sp.z + sp.nz * 40;
  const h0 = G.heightAt(px, pz), rx = sp.x, rz = sp.z;
  G.rebaseWorld(1024, -2048);
  const h1 = G.heightAt(px - 1024, pz + 2048), sp1 = G.samplePath(300);
  check(`origin: terrain height unchanged by rebase (Δ ${Math.abs(h1 - h0).toExponential(1)} < 1e-6)`, Math.abs(h1 - h0) < 1e-6);
  check('origin: road shifted by exactly the rebase offset', Math.abs(sp1.x - (rx - 1024)) < 1e-9 && Math.abs(sp1.z - (rz + 2048)) < 1e-9);
  check('origin: ORIGIN accumulates the offset', G.ORIGIN.x === 1024 && G.ORIGIN.z === -2048);
} catch (e) { check('origin: rebase check ran', false); console.error(e.stack || e); }

// Live road geometry: integratePath must reproduce pathPush exactly (all clients agree).
try {
  G.setMode('zen'); G.startGame();
  sandbox.__pm = 1200; vm.runInContext('pathMaintain(__pm)', sandbox);
  const node = G.PATH.nodes.find(n => n.s === 1200), a = G.integratePath(1200);
  check(`live: integratePath matches the generated road (Δ ${Math.hypot(node.x - a.x, node.z - a.z).toExponential(1)})`,
    !!node && Math.abs(node.x - a.x) < 1e-9 && Math.abs(node.z - a.z) < 1e-9 && Math.abs(node.head - a.head) < 1e-12);
} catch (e) { check('live: integratePath check ran', false); console.error(e.stack || e); }

// Regions: never the same region twice in a row; towns occur; names deterministic.
try {
  G.setRouteSeed(4242);
  const seasons = ['summer', 'spring', 'winter', 'monsoon', 'desert'];
  let repeats = 0, towns = 0;
  seasons.forEach(se => { G.setSeason(se); for (let k = 1; k < 300; k++) { if (G.regionAtIdx(k) === G.regionAtIdx(k - 1)) repeats++; if (G.regionAtIdx(k) === 'town') towns++; } });
  check(`regions: no back-to-back repeats (${repeats})`, repeats === 0);
  check(`regions: towns appear along the route (${towns} in 1500 regions)`, towns > 100);
  check('regions: place names deterministic for a seed', G.placeName(17) === G.placeName(17) && /^[A-Z][a-z]+$/.test(G.placeName(17)));
  G.setSeason('desert');
  check('regions: desert never rolls farmland/forest', [...Array(300).keys()].every(k => !['farmland', 'forest'].includes(G.regionAtIdx(k))));
  G.setSeason('summer');
} catch (e) { check('regions: check ran', false); console.error(e.stack || e); }

// Ambient modes hide on-road hazards; challenge keeps them.
try {
  G.setMode('challenge'); G.startGame();
  const ob = { kind: 'barricade', s: 100 };
  const inChallenge = G.sceneryHidden(ob);
  G.setMode('frame'); G.startGame();
  check('ambient: on-road obstacles hidden in Frame, kept in Challenge', G.sceneryHidden(ob) === true && inChallenge === false);
  check('ambient: frame is an ambient mode, zen is not', G.isAmbientMode() && (G.setMode('zen'), !G.isAmbientMode()));
} catch (e) { check('ambient: hazard visibility check ran', false); console.error(e.stack || e); }

// Endless soak: 30 simulated minutes of Ambient Frame autodrive. Everything must stay bounded.
try {
  // Frozen, advancing clock: weather follows wall-clock slots and its particle swaps draw from the
  // shared Math.random, so a real clock would make the route (and this test) non-deterministic.
  clockCtl.frozen = Date.UTC(2026, 10, 16, 13, 0, 0);
  G.setTraffic(true); G.setVehicle('car'); G.setSeason('summer'); G.setMode('frame'); G.startGame();
  resetKeys(G.keys);
  const S = G.State, poolN = G.sceneryPool().length, glowN = G.NIGHT_MATS.length;
  const layoutCap = Object.values(G.LAYOUT.pools).reduce((n, p) => n + p.length, 0);
  const coins0 = G.Progress.coins, best0 = S.best, hour0 = G.DN.hour;
  let hour1 = hour0;
  let maxPath = 0, maxPads = 0, maxAbs = 0, maxActive = 0, maxRoadD = 0, threw = null;
  const t0 = Date.now(), FR = 30 * 60 * 30;
  for (let i = 0; i < FR && !threw; i++) {
    clockCtl.frozen += 1000 / 30;
    try { G.update(1 / 30); } catch (e) { threw = e; }
    if (i === 1800) hour1 = G.DN.hour;                    // after 60 s
    if (i % 300 === 0) {
      maxPath = Math.max(maxPath, G.PATH.nodes.length); maxPads = Math.max(maxPads, G.LAYOUT.pads.length);
      maxAbs = Math.max(maxAbs, Math.abs(S.carX), Math.abs(S.carZ)); maxActive = Math.max(maxActive, G.layoutActiveCount());
      maxRoadD = Math.max(maxRoadD, G.nearestPathInfo(S.carX, S.carZ).d);
    }
  }
  clockCtl.frozen = null;
  if (threw) console.error(threw.stack || threw);
  check(`soak: 30 min of Frame autodrive ran without throwing (${((Date.now() - t0) / 1000).toFixed(1)}s, ${(S.distance / 1000).toFixed(1)} km)`, !threw && S.distance > 25000);
  check(`soak: world rebased ${G.rebaseCount()}× and the car stayed near the origin (max |xz| ${maxAbs.toFixed(0)}m)`, G.rebaseCount() >= 10 && maxAbs < 2048 + 200);
  check(`soak: autodrive stayed on the road (max ${maxRoadD.toFixed(1)}m from centre)`, maxRoadD < 6.5);
  check(`soak: path buffer bounded (${maxPath} nodes)`, maxPath < 200);
  check(`soak: pools fixed — scenery ${G.sceneryPool().length}/${poolN}, layout active ${maxActive}/${layoutCap}, pads ≤ ${maxPads}`,
    G.sceneryPool().length === poolN && maxActive <= layoutCap && maxPads < 60);
  check(`soak: no night-material leak (${G.NIGHT_MATS.length} == ${glowN})`, G.NIGHT_MATS.length === glowN);
  check('soak: screensaver earns no coins and sets no record', G.Progress.coins === coins0 && S.best === best0);
  check(`soak: the day advances 0.8 h per real minute (${hour0.toFixed(2)}h → ${hour1.toFixed(2)}h)`, Math.abs(((hour1 - hour0 + 24) % 24) - 0.8) < 0.01);
  check('soak: no NaN after 30 min', Number.isFinite(S.carX) && Number.isFinite(S.carZ) && Number.isFinite(S.speed) && Number.isFinite(S.s));
  check(`soak: layout spawned set-pieces (${G.layoutActiveCount()} active)`, G.layoutActiveCount() > 5);
} catch (e) { check('soak: ran without throwing', false); console.error(e.stack || e); }

// Live road: two "clients" seated at the same instant agree on origin + layout; pacer tracks.
try {
  G.setVehicle('car'); G.setSeason('summer'); G.setMode('live'); G.startGame();
  const now = Date.now();
  G.liveSeat(now); const o1 = { x: G.ORIGIN.x, z: G.ORIGIN.z }, sig1 = G.layoutSignature();
  G.liveSeat(now); const sig2 = G.layoutSignature();
  check('live: identical origin + set-piece layout for the same instant', o1.x === G.ORIGIN.x && o1.z === G.ORIGIN.z && sig1 === sig2 && sig1.length > 10);
  check('live: seed + hour are pure functions of the clock', G.liveSeed(now) === G.liveSeed(now) && G.liveHour(now) === G.liveHour(now));
  resetKeys(G.keys);
  clockCtl.frozen = Date.UTC(2026, 10, 16, 15, 0, 0);    // simulated clock: advances with the sim
  G.liveSeat(clockCtl.frozen);
  let maxErr = 0;
  for (let i = 0; i < 2700; i++) {                         // 90 s
    clockCtl.frozen += 1000 / 30; G.update(1 / 30);
    if (i > 300) maxErr = Math.max(maxErr, Math.abs(G.liveTargetS(clockCtl.frozen) - G.State.s));
  }
  check(`live: car holds the shared live position (max err ${maxErr.toFixed(1)}m < 40)`, maxErr < 40);
  G.State.carX += 5000;                                    // wander far off → must re-seat
  for (let i = 0; i < 40; i++) { clockCtl.frozen += 1000 / 30; G.update(1 / 30); }
  check('live: wandering off re-seats onto the live road', Math.abs(G.liveTargetS(clockCtl.frozen) - G.State.s) < 60);
  clockCtl.frozen = null;
} catch (e) { check('live: ran without throwing', false); console.error(e.stack || e); }

// Day/night factors + time-of-day setting; billboard sanitising.
try {
  const n = G.skyFactors(0), d = G.skyFactors(12), du = G.skyFactors(18);
  check(`daynight: midnight is night (${n.night.toFixed(2)}), noon is day (${d.day.toFixed(2)}), 18:00 is dusk (${du.dusk.toFixed(2)})`, n.night > 0.95 && d.day > 0.95 && du.dusk > 0.9);
  G.setTOD('night'); G.setMode('challenge'); G.startGame();
  check('daynight: "Night" setting applies in Challenge', Math.abs(G.DN.hour - 23) < 1e-9);
  G.setTOD('auto'); G.startGame();
  check('daynight: "Auto" keeps Challenge at noon', Math.abs(G.DN.hour - 11) < 1e-9);
  const clean = G.sanitizeBillboardMsg('Hi\u0000\u0007 there\n' + 'x'.repeat(80));
  check(`billboards: message sanitised + capped (${JSON.stringify(clean.slice(0, 20))}…, ${clean.length} chars)`, clean.length <= 40 && !/[\u0000-\u001f]/.test(clean));
} catch (e) { check('daynight/billboards: check ran', false); console.error(e.stack || e); }

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
