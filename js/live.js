// ---------------------------------------------------------------------------
// Live Road — one shared, never-ending drive, with no server.
//
// Everything is derived from the UTC clock, so every browser computes the same thing:
//   • road:     seeded from today's UTC date (new road at UTC midnight)
//   • position: the live car is at LIVE.speed × seconds-since-UTC-midnight along it
//   • terrain:  ORIGIN is set to the true absolute coords of that stretch, so the relief
//               (bumpAt) and every hash-placed set-piece/region/billboard match exactly
//   • sky:      time of day runs on a shared 2-hour cycle; weather hashes the shared slot
// Your car paces itself to that point (a gentle speed correction); if you wander off or the
// tab sleeps, it re-seats onto the live position. What differs per viewer: vehicle choice,
// the small random scenery pool (trees/rocks) and your personal billboard message.
// ---------------------------------------------------------------------------
const LIVE = { speed: 22, dayMs: 86400000, todMs: 2 * 3600 * 1000, resync: 600, offRoad: 150, pace: 22, checkT: 0, ymd: 0 };

function utcYmd(ms) { const d = new Date(ms); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); }
function liveSeed(ms) { return (dailySeed(utcYmd(ms)) + 7919) % 1e6; }
function liveTargetS(ms) { return 120 + ((ms % LIVE.dayMs) / 1000) * LIVE.speed; }
function liveHour(ms) { return ((ms % LIVE.todMs) / LIVE.todMs) * 24; }

// Walk the centerline from s=0 to sEnd with exactly pathPush()'s arithmetic (same doubles,
// same order) so every client lands on the identical absolute position + heading.
// ~0.5 M steps at the end of a UTC day (~40 ms, once per seat).
function integratePath(sEnd) {
  let s = 0, head = 0, x = 0, z = 0;
  while (s < sEnd) {
    s += PATH_DS;
    head = head + curvatureAt(s) * PATH_DS;
    x = x + Math.sin(head) * PATH_DS; z = z + Math.cos(head) * PATH_DS;
  }
  return { s, head, x, z };
}
function pathNodeAt(s, x, z, head) {
  const curv = curvatureAt(s), hx = Math.sin(head), hz = Math.cos(head);
  return { s, x, z, y: elevationAt(s), head, hx, hz, nx: -hz, nz: hx,
           bank: Math.max(-0.16, Math.min(0.16, -curv * 55)), curv, width: ROAD_WIDTH };
}

// Rebuild the path buffer around the live position with ORIGIN = its true absolute coords.
function liveSeat(ms) {
  seatAt(liveTargetS(ms), LIVE.speed);
  LIVE.ymd = utcYmd(ms); LIVE.pace = LIVE.speed; LIVE.checkT = 1;
}
// Put the car on the road at arc-length s, moving at `speed`, on a world that buildWorld has
// just laid out from s = 0 (State.s must still be 0). Also used by the in-drive scenery dock.
function seatAt(s, speed) {
  const sCar = Math.max(0, Math.floor(s / PATH_DS) * PATH_DS);
  const a = integratePath(sCar - PATH_BEHIND - PATH_DS * 2);
  ORIGIN.x = a.x; ORIGIN.z = a.z;                       // local (0,0) == that node's absolute spot
  PATH.nodes = [pathNodeAt(a.s, 0, 0, a.head)];
  while (PATH.nodes[PATH.nodes.length - 1].s < sCar + PATH_AHEAD) pathPush();
  shiftPoolsTo(sCar);
  layoutSeat(sCar);
  const sp = samplePath(sCar);
  State.s = sCar; _npiHintS = sCar;
  rebaseCount++;                                        // the local frame moved: everything laid in world coords (verge, undergrowth, bridges, particles) must re-lay
  State._baseY = undefined; State.falling = false;      // a teleport is not a fall
  State.carX = sp.x; State.carZ = sp.z; State.heading = Math.atan2(sp.hx, sp.hz);
  State.speed = speed; State.vx = sp.hx * speed; State.vz = sp.hz * speed;
  if (vehicleGroup) vehicleGroup.position.set(sp.x, sp.y, sp.z);
  camera.position.set(sp.x - sp.hx * 11, sp.y + 5.2, sp.z - sp.hz * 11);
  primeLayout();                                        // spawn set-pieces + terrain over their pads
}

// Pools were laid out from s=0 by buildWorld; move them up to the live stretch.
function shiftPoolsTo(sCar) {
  const base = State.s;
  [sceneryPool, actorPool, trafficPool].forEach(list => list.forEach(o => { o.s += sCar - base; o._regS = undefined; }));
}

// Per frame (live mode): steer the autodrive cruise toward the shared position.
function updateLivePacer(dt) {
  const now = Date.now();
  LIVE.checkT -= dt;
  if (LIVE.checkT <= 0) {
    LIVE.checkT = 1;
    if (utcYmd(now) !== LIVE.ymd) { liveNewDay(now); return; }
    if (nearestPathInfo(State.carX, State.carZ).d > LIVE.offRoad) { liveSeat(now); return; }
  }
  const err = liveTargetS(now) - State.s;
  if (Math.abs(err) > LIVE.resync) { liveSeat(now); return; }
  LIVE.pace = Math.max(6, LIVE.speed + Math.max(-7, Math.min(7, err * 0.08)));
}

// UTC midnight: today's road ends, a new one begins (one rebuild per day).
function liveNewDay(now) {
  ROUTE_SEED = liveSeed(now);
  resetOrigin();
  State.s = 0;
  buildWorld();
  liveSeat(now);
  showCaption('A new road', 'It\'s a new day on the Live Road', 8);
}
