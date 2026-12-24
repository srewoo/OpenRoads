// ---------------------------------------------------------------------------
// Cinematic shot director (Ambient Frame + Live Road).
//
// Cycles through hand-tuned shots every 9–16 s with hard cuts, like a road-trip film:
// chase, drone, roadside (a fixed camera ahead on the verge that the car drives past),
// tracking side-shot, head-on, high aerial and a low bumper-cam. 'chase' hands back to the
// normal updateCamera. Uses vfxRand (cosmetic PRNG), never Math.random.
// ---------------------------------------------------------------------------
const SHOTS = ['chase', 'drone', 'roadside', 'side', 'front', 'high', 'roadside', 'low'];
const SHOT_FOV = { drone: 58, roadside: 46, side: 50, front: 48, high: 55, low: 60 };
const DIR = { shot: 'chase', t: 0, dur: 12, idx: 0, side: 1, cut: false,
              anchor: new THREE.Vector3(), pos: new THREE.Vector3(), look: new THREE.Vector3() };

function resetDirector() { DIR.shot = 'chase'; DIR.idx = 0; DIR.t = 0; DIR.dur = 10; }

function nextShot(manual) {
  DIR.idx = (DIR.idx + 1 + (manual ? 0 : Math.floor(vfxRand() * 2))) % SHOTS.length;
  DIR.shot = SHOTS[DIR.idx];
  DIR.t = 0;
  DIR.dur = 9 + vfxRand() * 7;
  DIR.side = vfxRand() < 0.5 ? 1 : -1;
  DIR.cut = true;
  if (DIR.shot === 'roadside') placeRoadsideCam();
}

// A tripod on the verge ahead; the car will drive past it.
function placeRoadsideCam() {
  const s = State.s + 55 + Math.abs(State.speed) * 1.6;
  const sp = samplePath(s, _sp), off = ROAD_WIDTH / 2 + 4.5;
  const x = sp.x + sp.nx * DIR.side * off, z = sp.z + sp.nz * DIR.side * off;
  DIR.anchor.set(x, heightFromPath(sp.y, DIR.side * off, x, z, s) + 1.5, z);
}

// Target camera position + look-at for the current shot; returns the follow lerp rate.
function shotPose(v, hx, hz) {
  const nx = -hz, nz = hx, sd = DIR.side, P = DIR.pos, L = DIR.look, t = DIR.t;
  switch (DIR.shot) {
    case 'drone': {
      const sw = Math.cos(t * 0.12) * 12 * sd;
      P.set(v.x - hx * 26 + nx * sw, v.y + 16, v.z - hz * 26 + nz * sw); L.set(v.x + hx * 18, v.y, v.z + hz * 18); return 1.6;
    }
    case 'side':  P.set(v.x + nx * sd * 8.5 + hx * 1.5, v.y + 1.9, v.z + nz * sd * 8.5 + hz * 1.5); L.set(v.x + hx * 3, v.y + 1, v.z + hz * 3); return 5;
    case 'front': P.set(v.x + hx * 13 + nx * sd * 3, v.y + 1.8, v.z + hz * 13 + nz * sd * 3); L.set(v.x, v.y + 1, v.z); return 5;
    case 'high':  P.set(v.x - hx * 10 + nx * sd * 28, v.y + 42, v.z - hz * 10 + nz * sd * 28); L.set(v.x + hx * 35, v.y, v.z + hz * 35); return 1.2;
    case 'low':   P.set(v.x - hx * 6 + nx * sd * 2.6, v.y + 0.75, v.z - hz * 6 + nz * sd * 2.6); L.set(v.x + hx * 20, v.y + 1, v.z + hz * 20); return 6;
    default:      P.copy(DIR.anchor); L.set(v.x, v.y + 1, v.z); return 0;    // roadside: static tripod
  }
}

// Returns true when it drove the camera this frame (false = let the chase cam run).
function updateDirector(dt) {
  DIR.t += dt;
  const v = vehicleGroup.position, hx = Math.sin(State.heading), hz = Math.cos(State.heading);
  if (DIR.shot === 'roadside') {
    const past = (v.x - DIR.anchor.x) * hx + (v.z - DIR.anchor.z) * hz;   // metres the car is beyond the tripod
    if (past > 28 || DIR.t > 16) nextShot(false);
  } else if (DIR.t > DIR.dur) nextShot(false);
  if (DIR.shot === 'chase') { DIR.cut = false; return false; }
  const rate = shotPose(v, hx, hz);
  if (DIR.cut || rate === 0) camera.position.copy(DIR.pos);
  else camera.position.lerp(DIR.pos, Math.min(1, dt * rate));
  const floor = heightAt(camera.position.x, camera.position.z) + 0.6;     // never dip under a hill
  if (camera.position.y < floor) camera.position.y = floor;
  camera.lookAt(DIR.look);
  const fov = SHOT_FOV[DIR.shot] || 60;
  if (DIR.cut || Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  DIR.cut = false;
  followSunSky(dt);
  return true;
}

function rebaseDirector(dx, dz) { DIR.anchor.x -= dx; DIR.anchor.z -= dz; DIR.pos.x -= dx; DIR.pos.z -= dz; }
