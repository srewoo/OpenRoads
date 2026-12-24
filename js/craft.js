// ---------------------------------------------------------------------------
// Procedural craft: noise-displaced rock, a small mesh builder for hand-assembled
// buildings, and the stone surface maps. Everything is derived from hashes, never
// Math.random (the shared gameplay RNG must keep its draw order).
// ---------------------------------------------------------------------------

// ----- 3-D value noise ---------------------------------------------------------
function n3hash(x, y, z) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let u = x - xi, v = y - yi, w = z - zi;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const L = (a, b, t) => a + (b - a) * t;
  const row = (dy, dz) => L(n3hash(xi, yi + dy, zi + dz), n3hash(xi + 1, yi + dy, zi + dz), u);
  return L(L(row(0, 0), row(1, 0), v), L(row(0, 1), row(1, 1), v), w);
}
function fbm3(x, y, z, oct) {
  let sum = 0, amp = 0.5, norm = 0;
  for (let o = 0; o < oct; o++) { sum += noise3(x, y, z) * amp; norm += amp; x *= 2.03; y *= 2.03; z *= 2.03; amp *= 0.5; }
  return sum / norm;      // 0..1
}

// How far a unit-sphere point is pushed out: broad lumps plus sharp creases. Pure.
function rockRadius(x, y, z, seed) {
  const o = seed * 13.7;
  const lump = fbm3(x * 1.3 + o, y * 1.3 - o, z * 1.3 + o * 0.5, 3);
  const crease = Math.abs(fbm3(x * 3.1 - o, y * 3.1 + o, z * 3.1, 2) - 0.5) * 2;
  const grit = fbm3(x * 7.3 + o, y * 7.3, z * 7.3 - o, 2) - 0.5;
  return 0.72 + lump * 0.62 - (1 - crease) * 0.12 + grit * 0.09;
}

// A boulder: an icosphere displaced by rockRadius, flattened underneath, with baked vertex
// colours (weathered grey, darker creases, moss on the faces that look upward).
const ROCK_GEO = {};
// flatTop (0..1, optional) planes the top off at that height: a ledge to stand water on.
function rockGeometry(seed, detail, rockHex, mossHex, flatTop) {
  const key = seed + ':' + detail + ':' + rockHex + ':' + mossHex + ':' + flatTop;
  if (ROCK_GEO[key]) return ROCK_GEO[key];
  const g = new THREE.IcosahedronGeometry(1, detail), pos = g.attributes.position;
  const n = pos.count || 0, col = new Float32Array(n * 3);
  const rock = new THREE.Color(rockHex), moss = new THREE.Color(mossHex), c = new THREE.Color();
  const P = [];
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), r = rockRadius(x, y, z, seed);
    const yy = y < 0 ? y * 0.45 : y;                    // sits on the ground, not balanced on a point
    pos.setXYZ(i, x * r, flatTop ? Math.min(flatTop, yy * r) : yy * r, z * r); P.push(r);
  }
  g.computeVertexNormals();                              // non-indexed → faceted, reads as fractured stone
  const nor = g.attributes.normal;
  for (let i = 0; i < n; i++) {
    const up = nor.getY(i), x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const patch = fbm3(x * 2.2 + seed, y * 2.2, z * 2.2 - seed, 2);
    const m = mossHex == null ? 0 : Math.max(0, Math.min(1, (up - 0.45) * 2.4)) * Math.max(0, Math.min(1, (patch - 0.38) * 5));
    const shade = 0.62 + (P[i] - 0.72) * 1.0 + (n3hash(Math.floor(i / 3) * 0.37, seed, 3) - 0.5) * 0.14;   // per-facet variation
    c.copy(rock).multiplyScalar(shade).lerp(moss, m * 0.85);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.userData.shared = true;
  ROCK_GEO[key] = g;
  return g;
}
function flushCraftCache() { Object.keys(ROCK_GEO).forEach(k => { if (ROCK_GEO[k].dispose) ROCK_GEO[k].dispose(); delete ROCK_GEO[k]; }); }
function mossHexFor() { return selectedSeason === 'desert' ? null : (selectedSeason === 'winter' ? 0xe6ecef : 0x5f7f3a); }
function rockHexFor() { return selectedSeason === 'desert' ? 0xb98f68 : 0x80858a; }
function rockMaterial() { return sMat(0xffffff, { vertexColors: true, rough: 0.92, stone: true }); }

// A peak: a cone whose flanks are pushed in and out by noise, coloured by height (scree,
// rock, snow line). Unit size: the layout scales it per spawn.
function peakGeometry(seed, rockHex, capHex, mesa) {
  const g = mesa ? new THREE.CylinderGeometry(0.72, 1, 1, 22, 7) : new THREE.ConeGeometry(1, 1, 22, 9);
  g.translate(0, 0.5, 0);
  const pos = g.attributes.position, n = pos.count || 0, col = new Float32Array(n * 3);
  const rock = new THREE.Color(rockHex), cap = new THREE.Color(capHex == null ? rockHex : capHex), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), rad = Math.hypot(x, z);
    const a = Math.atan2(z, x), ax = Math.cos(a) * 1.6, az = Math.sin(a) * 1.6;
    const ridge = fbm3(ax + seed * 3.1, y * 2.6, az - seed * 1.7, 3) - 0.5;
    const k = 1 + ridge * (mesa ? 0.34 : 0.62);
    const lift = mesa ? 0 : (fbm3(ax * 0.7 - seed, 0.3, az * 0.7, 2) - 0.5) * 0.16 * y;
    if (rad > 1e-4) pos.setXYZ(i, x * k, y + lift, z * k);
    const snow = capHex == null ? 0 : Math.max(0, Math.min(1, (y + ridge * 0.22 - 0.6) * 7));
    c.copy(rock).multiplyScalar(0.8 + ridge * 0.5 + y * 0.12).lerp(cap, snow);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// ----- mesh builder: many boxes and prisms welded into one draw call -----------------
function meshBuilder() { return { p: [], n: [], c: [], u: [], col: new THREE.Color() }; }
function mbQuad(B, a, b, c, d, nx, ny, nz, hex, uw, uh) {   // a,b,c,d anticlockwise seen from outside
  B.col.setHex(hex);
  [[a, 0, 0], [b, uw, 0], [c, uw, uh], [a, 0, 0], [c, uw, uh], [d, 0, uh]].forEach(([v, s, t]) => {
    B.p.push(v[0], v[1], v[2]); B.n.push(nx, ny, nz); B.c.push(B.col.r, B.col.g, B.col.b); B.u.push(s, t);
  });
}
const MB_UV = 0.4;     // texture repeats per metre → stone courses keep one scale on every wall
function mbBox(B, w, h, d, x, y, z, hex) {
  const x0 = x - w / 2, x1 = x + w / 2, y0 = y - h / 2, y1 = y + h / 2, z0 = z - d / 2, z1 = z + d / 2, k = MB_UV;
  mbQuad(B, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, hex, w * k, h * k);
  mbQuad(B, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1, hex, w * k, h * k);
  mbQuad(B, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0, hex, d * k, h * k);
  mbQuad(B, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0, hex, d * k, h * k);
  mbQuad(B, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0, hex, w * k, d * k);
}
// Gable prism: triangle across X (base w, height h), ridge along Z (length d), base at y.
// slabs=true emits the two roof planes; ends=true the two triangular gable walls.
function mbGable(B, w, h, d, x, y, z, hex, slabs, ends) {
  const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, yt = y + h, sl = Math.hypot(w / 2, h), k = MB_UV;
  if (slabs) {
    mbQuad(B, [x1, y, z1], [x1, y, z0], [x, yt, z0], [x, yt, z1], h / sl, (w / 2) / sl, 0, hex, d * k, sl * k);
    mbQuad(B, [x0, y, z0], [x0, y, z1], [x, yt, z1], [x, yt, z0], -h / sl, (w / 2) / sl, 0, hex, d * k, sl * k);
  }
  if (ends) {
    B.col.setHex(hex);
    [[z1, 1, [x0, x1, x]], [z0, -1, [x1, x0, x]]].forEach(([zz, nz, xs]) => {
      [[xs[0], y], [xs[1], y], [xs[2], yt]].forEach(([vx, vy]) => {
        B.p.push(vx, vy, zz); B.n.push(0, 0, nz); B.c.push(B.col.r, B.col.g, B.col.b); B.u.push((vx - x0) * k, (vy - y) * k);
      });
    });
  }
}
function mbMesh(B, mat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(B.p), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(B.n), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(B.c), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(B.u), 2));
  return new THREE.Mesh(g, mat);
}

// ----- stone surface maps ------------------------------------------------------------
// Coursed rubble: rows of irregular blocks with mortar joints. Returns the colour map and,
// from the same heights, a tangent-space normal map (used by the Realistic art style).
let _stoneMaps = null;
function stoneMaps() {
  if (_stoneMaps) return _stoneMaps;
  const W = 256, cv = document.createElement('canvas'), hv = document.createElement('canvas');
  cv.width = cv.height = hv.width = hv.height = W;
  const x = cv.getContext('2d'), h = hv.getContext('2d');
  let s = 0x51f3a7c1;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  x.fillStyle = '#8f8a80'; x.fillRect(0, 0, W, W); h.fillStyle = '#000'; h.fillRect(0, 0, W, W);
  const rows = 8, rh = W / rows;
  for (let r = 0; r < rows; r++) {
    let px = -rnd() * 30;
    while (px < W) {
      const bw = 26 + rnd() * 34, g = 168 + Math.floor(rnd() * 56), warm = Math.floor(rnd() * 14);
      x.fillStyle = 'rgb(' + (g + warm) + ',' + (g + warm * 0.5) + ',' + (g - warm) + ')';
      x.fillRect(px + 2, r * rh + 2, bw - 4, rh - 4);
      const lv = 150 + Math.floor(rnd() * 100);
      h.fillStyle = 'rgb(' + lv + ',' + lv + ',' + lv + ')'; h.fillRect(px + 3, r * rh + 3, bw - 6, rh - 6);
      px += bw;
    }
  }
  const map = new THREE.CanvasTexture(cv);
  const normalMap = normalFromHeight(hv, 2.2);
  [map, normalMap].forEach(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.userData = { shared: true }; });
  _stoneMaps = { map, normalMap };
  return _stoneMaps;
}
// Sobel a greyscale height canvas into a normal map texture.
function normalFromHeight(canvas, strength) {
  const W = canvas.width, H = canvas.height, ctx = canvas.getContext('2d');
  const src = ctx.getImageData(0, 0, W, H), d = src && src.data;
  if (!d || !d.length) return new THREE.CanvasTexture(canvas);          // headless stub: no pixels to read
  const out = ctx.createImageData(W, H), o = out.data;
  const at = (px, py) => d[(((py + H) % H) * W + ((px + W) % W)) * 4] / 255;
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const dx = (at(px + 1, py) - at(px - 1, py)) * strength, dy = (at(px, py + 1) - at(px, py - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (py * W + px) * 4;
    o[i] = (-dx / l * 0.5 + 0.5) * 255; o[i + 1] = (dy / l * 0.5 + 0.5) * 255; o[i + 2] = (1 / l * 0.5 + 0.5) * 255; o[i + 3] = 255;
  }
  const nc = document.createElement('canvas'); nc.width = W; nc.height = H;
  nc.getContext('2d').putImageData(out, 0, 0);
  return new THREE.CanvasTexture(nc);
}

// ----- sky environment map (Realistic style) -----------------------------------------
// PBR surfaces need something to reflect: a tiny gradient sky (zenith, horizon, ground) is
// prefiltered into an environment map and re-made whenever the sky colours move noticeably.
const ENV = { rt: null, pmrem: null, key: '', scene: null, mesh: null };
function envKey(top, hor, low) { return [top, hor, low].map(c => [c.r, c.g, c.b].map(v => Math.round(v * 20)).join('.')).join('|'); }
function updateEnvMap(top, hor, low) {
  if (!scene || !renderer) return;
  if (!isReal() || typeof THREE.PMREMGenerator !== 'function') {
    if (ENV.rt) { ENV.rt.dispose(); ENV.rt = null; ENV.key = ''; }
    scene.environment = null; return;
  }
  const key = envKey(top, hor, low) + '|' + Math.round(DN.f.day * 10);
  if (key === ENV.key) return;
  ENV.key = key;
  if (!ENV.scene) {
    ENV.scene = new THREE.Scene();
    const g = new THREE.SphereGeometry(50, 24, 12);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count || 0) * 3), 3));
    ENV.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
    ENV.scene.add(ENV.mesh);
  }
  const pos = ENV.mesh.geometry.attributes.position, col = ENV.mesh.geometry.attributes.color, c = new THREE.Color();
  for (let i = 0; i < (pos.count || 0); i++) {
    const h = pos.getY(i) / 50;                                  // -1 nadir → 1 zenith
    // below the horizon the "sky" is the land itself; the whole map is kept dim so it only
    // fills shadows and tints reflections, and the sun still does the modelling
    if (h < 0) c.copy(hemiLight.groundColor).multiplyScalar(0.16 + 0.34 * DN.f.day);
    else {
      c.copy(hor).lerp(top, Math.pow(h, 0.6));
      const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;      // skylight is far less blue than the sky looks
      c.r += (l * 1.06 - c.r) * 0.6; c.g += (l - c.g) * 0.6; c.b += (l * 0.98 - c.b) * 0.6;
      c.multiplyScalar(0.5);
    }
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
  if (!ENV.pmrem) ENV.pmrem = new THREE.PMREMGenerator(renderer);
  const old = ENV.rt;
  ENV.rt = ENV.pmrem.fromScene(ENV.scene, 0.03);
  scene.environment = ENV.rt.texture;
  if (old) old.dispose();
}
