// ---------------------------------------------------------------------------
// Floating origin — makes the drive genuinely endless.
//
// JS maths is float64, but the GPU sees float32: world-space vertex buffers (road ribbon,
// roadside instances, particles) and shadow lookups (modelMatrix * position) lose ~1 cm of
// precision per 100 km and visibly jitter after a few hours of autodrive. Every time the car
// strays REBASE_DIST from 0,0 the whole world is shifted back by a whole multiple of
// REBASE_STEP. ORIGIN accumulates the true offset; anything procedural that is a function of
// absolute position (bumpAt, terrain tint) adds it back, so the landscape is unchanged.
//
// Everything placed from the path buffer each frame (scenery, actors, traffic, bridges,
// ribbon, roadside) follows automatically once PATH is shifted; this module only moves the
// state that is NOT recomputed from arc-length every frame.
// ---------------------------------------------------------------------------
const ORIGIN = { x: 0, z: 0 };
const REBASE_DIST = 2048;        // m from 0,0 before a rebase (well inside float32 comfort)
const REBASE_STEP = 1024;        // shift granularity — a multiple of TSNAP keeps terrain cells aligned
let rebaseCount = 0;

function resetOrigin() { ORIGIN.x = 0; ORIGIN.z = 0; rebaseCount = 0; }

// Time Trial is excluded: ghost samples + finish gate are recorded in absolute coords, and
// a 2 km sprint never reaches REBASE_DIST anyway.
function maybeRebase() {
  if (State.mode === 'timetrial') return false;
  if (Math.abs(State.carX) < REBASE_DIST && Math.abs(State.carZ) < REBASE_DIST) return false;
  const dx = Math.round(State.carX / REBASE_STEP) * REBASE_STEP;
  const dz = Math.round(State.carZ / REBASE_STEP) * REBASE_STEP;
  rebaseWorld(dx, dz);
  return true;
}

function shiftVec(v, dx, dz) { if (v) { v.x -= dx; v.z -= dz; } }
function shiftXYZ(arr, dx, dz) {           // packed xyz Float32Array (points/lines buffers)
  if (!arr) return;
  for (let i = 0; i < arr.length; i += 3) { arr[i] -= dx; arr[i + 2] -= dz; }
}
function shiftCached(list, dx, dz) {       // pooled objects caching their world position
  if (!list) return;
  for (const o of list) {
    if (o.wx !== undefined) { o.wx -= dx; o.wz -= dz; }
    if (o.mesh) shiftVec(o.mesh.position, dx, dz);
  }
}
function shiftAttr(obj, dx, dz) {
  const a = obj && obj.geometry && obj.geometry.attributes && obj.geometry.attributes.position;
  if (a && a.array) { shiftXYZ(a.array, dx, dz); a.needsUpdate = true; }
}

function rebaseWorld(dx, dz) {
  ORIGIN.x += dx; ORIGIN.z += dz; rebaseCount++;
  for (const n of PATH.nodes) { n.x -= dx; n.z -= dz; }
  State.carX -= dx; State.carZ -= dz;
  if (vehicleGroup) shiftVec(vehicleGroup.position, dx, dz);
  if (camera) shiftVec(camera.position, dx, dz);
  if (sunLight) { shiftVec(sunLight.position, dx, dz); shiftVec(sunLight.target.position, dx, dz); }
  if (skyDome) shiftVec(skyDome.position, dx, dz);
  rebaseTerrain(dx, dz);
  shiftCached(sceneryPool, dx, dz);
  shiftCached(interactables, dx, dz);
  shiftCached(actorPool, dx, dz);
  shiftCached(trafficPool, dx, dz);
  rebaseLayout(dx, dz);
  rebaseDirector(dx, dz);
  if (particleData) shiftXYZ(particleData.positions, dx, dz);
  if (rainStreaks) shiftAttr(rainStreaks, dx, dz);
  else if (particleSystem) shiftAttr(particleSystem, dx, dz);
  if (splashData) shiftXYZ(splashData.positions, dx, dz);
  if (splashSystem) splashSystem.geometry.attributes.position.needsUpdate = true;
  if (bloodSys) shiftAttr(bloodSys, dx, dz);
  if (bridges) bridges.forEach(g => shiftVec(g.position, dx, dz));
}

// The terrain grid is re-centred on snapped cells; shift the committed mesh, its snap key
// and any half-finished staging job so the next rebuild lines up with the shifted world.
function rebaseTerrain(dx, dz) {
  if (terrainMesh) shiftVec(terrainMesh.position, dx, dz);
  if (terrainSnap) { terrainSnap.x -= dx; terrainSnap.z -= dz; }
  if (terrainJob) { terrainJob.x -= dx; terrainJob.z -= dz; }
  if (hillRing) shiftVec(hillRing.position, dx, dz);
}
