// ---------------------------------------------------------------------------
// Undergrowth: ferns, flower clumps and shrubs scattered through the strip behind the
// verge, as three InstancedMeshes on one ring buffer (js/verge.js makeRing). Every plant
// gets its own yaw, lean, stretch and tint from hashes of its station index, so no two
// read alike while the whole layer stays three draw calls. Skipped on Low quality.
// ---------------------------------------------------------------------------
const FLORA = { built: false, ring: null, rebase: -1, fern: null, bloom: null, shrub: null, pal: null, dummy: null, color: null };
const FLORA_NEAR = 3.7, FLORA_DEPTH = 12;     // m beyond the road edge: clear of the wall line, then this deep
const FLORA_DENSITY = { forest: 1, lakeside: 0.9, countryside: 0.85, highlands: 0.7, farmland: 0.6, town: 0.3 };

// Pure: what grows at this station on this side, or null. type 0 fern, 1 flowers, 2 shrub.
function floraAt(idx, side, gap) {
  const sd = side > 0 ? 1 : 2, s = idx * gap + (lhash(idx, 110 + sd) - 0.5) * gap;
  if (vergeNearRiver(s) || vergeNearSign(s)) return null;
  const dens = FLORA_DENSITY[regionAt(s)]; if (dens === undefined) return null;
  if (lhash(idx, 112 + sd) > dens * (0.35 + 0.65 * vergeNoise(s, 114 + sd))) return null;   // drifts and bare patches
  const d = lhash(idx, 116 + sd), lat = ROAD_WIDTH / 2 + FLORA_NEAR + d * d * FLORA_DEPTH;
  if (seaSide(side * lat, 1) || vergePieceNear(s, side, lat)) return null;
  const pick = lhash(idx, 118 + sd), winter = selectedSeason === 'winter', desert = selectedSeason === 'desert';
  let type = pick < 0.5 ? 0 : (pick < 0.76 ? 1 : 2);
  if (type === 1 && (winter || (desert && pick < 0.7))) type = 0;       // no blooms under snow, few in the desert
  if (desert && type === 0) type = 2;                                    // scrub, not ferns
  return { type, along: s, lat, yaw: lhash(idx, 120 + sd) * 6.283, scale: 0.7 + lhash(idx, 122 + sd) * 0.9,
           stretch: 0.75 + lhash(idx, 124 + sd) * 0.6, lean: (lhash(idx, 126 + sd) - 0.5) * 0.36, tint: lhash(idx, 128 + sd) };
}

// ----- geometry ---------------------------------------------------------------------
function floraGeo(pos, nor, col) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  return g;
}
// A fern: arching fronds, each a tapering ribbon bent outward and down at the tip.
function makeFernGeometry() {
  const rnd = vergeRng(9173), pos = [], nor = [], fronds = 11, segs = 4;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * 6.283 + rnd() * 0.5, len = 0.55 + rnd() * 0.5, rise = 0.45 + rnd() * 0.35, wd = 0.09 + rnd() * 0.05;
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx, pts = [];
    for (let k = 0; k <= segs; k++) {
      const t = k / segs, out = t * len, up = Math.sin(t * 2.2) * rise * (1 - t * 0.35), w = wd * (1 - t * 0.85);
      pts.push([dx * out - px * w, up, dz * out - pz * w, dx * out + px * w, up, dz * out + pz * w]);
    }
    for (let k = 0; k < segs; k++) {
      const p = pts[k], q = pts[k + 1];
      pos.push(p[0], p[1], p[2], p[3], p[4], p[5], q[3], q[4], q[5], p[0], p[1], p[2], q[3], q[4], q[5], q[0], q[1], q[2]);
      for (let v = 0; v < 6; v++) nor.push(dx * 0.35, 0.94, dz * 0.35);     // mostly up: shades like the ground
    }
  }
  return floraGeo(pos, nor);
}
// A flower clump: thin stems (dark vertex colour) topped with crossed-diamond heads (white,
// so the instance colour is the petal colour).
function makeBloomGeometry() {
  const rnd = vergeRng(5527), pos = [], nor = [], col = [];
  const tri = (a, b, c, shade) => { pos.push(...a, ...b, ...c); for (let v = 0; v < 3; v++) { nor.push(0, 1, 0); col.push(shade[0], shade[1], shade[2]); } };
  const stem = [0.22, 0.42, 0.2], petal = [1, 1, 1], eye = [1, 0.85, 0.35];
  for (let i = 0; i < 9; i++) {
    const a = rnd() * 6.283, r = rnd() * 0.42, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.32 + rnd() * 0.36, s = 0.07 + rnd() * 0.05;
    tri([x - 0.012, 0, z], [x + 0.012, 0, z], [x, h, z], stem);
    for (let k = 0; k < 2; k++) {                                   // two crossed diamonds = a head from any angle
      const ex = k === 0 ? s : 0, ez = k === 0 ? 0 : s;
      tri([x - ex, h, z - ez], [x + ex, h, z + ez], [x, h + s * 1.3, z], petal);
      tri([x - ex, h, z - ez], [x, h - s * 0.7, z], [x + ex, h, z + ez], petal);
    }
    tri([x - s * 0.35, h + s * 0.2, z + 0.004], [x + s * 0.35, h + s * 0.2, z + 0.004], [x, h + s * 0.75, z + 0.004], eye);
  }
  return floraGeo(pos, nor, col);
}
// A shrub: a small icosphere pushed about by noise into a lumpy clump of foliage.
function makeShrubGeometry() {
  const g = new THREE.IcosahedronGeometry(0.62, 1), pos = g.attributes.position, n = pos.count || 0;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), k = 0.72 + fbm3(x * 2.4 + 5, y * 2.4, z * 2.4 - 3, 2) * 0.7;
    pos.setXYZ(i, x * k, (y * k + 0.62) * 0.82, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function floraPalette(S) {
  const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
  const se = selectedSeason;
  if (se === 'winter') return { fern: [0x9a9070, 0x857a5c], shrub: [0x6f7a66, 0x8d9484], bloom: [0xffffff] };
  if (se === 'desert') return { fern: [0x9aa27a, 0x8a9468], shrub: [0x8f9a6a, 0xa3a878, 0x7d8a5c], bloom: [0xf2c14e, 0xe8843c] };
  const blooms = { spring: [0xf7a8c4, 0xfdfdf6, 0xf2d24e, 0xd98ad0], summer: [0xf2c832, 0xe0503c, 0xfdfdf6, 0x5a8ee0, 0xf09a3c], monsoon: [0xb48ae0, 0xfdfdf6, 0x7fb4e8] };
  return { fern: [mix(S.ground, 0x2f6e36, 0.62), mix(S.ground, 0x5f9a3c, 0.55), mix(S.ground, 0x86a83e, 0.45)],
           shrub: [mix(S.treeColor, 0x2f5a30, 0.45), mix(S.treeColor, 0x6a8f3a, 0.35)], bloom: blooms[se] || blooms.summer };
}

function buildFlora(S) {
  const F = FLORA, q = Settings.quality;
  F.built = false; F.fern = F.bloom = F.shrub = null;
  if (q === 'low') return;
  F.dummy = new THREE.Object3D(); F.color = new THREE.Color(); F.pal = floraPalette(S); F.rebase = rebaseCount;
  F.ring = makeRing(q === 'high' ? 1.3 : 2.4, ROAD_BACK, q === 'high' ? 210 : 150, placeFlora);
  const n = F.ring.n * 2, two = (vc) => { const m = surf(0xffffff, { vertexColors: !!vc, rough: 0.85 }); m.side = THREE.DoubleSide; return m; };
  F.fern = vergeMesh(makeFernGeometry(), two(false), n, false);
  F.bloom = vergeMesh(makeBloomGeometry(), two(true), n, false);
  F.shrub = vergeMesh(makeShrubGeometry(), surf(0xffffff, { rough: 0.9 }), n, q === 'high');
  [F.fern, F.bloom, F.shrub].forEach(m => { m.receiveShadow = true; for (let i = 0; i < n; i++) vergeHide([m], i); });
  F.built = true;
  updateFlora(true);
}
function placeFlora(idx, slot) {
  const F = FLORA, d = F.dummy, all = [F.fern, F.bloom, F.shrub], keys = ['fern', 'bloom', 'shrub'];
  for (let k = 0; k < 2; k++) {
    const side = k === 0 ? 1 : -1, i = slot * 2 + k, p = floraAt(idx, side, F.ring.gap);
    vergeHide(all, i);
    if (!p) continue;
    const sp = samplePath(p.along, _sp), x = sp.x + sp.nx * side * p.lat, z = sp.z + sp.nz * side * p.lat;
    d.position.set(x, heightFromPath(sp.y, side * p.lat, x, z, p.along) - 0.06, z);
    d.rotation.set(p.lean, p.yaw, p.lean * 0.6);
    d.scale.set(p.scale, p.scale * p.stretch, p.scale * (0.85 + p.tint * 0.3));
    d.updateMatrix();
    const mesh = all[p.type], pal = F.pal[keys[p.type]];
    mesh.setMatrixAt(i, d.matrix);
    F.color.setHex(pal[Math.floor(p.tint * pal.length) % pal.length]).offsetHSL((p.stretch - 1) * 0.05, 0, (p.tint - 0.5) * 0.12);
    mesh.setColorAt(i, F.color);
  }
}
function updateFlora(force) {
  const F = FLORA; if (!F.built) return;
  if (F.rebase !== rebaseCount) { F.rebase = rebaseCount; force = true; }
  if (ringUpdate(F.ring, force)) vergeFlush([F.fern, F.bloom, F.shrub]);
}
