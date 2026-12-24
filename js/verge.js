// ---------------------------------------------------------------------------
// Roadside framing: drystone walls, verge grass and a close tree line.
//
// The open grass either side of the road read as empty; these three strips hug the asphalt
// and give the drive a sense of enclosure and speed. Everything is an InstancedMesh laid along
// the path. Each strip is a ring buffer keyed by arc-length station: an instance is written
// once when its station enters the window and then stays put in world space, so the per-frame
// cost is only the handful of stations that scrolled in (a full re-lay happens after a
// floating-origin rebase or a teleport).
//
// What exists where is a pure hash of (station, side, ROUTE_SEED) via lhash — never
// Math.random — so a world code reproduces the same walls/trees, Live Road clients agree, and
// the harness RNG stream is untouched.
//
// Gameplay: walls break when hit above WALL_BREAK_MS (speed loss only: no coins — they are
// everywhere, so paying for them would be farmable — and no damage, because half the Challenge
// objectives send you off the road and the walls line most of it) and nudge the car back below it; tree
// trunks are solid (soft push-out, like rocks).
// Not thread-safe (main thread only). Meshes are children of roadGroup: buildRoad disposes them.
// ---------------------------------------------------------------------------
const WALL_SEG = 4;            // m per wall instance
const WALL_OFF = 3.0;          // m from the road edge to the wall centreline
const WALL_BLOCK = 16;         // segments per presence block (64 m) — one gateway per block
const WALL_BREAK_MS = 7;       // ≥ ~25 km/h topples a segment; slower just bumps
const TREE_GAP = 6;            // m between tree stations (per side)
const TREE_OFF = 4.6;          // m from the road edge to the nearest trunk (behind the wall)
const RIVER_CLEAR = 40;        // m either side of a river crossing kept bare (bridge + banks)
// chance a 64 m block is walled / tree-noise threshold (lower = more trees), by region
const WALL_P = { countryside: 0.75, farmland: 0.85, highlands: 0.7, lakeside: 0.4, forest: 0.25, town: 0 };
const TREE_T = { forest: 0.12, countryside: 0.36, lakeside: 0.4, farmland: 0.42, highlands: 0.5, town: 0.62 };

const VERGE = { built: false, rings: [], rebase: -1, broken: new Set(), prevLat: 0,
                wall: null, grass: null, trees: null, dummy: null, color: null };

// ----- pure placement rules -------------------------------------------------
function vergeNearRiver(s) {
  const k = Math.round(s / RIVER_SPACING - 0.5);
  for (let j = k - 1; j <= k + 1; j++) if (Math.abs(s - riverCenter(j)) < RIVER_CLEAR) return true;
  return false;
}
function vergeNearSign(s) {            // region welcome signs stand at k·REGION_LEN + 30, just off the verge
  const m = ((s - 30) % REGION_LEN + REGION_LEN) % REGION_LEN;
  return m < 10 || m > REGION_LEN - 10;
}
function wallAt(idx, side) {
  const s = (idx + 0.5) * WALL_SEG;
  if (vergeNearRiver(s) || vergeNearSign(s)) return false;
  const block = Math.floor(idx / WALL_BLOCK), sd = side > 0 ? 1 : 2;
  if (lhash(block * 2 + sd, 41) >= (WALL_P[regionAt(s)] || 0)) return false;
  const gate = Math.floor(lhash(block * 2 + sd, 43) * (WALL_BLOCK - 2));   // a two-segment gateway
  const inBlock = idx - block * WALL_BLOCK;
  return inBlock !== gate && inBlock !== gate + 1;
}
// smooth 0..1 noise along the road (≈170 m features) → trees come in avenues, not a uniform picket
function vergeNoise(s, salt) {
  const x = s / 170, i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return lhash(i, salt) + (lhash(i + 1, salt) - lhash(i, salt)) * u;
}
// A layout set-piece (house, billboard, campsite, grove…) may claim this spot: mirror
// spawnCell's pure placement maths so the tree line parts around its footprint. Pieces that
// spawnCell would reject for crowding the road (clearOfRoad, straight-road approximation) are
// ignored; one the pool later drops just leaves a gap.
function vergePieceNear(s, side, latCentre) {
  const clear = ROAD_WIDTH / 2 + 2;
  for (let p = 0; p < PIECE_KEYS.length; p++) {
    const P = PIECES[PIECE_KEYS[p]], ki = p + 20;
    if (!P.foot || P.off[0] - P.foot > latCentre + 1.5) continue;
    const c0 = Math.floor(s / P.gap);
    for (let c = c0 - 1; c <= c0 + 1; c++) {
      const ps = c * P.gap + lhash(c, ki) * P.gap * 0.7;
      if (Math.abs(ps - s) > P.foot + 2) continue;
      const w = pieceWeight(PIECE_KEYS[p], ps);
      if (w <= 0 || lhash(c, ki + 50) >= w) continue;
      if ((lhash(c, ki + 100) < 0.5 ? 1 : -1) !== side) continue;
      const off = P.off[0] + (P.off[1] - P.off[0]) * lhash(c, ki + 150);
      if (off - P.foot > clear && off - P.foot < latCentre + 1.5) return true;
    }
  }
  return false;
}
// Returns { along, lat, scale, yaw } for the tree at this station, or null.
function treeAt(idx, side) {
  const sd = side > 0 ? 1 : 2;
  const s = idx * TREE_GAP + (lhash(idx, 60 + sd) - 0.5) * 4.4;
  if (vergeNearRiver(s) || vergeNearSign(s)) return null;
  if (LOC.seaOn && side < 0) return null;                             // coast: keep the sea view open
  const t = TREE_T[regionAt(s)]; if (t === undefined) return null;
  if (vergeNoise(s, 70 + sd) < t) return null;
  if (lhash(idx, 62 + sd) < 0.12) return null;                       // a few gaps inside an avenue
  if (side > 0 && Math.abs(((s - 10) % POLE_GAP + POLE_GAP) % POLE_GAP - POLE_GAP / 2) > POLE_GAP / 2 - 2.5) return null;   // power-pole line
  const lat = ROAD_WIDTH / 2 + TREE_OFF + lhash(idx, 64 + sd) * 1.8;
  if (vergePieceNear(s, side, lat)) return null;
  return { along: s, lat, scale: 0.85 + lhash(idx, 66 + sd) * 0.75, yaw: lhash(idx, 68 + sd) * Math.PI * 2 };
}

// ----- ring buffer of stations ----------------------------------------------
function makeRing(gap, back, fwd, place) {
  return { gap, back, fwd, n: Math.ceil((back + fwd) / gap) + 4, lo: 1, hi: 0, place };
}
function ringSlot(L, idx) { return ((idx % L.n) + L.n) % L.n; }
function ringUpdate(L, force) {
  const a = Math.floor((State.s - L.back) / L.gap), b = Math.floor((State.s + L.fwd) / L.gap);
  if (force || L.hi < L.lo || a > L.hi || b < L.lo) {
    // every slot, including the few spares beyond the window: a spare left alone would keep
    // an instance from the old layout (visible as a stray tree or wall after a teleport)
    const last = a + L.n - 1;
    for (let i = a; i <= last; i++) L.place(i, ringSlot(L, i));
    L.lo = a; L.hi = last; return true;
  }
  let changed = false;
  while (L.hi < b) { L.hi++; L.place(L.hi, ringSlot(L, L.hi)); changed = true; }
  while (L.lo > a) { L.lo--; L.place(L.lo, ringSlot(L, L.lo)); changed = true; }
  if (L.lo < a) L.lo = a;      // stations behind the window keep their slot until it is reused
  if (L.hi > b) L.hi = b;
  return changed;
}

// ----- geometry / textures ---------------------------------------------------
function vergeRng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }

function makeWallTexture() {
  const cw = 256, ch = 64, cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const ctx = cv.getContext('2d'), rnd = vergeRng(9173);
  ctx.fillStyle = '#5d5a54'; ctx.fillRect(0, 0, cw, ch);              // mortar / shadow gaps
  const rows = 4, rh = ch / rows;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * 20;
    while (x < cw) {
      const w = 16 + rnd() * 30, v = 150 + Math.floor(rnd() * 70), warm = Math.floor(rnd() * 14);
      ctx.fillStyle = `rgb(${v + warm},${v + warm * 0.5},${v - 6})`;
      ctx.fillRect(x + 1, r * rh + 1 + rnd() * 1.5, w - 2, rh - 2.5);
      x += w;
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 1;
  return tex;
}

// A tuft = a fan of thin blades. Normals point straight up so it shades like the ground it
// grows from (side-lit blades went near-black in the toon ramp's shadow band).
function makeTuftGeometry() {
  const rnd = vergeRng(4421), blades = 12, pos = [], nor = [];
  for (let b = 0; b < blades; b++) {
    const a = rnd() * Math.PI * 2, r = rnd() * 0.34, bx = Math.cos(a) * r, bz = Math.sin(a) * r;
    const w = 0.028 + rnd() * 0.03, h = 0.3 + rnd() * 0.42, lean = 0.06 + rnd() * 0.16;
    const dx = Math.cos(a + 1.3) * w, dz = Math.sin(a + 1.3) * w;
    pos.push(bx - dx, 0, bz - dz, bx + dx, 0, bz + dz, bx + Math.cos(a) * lean, h, bz + Math.sin(a) * lean);
    nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  return g;
}

// Tarmac wear for makeRoadTexture: darker tyre lanes, a paler crown and edges, a few sealed
// cracks. Own PRNG so the texture's Math.random draw count is unchanged.
function paintRoadWear(ctx, cw, ch) {
  const rnd = vergeRng(2207);
  const band = (cx, half, rgb, alpha) => {
    const g = ctx.createLinearGradient(cx - half, 0, cx + half, 0);
    g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(0.5, `rgba(${rgb},${alpha})`); g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g; ctx.fillRect(cx - half, 0, half * 2, ch);
  };
  [0.2, 0.38, 0.62, 0.8].forEach(f => band(cw * f, cw * 0.055, '0,0,0', 0.2));      // wheel tracks
  band(cw * 0.5, cw * 0.07, '255,255,255', 0.05);                                     // crown
  band(cw * 0.03, cw * 0.05, '205,196,176', 0.22); band(cw * 0.97, cw * 0.05, '205,196,176', 0.22);   // dusty edges
  ctx.strokeStyle = 'rgba(18,18,20,0.2)'; ctx.lineWidth = 1;
  for (let c = 0; c < 4; c++) {                                                       // sealed cracks
    let x = cw * (0.12 + rnd() * 0.76), y = rnd() * ch;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (rnd() - 0.5) * cw * 0.07; y += ch * 0.02 + rnd() * ch * 0.03; ctx.lineTo(x, y); }
    ctx.stroke();
  }
}

// ----- build -----------------------------------------------------------------
function vergeMesh(geo, mat, n, shadow) {
  const m = new THREE.InstancedMesh(geo, mat, n);
  m.frustumCulled = false; m.castShadow = !!shadow; m.receiveShadow = false;
  roadGroup.add(m); return m;
}
function vergeHide(meshes, i) {
  const d = VERGE.dummy; d.position.set(0, -1000, 0); d.scale.set(0, 0, 0); d.updateMatrix();
  for (const m of meshes) m.setMatrixAt(i, d.matrix);
}
function vergeTint(mesh, i, hex, h, dl) {
  VERGE.color.setHex(hex).offsetHSL((h - 0.5) * 0.04, 0, (h - 0.5) * dl);
  mesh.setColorAt(i, VERGE.color);
}

function buildVerge(S) {
  const V = VERGE, q = Settings.quality;
  V.dummy = new THREE.Object3D(); V.color = new THREE.Color();
  V.rings = []; V.broken.clear(); V.prevLat = 0; V.rebase = rebaseCount;
  const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
  const winter = selectedSeason === 'winter', desert = selectedSeason === 'desert';

  // --- walls ---
  const wallGeo = new THREE.BoxGeometry(0.55, 0.95, WALL_SEG);
  wallGeo.translate(0, 0.475 - 0.06, 0);                               // bedded slightly into the ground
  const wallRing = makeRing(WALL_SEG, ROAD_BACK, ROAD_FWD, placeWall);
  V.wall = { ring: wallRing, mesh: vergeMesh(wallGeo, surf(0xffffff, { map: makeWallTexture() }), wallRing.n * 2, q !== 'low'),
             stone: desert ? 0xc9b48e : (winter ? 0xd9dde0 : 0xbcb7aa) };
  V.wall.mesh.receiveShadow = true;
  V.rings.push(wallRing);

  // --- verge grass (skipped on Low) ---
  V.grass = null;
  if (q !== 'low') {
    const ring = makeRing(q === 'high' ? 0.5 : 0.9, ROAD_BACK, q === 'high' ? 240 : 180, placeGrass);
    const mat = surf(0xffffff); mat.side = THREE.DoubleSide;
    V.grass = { ring, mesh: vergeMesh(makeTuftGeometry(), mat, ring.n * 2, false),
                a: desert ? 0xb9a36a : (winter ? 0xc9c2a2 : mix(S.ground, 0x4f7a34, 0.5)),
                b: desert ? 0xcdb77c : (winter ? 0xb8ae88 : mix(S.ground, 0xc9bd6a, 0.28)) };
    V.rings.push(ring);
  }

  // --- tree line (none in the desert: open country is the look there) ---
  V.trees = null;
  if (S.treeStyle !== 'cactus') {
    const ring = makeRing(TREE_GAP, ROAD_BACK, q === 'low' ? 320 : ROAD_FWD, placeTree);
    const n = ring.n * 2, shadow = q !== 'low';
    let trunkGeo, aGeo, bGeo, aHex = S.treeColor, bHex = S.treeColor;
    if (S.treeStyle === 'snowy' || S.treeStyle === 'conifer') {
      trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 2.0, 6); trunkGeo.translate(0, 1.0, 0);
      aGeo = new THREE.ConeGeometry(2.3, 3.4, 7); aGeo.translate(0, 3.2, 0);
      bGeo = new THREE.ConeGeometry(1.55, 2.8, 7); bGeo.translate(0, 5.3, 0);
      bHex = S.treeStyle === 'snowy' ? mix(S.treeColor, 0xf4f8fc, 0.55) : mix(S.treeColor, 0x9fc27a, 0.25);
    } else {
      trunkGeo = new THREE.CylinderGeometry(0.24, 0.4, 3.4, 6); trunkGeo.translate(0, 1.7, 0);
      aGeo = new THREE.IcosahedronGeometry(2.5, 1); aGeo.scale(1, 0.82, 1); aGeo.translate(0, 4.7, 0);
      bGeo = new THREE.IcosahedronGeometry(1.7, 1); bGeo.translate(1.3, 3.7, 0.6);
      if (S.treeStyle === 'blossom') bHex = 0xf2c2d6;
    }
    V.trees = { ring, aHex, bHex,
                trunk: vergeMesh(trunkGeo, surf(winter ? 0x7d6451 : 0x74573f), n, shadow),
                a: vergeMesh(aGeo, surf(0xffffff), n, shadow), b: vergeMesh(bGeo, surf(0xffffff), n, shadow),
                // logic coords kept apart from the meshes (collision + harness): per slot×side
                idx: new Int32Array(n).fill(-2147483648), x: new Float64Array(n), z: new Float64Array(n), r: new Float32Array(n) };
    V.rings.push(ring);
  }

  // start with every instance collapsed, then lay the first window
  if (V.wall) for (let i = 0; i < wallRing.n * 2; i++) vergeHide([V.wall.mesh], i);
  if (V.grass) for (let i = 0; i < V.grass.ring.n * 2; i++) vergeHide([V.grass.mesh], i);
  if (V.trees) for (let i = 0; i < V.trees.ring.n * 2; i++) vergeHide([V.trees.trunk, V.trees.a, V.trees.b], i);
  V.built = true;
  updateVerge(true);
}

// ----- per-station placement ---------------------------------------------------
function placeWall(idx, slot) {
  const W = VERGE.wall, d = VERGE.dummy, s = (idx + 0.5) * WALL_SEG, sp = samplePath(s, _sp);
  const yaw = Math.atan2(sp.hx, sp.hz), lat = ROAD_WIDTH / 2 + WALL_OFF;
  for (let k = 0; k < 2; k++) {
    const side = k === 0 ? 1 : -1, i = slot * 2 + k;
    if (!wallAt(idx, side) || VERGE.broken.has(idx * 2 + k)) { vergeHide([W.mesh], i); continue; }
    const h = lhash(idx, 80 + k);
    d.position.set(sp.x + sp.nx * side * lat, sp.y - 0.18, sp.z + sp.nz * side * lat);
    d.rotation.set(0, yaw, 0);
    d.scale.set(1, 0.9 + h * 0.22, 1.04 + Math.abs(curvatureAt(s)) * lat);   // overlap neighbours round bends
    d.updateMatrix(); W.mesh.setMatrixAt(i, d.matrix);
    vergeTint(W.mesh, i, W.stone, h, 0.1);
  }
}
function placeGrass(idx, slot) {
  const G = VERGE.grass, d = VERGE.dummy, s = idx * G.ring.gap;
  if (vergeNearRiver(s)) { vergeHide([G.mesh], slot * 2); vergeHide([G.mesh], slot * 2 + 1); return; }
  for (let k = 0; k < 2; k++) {
    const side = k === 0 ? 1 : -1, i = slot * 2 + k, h = lhash(idx, 90 + k), h2 = lhash(idx, 92 + k);
    const sp = samplePath(s + (h2 - 0.5) * G.ring.gap, _sp), lat = ROAD_WIDTH / 2 + 0.45 + h * 2.2;
    d.position.set(sp.x + sp.nx * side * lat, sp.y - 0.2, sp.z + sp.nz * side * lat);
    d.rotation.set(0, h2 * 6.283, 0);
    const sc = 0.55 + lhash(idx, 94 + k) * 0.6;
    d.scale.set(sc * 1.25, sc * (0.8 + h2 * 0.45), sc * 1.25);
    d.updateMatrix(); G.mesh.setMatrixAt(i, d.matrix);
    vergeTint(G.mesh, i, h2 < 0.55 ? G.a : G.b, h, 0.12);
  }
}
function placeTree(idx, slot) {
  const T = VERGE.trees, d = VERGE.dummy, meshes = [T.trunk, T.a, T.b];
  for (let k = 0; k < 2; k++) {
    const side = k === 0 ? 1 : -1, i = slot * 2 + k, t = treeAt(idx, side);
    T.idx[i] = idx; T.r[i] = 0;
    if (!t) { vergeHide(meshes, i); continue; }
    const sp = samplePath(t.along, _sp);
    const x = sp.x + sp.nx * side * t.lat, z = sp.z + sp.nz * side * t.lat;
    d.position.set(x, sp.y - 0.25, z);
    d.rotation.set(0, t.yaw, 0);
    d.scale.set(t.scale, t.scale * (0.92 + lhash(idx, 96 + k) * 0.3), t.scale);
    d.updateMatrix();
    for (const m of meshes) m.setMatrixAt(i, d.matrix);
    const h = lhash(idx, 98 + k);
    vergeTint(T.a, i, T.aHex, h, 0.14); vergeTint(T.b, i, T.bHex, 1 - h, 0.1);
    T.x[i] = x; T.z[i] = z; T.r[i] = 0.42 * t.scale;
  }
}

function vergeFlush(meshes) {
  for (const m of meshes) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
}
// Called every frame from updateRoadside().
function updateVerge(force) {
  const V = VERGE; if (!V.built) return;
  if (V.rebase !== rebaseCount) { V.rebase = rebaseCount; force = true; }   // world shifted: re-lay
  if (ringUpdate(V.wall.ring, force)) vergeFlush([V.wall.mesh]);
  if (V.grass && ringUpdate(V.grass.ring, force)) vergeFlush([V.grass.mesh]);
  if (V.trees && ringUpdate(V.trees.ring, force)) vergeFlush([V.trees.trunk, V.trees.a, V.trees.b]);
}

// ----- collisions ----------------------------------------------------------------
function breakWall(idx, k) {
  const V = VERGE;
  V.broken.add(idx * 2 + k);
  if (V.broken.size > 400) V.broken.clear();                         // long drives: forget old holes
  const L = V.wall.ring;
  if (idx >= L.lo && idx <= L.hi) { placeWall(idx, ringSlot(L, idx)); vergeFlush([V.wall.mesh]); }
}
// Called from update() with the car's fresh projection onto the path.
function vergeCollide(proj) {
  const V = VERGE; if (!V.built) return;
  const lat = proj.lateral, prev = V.prevLat;
  V.prevLat = lat;
  const wl = ROAD_WIDTH / 2 + WALL_OFF;
  if (Math.abs(lat - prev) < 6) {                                     // ignore teleports (start, live re-seat)
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? 1 : -1, a = prev * side - wl, b = lat * side - wl;
      if ((a < 0) === (b < 0)) continue;                              // didn't cross this side's wall line
      const f = proj.s / WALL_SEG, idx = Math.floor(f);
      if (!wallAt(idx, side) || V.broken.has(idx * 2 + k)) continue;
      const speed = Math.abs(State.speed);
      if (speed >= WALL_BREAK_MS) {
        breakWall(idx, k);
        const nb = f - idx < 0.5 ? idx - 1 : idx + 1;                 // the car straddles two stones' worth
        if (wallAt(nb, side)) breakWall(nb, k);
        State.speed *= 0.72;
        playSmash('rock'); shakeCamera(0.45, 'roll');
        spawnBlood(State.carX, proj.y + 0.6, State.carZ, 16, 'dust');
      } else {
        const back = side * (a < 0 ? wl - 0.05 : wl + 0.05) - lat;    // too slow: stay on the side you came from
        State.carX += proj.nx * back; State.carZ += proj.nz * back;
        State.speed *= 0.4; V.prevLat = lat + back;
      }
    }
  }
  const T = V.trees; if (!T) return;
  const L = T.ring, k = lat >= 0 ? 0 : 1, i0 = Math.floor(proj.s / TREE_GAP);
  for (let idx = i0 - 1; idx <= i0 + 1; idx++) {
    const i = ringSlot(L, idx) * 2 + k;
    if (T.idx[i] !== idx || !T.r[i]) continue;
    const dx = State.carX - T.x[i], dz = State.carZ - T.z[i], minD = T.r[i] + CAR_R, d2 = dx * dx + dz * dz;
    if (d2 >= minD * minD || d2 < 1e-4) continue;
    const d = Math.sqrt(d2), preHit = Math.abs(State.speed);
    State.carX += (dx / d) * (minD - d); State.carZ += (dz / d) * (minD - d);
    State.speed *= 0.86;
    if (preHit > 10) shakeCamera(0.1);
    if (State.mode === 'challenge' && preHit > 9 && dmgCool <= 0) { dmgCool = 0.8; damageVehicle(2 + Math.min(4, (preHit - 9) * 0.3)); }
  }
}
