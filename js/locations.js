// ---------------------------------------------------------------------------
// Locations — where the road runs: Rolling Hills (the original world), Coast, Alpine.
//
// A location is a third world axis next to season (weather + palette) and road style (bend
// tightness + width). It reshapes the land around the route:
//   coast   the sea fills the left-hand side: the shore falls away to a beach from ~18 m off
//           the centreline, the route is clamped just above the waterline, sand tints the low ground.
//   alpine  taller relief and climbs, conifers, bare rock and snow on the high ground, peaks.
// Everything keys off LOC (set per run by applyWorld in js/worldcode.js). With LOC on "hills"
// every hook below is a no-op and the world is bit-identical to the pre-location game, which
// is what Time Trial, Daily Route and Live Road always use.
// Nothing here touches Math.random. Not thread-safe (main thread only).
// ---------------------------------------------------------------------------
const LOCATIONS = {
  hills:  { letter: 'H', name: 'Rolling Hills', desc: 'Green country lanes' },
  coast:  { letter: 'C', name: 'Coast', desc: 'Sea views, beaches and clifftops', sea: true, elevMul: 0.55, hillY: 0.55,
            regions: ['countryside', 'town', 'lakeside', 'farmland'],
            labels: { countryside: 'Clifftops', town: 'Seaside Town', lakeside: 'Lagoon', farmland: 'Coastal Farms' },
            pieceMax: { mountain: 0.12 } },
  alpine: { letter: 'A', name: 'Alpine', desc: 'Steep passes, pines and peaks', elevMul: 1.35, relief: 2.2, hillY: 1.5,
            conifer: true, rock: true, peakH: 1.5,
            regions: ['forest', 'highlands', 'lakeside', 'town'],
            labels: { forest: 'Pine Forest', highlands: 'High Pass', lakeside: 'Mountain Lake', town: 'Mountain Village' },
            pieceMin: { mountain: 0.85, grove: 0.45 }, pieceMax: { cropfield: 0, barn: 0, turbine: 0.1 } }
};
const SEA_Y = -4.5;            // waterline (absolute world y)
const SEA_ROAD_CLEAR = 2.2;    // m the road stays above the waterline
const SEA_LAND_CLEAR = 0.6;    // m the landward ground stays above it (no flooded fields)
const SEA_BED = 1.1;           // m of water over the seabed — shallow enough to wade
const SHORE_OFF = 12;          // m from the road edge to where the shore starts to fall
const SHORE_W = 40;            // m over which it falls to the seabed
const SEA_HEX = { summer: 0x3d9ec4, spring: 0x55b0c0, winter: 0x6f8fa6, monsoon: 0x4d7286, desert: 0x2fb3b0 };

// key/def: the location the current world was built with. seaOn/relief/hillY are read on the
// terrain hot path, so they are flattened out of def.
const LOC = { key: 'hills', def: LOCATIONS.hills, seaOn: false, relief: 1, hillY: 1, seaMesh: null,
              sand: null, rock: null, snow: null, splashT: 0 };

Settings.location = (() => { const v = lsGet('openroads_location', 'hills'); return LOCATIONS[v] ? v : 'hills'; })();

function setLocation(key) {
  if (!LOCATIONS[key]) return;
  Settings.location = key;
  lsSet('openroads_location', key);
}
// Called by applyWorld() before the world is built.
function applyLocation(key) {
  const def = LOCATIONS[key] || LOCATIONS.hills;
  LOC.key = LOCATIONS[key] ? key : 'hills'; LOC.def = def;
  LOC.seaOn = !!def.sea; LOC.relief = def.relief || 1; LOC.hillY = def.hillY || 1;
}

// ----- route + ground --------------------------------------------------------
// Coast: soft floor under the route so it skims the shore instead of diving below the sea.
// A softplus keeps the profile smooth (no kink where the clamp takes over).
function seaClampElev(e) {
  const floor = SEA_Y + SEA_ROAD_CLEAR, k = 1.5, x = (e - floor) / k;
  return x > 30 ? e : floor + k * Math.log(1 + Math.exp(x));
}
function shoreStart() { return ROAD_WIDTH / 2 + SHORE_OFF; }
// Coast ground: h is the normal terrain height, lat the signed lateral offset from the road
// (negative = seaward). Land never dips under the waterline; past the shore it eases to the seabed.
function seaGround(h, lat) {
  const land = Math.max(h, SEA_Y + SEA_LAND_CLEAR), a = -lat - shoreStart();
  if (a <= 0) return land;
  const t = Math.min(1, a / SHORE_W), f = t * t * (3 - 2 * t);
  return land + (SEA_Y - SEA_BED - land) * f;
}
// Set-pieces need level ground: true when a footprint of radius `reach` at lateral `lat` would
// overhang the shore.
function seaSide(lat, reach) { return LOC.seaOn && -lat + (reach || 0) > shoreStart() - 3; }
// Loose scenery: seaward trees would wall off the view, and anything far down the beach floats.
function seaHidesScenery(o) { return LOC.seaOn && o.side < 0 && (o.kind === 'tree' || o.off > shoreStart() + 4); }

// ----- palette / regions / set-pieces ---------------------------------------
// Returns a copy of the season palette adjusted for the location (the caller's S is untouched).
function locPalette(S) {
  const def = LOC.def;
  if (LOC.key === 'hills') return S;
  const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
  const out = Object.assign({}, S, { name: S.name + ' \u00b7 ' + def.name });
  if (def.sea) {
    out.skyTop = mix(S.skyTop, 0x6fb6e8, 0.3);
    out.groundEdge = mix(S.groundEdge, 0xd9c79a, 0.3);
    out.fogDensity = S.fogDensity * 0.9;
  }
  if (def.rock) {
    out.ground = mix(S.ground, 0x5f8f62, selectedSeason === 'winter' || selectedSeason === 'desert' ? 0 : 0.3);
    out.treeColor = mix(S.treeColor, 0x2a5a3c, selectedSeason === 'desert' ? 0 : 0.72);
    out.fogDensity = S.fogDensity * 1.12;
  }
  if (def.conifer && (S.treeStyle === 'leafy' || S.treeStyle === 'blossom')) out.treeStyle = 'conifer';
  LOC.sand = new THREE.Color(selectedSeason === 'winter' ? 0xd8d6cc : 0xe2d3a4);
  LOC.rock = new THREE.Color(mix(S.groundEdge, selectedSeason === 'desert' ? 0xb9855c : 0x868a86, 0.75));
  LOC.snow = selectedSeason === 'desert' ? null : new THREE.Color(0xf2f5f8);
  return out;
}
// Horizon ridge colour (hillRing): alpine ridges are bare rock, not meadow.
function locHillHex(S, fogMix) {
  const base = new THREE.Color(S.groundEdge);
  if (LOC.def.rock) base.lerp(new THREE.Color(selectedSeason === 'desert' ? 0xb9855c : 0x7d8782), 0.6);
  return base.lerp(new THREE.Color(S.fog), LOC.def.rock ? fogMix * 0.7 : fogMix).getHex();
}
function locRegionSet(seasonSet) {
  const want = LOC.def.regions; if (!want) return seasonSet;
  const set = want.filter(r => seasonSet.includes(r));
  return set.length >= 3 ? set : seasonSet;     // regionAtIdx needs >= 3 to avoid repeats
}
function locRegionLabel(r) { const l = LOC.def.labels; return l && l[r]; }
function locPieceWeight(kind, w) {
  const mn = LOC.def.pieceMin, mx = LOC.def.pieceMax;
  if (mn && mn[kind] !== undefined && w < mn[kind]) w = mn[kind];
  if (mx && mx[kind] !== undefined && w > mx[kind]) w = mx[kind];
  return w;
}

// ----- terrain tint -----------------------------------------------------------
// C[j..j+2] is the vertex colour just computed for a terrain vertex at height y; rise is how
// far it sits above the road beside it.
function locTint(C, j, y, rise) {
  let col = null, t = 0;
  if (LOC.seaOn) {
    t = (SEA_Y + 2.4 - y) / 1.8; col = LOC.sand;
    if (t > 1) t = 1;
    if (t > 0 && y < SEA_Y) {                       // wet sand under the shallows
      const w = Math.min(1, (SEA_Y - y) * 1.2) * 0.35;
      C[j] += (col.r - C[j]) * t; C[j + 1] += (col.g - C[j + 1]) * t; C[j + 2] += (col.b - C[j + 2]) * t;
      C[j] *= 1 - w; C[j + 1] *= 1 - w * 0.8; C[j + 2] *= 1 - w * 0.6;
      return;
    }
  } else if (LOC.def.rock) {
    t = (rise - 5) / 6; col = LOC.rock;
    if (t > 1) t = 1;
    const sn = LOC.snow ? (rise - 12.5) / 3.5 : 0;
    if (sn > 0) { col = LOC.snow; t = sn > 1 ? 1 : sn; C[j] = LOC.rock.r; C[j + 1] = LOC.rock.g; C[j + 2] = LOC.rock.b; }
  }
  if (!col || t <= 0) return;
  C[j] += (col.r - C[j]) * t; C[j + 1] += (col.g - C[j + 1]) * t; C[j + 2] += (col.b - C[j + 2]) * t;
}

// ----- sea ---------------------------------------------------------------------
// One big disc at the waterline that rides with the car (fog hides its rim). Child of
// terrainGroup, so buildWorld disposes it with the terrain.
function buildSea() {
  LOC.seaMesh = null; LOC.splashT = 0;
  if (!LOC.seaOn) return;
  const geo = new THREE.CircleGeometry(1300, 40); geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, waterSurface(SEA_HEX[selectedSeason] || SEA_HEX.summer, { opacity: 1, mode: 'world', flow: [0.5, 0.9], glint: 0.35 }));
  m.frustumCulled = false; m.position.y = SEA_Y;
  terrainGroup.add(m); LOC.seaMesh = m;
}
function followSea(x, z) { if (LOC.seaMesh) LOC.seaMesh.position.set(x, SEA_Y, z); }

// Called from update() with the ground height under the car: wading drags the car down and
// kicks up spray.
function seaDrive(groundY, dt) {
  if (!LOC.seaOn || groundY > SEA_Y - 0.25) return;
  State.speed *= 1 - Math.min(0.9, 1.6 * dt);
  LOC.splashT -= dt;
  if (LOC.splashT <= 0 && Math.abs(State.speed) > 3) {
    LOC.splashT = 0.45;
    spawnBlood(State.carX, SEA_Y + 0.4, State.carZ, 14, 'poof'); playSplash();   // vfxRand, not Math.random
  }
}

// ----- menu ----------------------------------------------------------------------
function refreshLocationUi() {
  const lc = typeof document !== 'undefined' ? document.getElementById('loc-choices') : null;
  if (lc && lc.querySelectorAll) lc.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === Settings.location));
}
function buildLocationMenu(onPick) {
  const lc = typeof document !== 'undefined' ? document.getElementById('loc-choices') : null;
  if (!lc) return;
  Object.entries(LOCATIONS).forEach(([key, L]) => {
    const el = document.createElement('div');
    el.className = 'choice' + (key === Settings.location ? ' active' : '');
    el.dataset.key = key;
    el.innerHTML = `<div class="name">${L.name}</div><div class="desc">${L.desc}</div>`;
    el.addEventListener('click', () => { setLocation(key); refreshLocationUi(); if (onPick) onPick(); });
    lc.appendChild(el);
  });
}
