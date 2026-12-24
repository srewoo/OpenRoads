// ---------------------------------------------------------------------------
// Road styles + shareable world codes.
//
// A "world" is (location, road style, route seed). Locations live in js/locations.js. The style reshapes the procedural route through the
// ROUTE multipliers in game.js (bend tightness, hill height) and sets the road width; the seed
// picks which road you get. Together they encode to a short code such as  W-9K2F  that a
// player can copy, paste into the menu, or open as a link (index.html#W-9K2F). Coast and
// Alpine worlds carry a location letter in front (CW-9K2F, AW-9K2F); a code without one is
// Rolling Hills, so codes shared before locations existed still open the same road.
//
// Same code ⇒ same road shape, hills, rivers, regions and set-pieces (all pure hashes of
// ROUTE_SEED). Loose roadside props are still scattered with Math.random, so they differ.
//
// Time Trial, Daily Route and Live Road keep their own fixed seeds on the Normal style: ghosts,
// daily bests and the shared live position all depend on everyone driving one identical road.
// ---------------------------------------------------------------------------
const ROAD_STYLES = {
  casual:   { letter: 'C', name: 'Casual',   desc: 'Wide, gentle sweeps', curvAmp: 0.6,  curvFreq: 0.8, curvMax: 0.004, elevAmp: 0.7,  width: 14 },
  normal:   { letter: 'N', name: 'Normal',   desc: 'The classic mix',     curvAmp: 1,    curvFreq: 1,   curvMax: 0.006, elevAmp: 1,    width: 13 },
  winding:  { letter: 'W', name: 'Winding',  desc: 'Narrow, tight bends', curvAmp: 2.6,  curvFreq: 2.4, curvMax: 0.016, elevAmp: 1.15, width: 10 },
  straight: { letter: 'S', name: 'Straight', desc: 'Flat, open highway',  curvAmp: 0.12, curvFreq: 1,   curvMax: 0.001, elevAmp: 0.35, width: 16 }
};
const WORLD_SEED_MAX = 1e6;                       // startGame draws seeds in [0, 1e6)
const WORLD_CODE_RE = /^([HCA]?)([CNWS])-([0-9A-Z]{1,4})$/;
const WORLD_MODES = ['challenge', 'zen', 'practice', 'frame'];
const AUTO_LAT_ACCEL = 4;                         // m/s² autodrive allows itself through a bend

// pinnedSeed: seed typed/pasted/linked by the player (null = fresh road each run).
// activeStyle/activeCode: what the current run was actually built with.
const WORLD = { pinnedSeed: null, activeStyle: 'normal', activeLoc: 'hills', activeCode: '' };

Settings.roadStyle = (() => { const v = lsGet('openroads_roadstyle', 'normal'); return ROAD_STYLES[v] ? v : 'normal'; })();

function setRoadStyle(key) {
  if (!ROAD_STYLES[key]) return;
  Settings.roadStyle = key;
  lsSet('openroads_roadstyle', key);
}
function worldIsCustom() { return WORLD_MODES.includes(State.mode); }

function encodeWorld(styleKey, seed, locKey) {
  const loc = locKey && locKey !== 'hills' ? LOCATIONS[locKey].letter : '';
  return loc + ROAD_STYLES[styleKey].letter + '-' + seed.toString(36).toUpperCase();
}
// Accepts a bare code or a pasted link (anything up to the last '#' is dropped). Returns
// { style, seed, loc } or null — untrusted input, so the shape and the seed range are both checked.
function parseWorldCode(raw) {
  if (typeof raw !== 'string') return null;
  const m = WORLD_CODE_RE.exec(raw.slice(raw.lastIndexOf('#') + 1).trim().toUpperCase());
  if (!m) return null;
  const seed = parseInt(m[3], 36);
  if (!(seed >= 0 && seed < WORLD_SEED_MAX)) return null;
  const style = Object.keys(ROAD_STYLES).find(k => ROAD_STYLES[k].letter === m[2]);
  const loc = m[1] ? Object.keys(LOCATIONS).find(k => LOCATIONS[k].letter === m[1]) : 'hills';
  return { style, seed, loc };
}
function pinWorld(seed) { WORLD.pinnedSeed = (Number.isInteger(seed) && seed >= 0 && seed < WORLD_SEED_MAX) ? seed : null; }

// Called by startGame() once the mode's default seed is chosen, before the world is built.
function applyWorld() {
  const custom = worldIsCustom();
  const key = custom ? Settings.roadStyle : 'normal';
  const st = ROAD_STYLES[key];
  applyLocation(custom ? Settings.location : 'hills');
  ROUTE.curvAmp = st.curvAmp; ROUTE.curvFreq = st.curvFreq; ROUTE.curvMax = st.curvMax;
  ROUTE.elevAmp = st.elevAmp * (LOC.def.elevMul || 1);
  ROAD_WIDTH = st.width;
  if (custom && WORLD.pinnedSeed != null) ROUTE_SEED = WORLD.pinnedSeed;
  WORLD.activeStyle = key; WORLD.activeLoc = LOC.key;
  WORLD.activeCode = custom ? encodeWorld(key, ROUTE_SEED, LOC.key) : '';
  refreshWorldUi();
}

// Autodrive's speed cap for the bends between here and ~2.5 s ahead: v = sqrt(a_lat / |curvature|).
function autoCurveLimit(s, speed) {
  const look = Math.max(20, speed * 2.5);
  const c = Math.max(Math.abs(curvatureAt(s)), Math.abs(curvatureAt(s + look * 0.5)), Math.abs(curvatureAt(s + look)));
  return Math.sqrt(AUTO_LAT_ACCEL / Math.max(c, 1e-4));
}

// ----- menu + pause UI ------------------------------------------------------
function worldEl(id) { return typeof document !== 'undefined' ? document.getElementById(id) : null; }

function refreshWorldUi() {
  const row = worldEl('p-world-row'), code = worldEl('p-world');
  if (row) row.hidden = !WORLD.activeCode;
  if (code) code.textContent = WORLD.activeCode;
  const rc = worldEl('road-choices');
  if (rc && rc.querySelectorAll) rc.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === Settings.roadStyle));
  refreshLocationUi();
}
function setWorldError(msg) {
  const err = worldEl('world-err'), input = worldEl('world-code');
  if (err) err.textContent = msg;
  if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
}
// The code shown in the menu field: the pinned world, or empty when every run gets a fresh road.
function menuWorldCode() {
  return WORLD.pinnedSeed != null ? encodeWorld(Settings.roadStyle, WORLD.pinnedSeed, Settings.location) : '';
}
function onWorldCodeInput(raw) {
  if (raw.trim() === '') { pinWorld(null); setWorldError(''); return; }
  const w = parseWorldCode(raw);
  if (!w) { pinWorld(null); setWorldError('That code isn\u2019t valid. Codes look like W-9K2F or CW-9K2F.'); return; }
  setRoadStyle(w.style); setLocation(w.loc); pinWorld(w.seed); setWorldError('');
  refreshWorldUi();
}
async function copyWorldCode(code) {
  if (!code) { showToast('No code yet', 'Start a drive, then copy its code from the pause menu'); return; }
  const web = typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
  const text = web ? location.origin + location.pathname + '#' + code : code;
  try {
    await navigator.clipboard.writeText(text);
    showToast('Copied ' + code, web ? 'Link copied \u2014 share it to drive the same road' : 'Paste it into World code on the menu');
  } catch (e) {
    showToast('Couldn\u2019t copy', 'Your world code is ' + code);   // clipboard blocked: show it so it can be typed
  }
}

function buildWorldMenu() {
  const rc = worldEl('road-choices'), input = worldEl('world-code');
  if (!rc || !input) return;
  const linked = (typeof location !== 'undefined' && location.hash) ? parseWorldCode(location.hash) : null;
  if (linked) { setRoadStyle(linked.style); setLocation(linked.loc); pinWorld(linked.seed); }
  buildLocationMenu(() => { if (WORLD.pinnedSeed != null) input.value = menuWorldCode(); });   // keep the pinned road, move it

  Object.entries(ROAD_STYLES).forEach(([key, st]) => {
    const el = document.createElement('div');
    el.className = 'choice' + (key === Settings.roadStyle ? ' active' : '');
    el.dataset.key = key;
    el.innerHTML = `<div class="name">${st.name}</div><div class="desc">${st.desc}</div>`;
    el.addEventListener('click', () => {
      setRoadStyle(key);
      refreshWorldUi();
      if (WORLD.pinnedSeed != null) input.value = menuWorldCode();   // keep the pinned road, restyle it
    });
    rc.appendChild(el);
  });

  input.value = menuWorldCode();
  input.addEventListener('input', () => onWorldCodeInput(input.value));
  input.addEventListener('keydown', e => e.stopPropagation());       // typing must not steer the car
  const copy = worldEl('world-copy'), pcopy = worldEl('p-world-copy');
  if (copy) copy.addEventListener('click', () => copyWorldCode(menuWorldCode() || WORLD.activeCode));
  if (pcopy) pcopy.addEventListener('click', () => copyWorldCode(WORLD.activeCode));
}
