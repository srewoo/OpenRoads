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
  performance: { now: () => 0 }, console, fetch: undefined, Math: seededMath(), JSON, Date, Object, Array
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);

let code = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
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
  VEHICLES: (typeof VEHICLES !== 'undefined') ? VEHICLES : null,
  setVehicle: (v) => { selectedVehicle = v; },
  setSeason: (s) => { selectedSeason = s; },
  setMode: (m) => { State.mode = m; },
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
  steerTo: (bias) => { const i = nearestPathInfo(State.carX, State.carZ); State.heading = Math.atan2(i.hx, i.hz) + i.lateral * 0.02 + (bias || 0); }
};`;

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
    const SPEEDY = ['speed80', 'speed120', 'hold70', 'hold100'].concat(veh === 'truck' ? [] : ['speed150']);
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

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
