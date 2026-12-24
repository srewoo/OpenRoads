// ---------------------------------------------------------------------------
// Horizon: layered ridgelines + the sky's base colours.
//
// Three concentric bands ride with the car just past the terrain grid. Each is a ring whose top
// edge follows a smooth ridge profile; the farther the band, the taller and the closer to the
// fog colour, so they stack into hazy depth (aerial perspective) the way real hills do. They
// replace the old ring of hemispheres, which read as bubbles.
//
// The profile is a pure function of (angle, band, ROUTE_SEED): no Math.random, so the shared
// gameplay RNG is untouched and a world code always gets the same skyline.
// Not thread-safe (main thread only). The group is a child of terrainGroup: buildWorld disposes it.
// ---------------------------------------------------------------------------
const RIDGE_BANDS = [            // r: ring radius (m), h: peak height (m), haze: mix toward the fog colour
  { r: 292, h: 24, haze: 0.38 },
  { r: 430, h: 46, haze: 0.62 },
  { r: 600, h: 82, haze: 0.8 }   // must stay inside the sky dome (R = 640)
];
const RIDGE_SEGS = 120;          // segments round each ring
const RIDGE_BASE = -40;          // m: bottom edge, below any road elevation the camera reaches

// Ridge height 0..1 at angle a (radians) for band k. Sums of sines at coprime frequencies so the
// profile closes seamlessly at 2π; alpine adds sharper peaks.
function ridgeProfile(a, k) {
  const p = (n) => lhash(k * 7 + n, 211) * Math.PI * 2;
  let v = 0.5 + 0.28 * Math.sin(a * 2 + p(1)) + 0.2 * Math.sin(a * 5 + p(2)) + 0.12 * Math.sin(a * 11 + p(3)) + 0.06 * Math.sin(a * 23 + p(4));
  if (LOC.def.rock) v = v * 0.7 + 0.45 * Math.pow(Math.abs(Math.sin(a * (4 + k) + p(5))), 3);   // jagged peaks
  return v < 0.14 ? 0.14 : (v > 1 ? 1 : v);
}

function buildHorizon(S) {
  const g = new THREE.Group();
  const bands = Settings.quality === 'low' ? RIDGE_BANDS.slice(0, 2) : RIDGE_BANDS;
  bands.forEach((B, k) => {
    const pos = [], idx = [];
    for (let i = 0; i <= RIDGE_SEGS; i++) {
      const a = (i / RIDGE_SEGS) * Math.PI * 2, x = Math.sin(a) * B.r, z = Math.cos(a) * B.r;
      pos.push(x, RIDGE_BASE, z, x, B.h * LOC.hillY * ridgeProfile(a, k), z);
      if (i < RIDGE_SEGS) { const j = i * 2; idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // own copy (DoubleSide must not leak to cached land), a touch darker than the haze mix: the
    // band faces the camera square-on, so full sun on it glared white
    const mat = MAT.land(new THREE.Color(locHillHex(S, B.haze)).multiplyScalar(0.86).getHex()).clone();
    mat.userData = {}; mat.side = THREE.DoubleSide;
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    g.add(m);
  });
  return g;
}

// Zenith + horizon colours of the daytime sky, per season. Authored (not derived from the season
// swatch: deriving gave spring a green sky and desert a tan one). The renderer tone-maps (ACES),
// which washes pale colours out to grey, so these are deeper and more saturated than they look
// on screen. Monsoon stays overcast.
const SKY_DAY = {
  summer:  { top: 0x0f80d8, horizon: 0x55bdf8 },
  spring:  { top: 0x2b8fd6, horizon: 0x86cdf2 },
  winter:  { top: 0x4f8cc4, horizon: 0xa9cbe6 },
  monsoon: { top: 0x587590, horizon: 0x8fa3b2 },
  desert:  { top: 0x2a7fcc, horizon: 0x8cc2ea }   // the warm dusty band comes from the fog-coloured rim
};
function skyColors() {
  const c = SKY_DAY[selectedSeason] || SKY_DAY.summer;
  return { top: new THREE.Color(c.top), horizon: new THREE.Color(c.horizon) };
}
