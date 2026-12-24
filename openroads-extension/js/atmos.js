// ---------------------------------------------------------------------------
// Atmosphere particles. Two pooled point clouds with per-particle size and alpha:
//   soft  (normal blending, fogged)  chimney smoke, waterfall spray, low mist
//   glow  (additive)                 fireflies after dusk
// All randomness comes from vfxRand (never Math.random), and everything is placed from the
// path each time it spawns, so a floating-origin rebase only has to clear the pools.
// ---------------------------------------------------------------------------
const ATMOS_VERT = `attribute float aSize; attribute float aAlpha; attribute vec3 aCol;
uniform float uScale; varying float vA; varying vec3 vC;
#include <fog_pars_vertex>
void main() {
  vA = aAlpha; vC = aCol;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = aSize * uScale / max(0.1, -mvPosition.z);
  #include <fog_vertex>
}`;
const ATMOS_FRAG = `uniform sampler2D map; varying float vA; varying vec3 vC;
#include <fog_pars_fragment>
void main() {
  float a = texture2D(map, gl_PointCoord).a * vA;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vC, a);
  #include <tonemapping_fragment>
  #include <encodings_fragment>
  #include <fog_fragment>
}`;
const ATMOS = { soft: null, glow: null, rebase: -1, smokeT: 0, sprayT: 0, mistT: 0, flies: [], scale: { value: 400 } };
const FIREFLY_N = { low: 0, med: 70, high: 130 };
const SMOKE_RANGE = 240, MIST_N = { low: 0, med: 14, high: 26 };

function makeCloud(max, additive) {
  const geo = new THREE.BufferGeometry();
  const A = { max, head: 0, pos: new Float32Array(max * 3), col: new Float32Array(max * 3), size: new Float32Array(max),
              alpha: new Float32Array(max), life: new Float32Array(max), span: new Float32Array(max), vel: new Float32Array(max * 3),
              grow: new Float32Array(max), peak: new Float32Array(max), pts: null };
  for (let i = 0; i < max; i++) A.pos[i * 3 + 1] = -1000;
  geo.setAttribute('position', new THREE.BufferAttribute(A.pos, 3));
  geo.setAttribute('aCol', new THREE.BufferAttribute(A.col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(A.size, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(A.alpha, 1));
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, uScale: { value: 400 } }]);
  uniforms.map.value = makeDotTexture(); uniforms.uScale = ATMOS.scale;
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: ATMOS_VERT, fragmentShader: ATMOS_FRAG, transparent: true,
    depthWrite: false, fog: !additive, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
  A.pts = new THREE.Points(geo, mat); A.pts.frustumCulled = false; A.pts.renderOrder = 3;
  scene.add(A.pts);
  return A;
}
// One puff. vy/drift in m/s, size grows by `grow` m/s, alpha rises to `peak` then fades out.
function puff(A, x, y, z, vx, vy, vz, size, grow, peak, life, r, g, b) {
  const i = A.head; A.head = (A.head + 1) % A.max;
  A.pos[i * 3] = x; A.pos[i * 3 + 1] = y; A.pos[i * 3 + 2] = z;
  A.vel[i * 3] = vx; A.vel[i * 3 + 1] = vy; A.vel[i * 3 + 2] = vz;
  A.size[i] = size; A.grow[i] = grow; A.peak[i] = peak; A.life[i] = A.span[i] = life; A.alpha[i] = 0;
  A.col[i * 3] = r; A.col[i * 3 + 1] = g; A.col[i * 3 + 2] = b;
}
function stepCloud(A, dt, gravity) {
  let any = false;
  for (let i = 0; i < A.max; i++) {
    if (A.life[i] <= 0) continue;
    any = true; A.life[i] -= dt;
    if (A.life[i] <= 0) { A.pos[i * 3 + 1] = -1000; A.alpha[i] = 0; continue; }
    A.vel[i * 3 + 1] -= gravity * dt;
    A.pos[i * 3] += A.vel[i * 3] * dt; A.pos[i * 3 + 1] += A.vel[i * 3 + 1] * dt; A.pos[i * 3 + 2] += A.vel[i * 3 + 2] * dt;
    A.size[i] += A.grow[i] * dt;
    const t = 1 - A.life[i] / A.span[i];                       // 0 → 1 over the puff's life
    A.alpha[i] = A.peak[i] * Math.min(1, t * 6) * (1 - t) * (1 - t);
  }
  if (!any && !A.dirty) return;
  A.dirty = any;
  const at = A.pts.geometry.attributes;
  at.position.needsUpdate = true; at.aSize.needsUpdate = true; at.aAlpha.needsUpdate = true; at.aCol.needsUpdate = true;
}
function clearCloud(A) { if (!A) return; A.life.fill(0); A.alpha.fill(0); for (let i = 0; i < A.max; i++) A.pos[i * 3 + 1] = -1000; A.dirty = true; }

function buildAtmos() {
  [ATMOS.soft, ATMOS.glow].forEach(A => { if (A && A.pts) { scene.remove(A.pts); A.pts.geometry.dispose(); A.pts.material.dispose(); } });
  ATMOS.soft = ATMOS.glow = null; ATMOS.flies = []; ATMOS.rebase = rebaseCount;
  const q = Settings.quality;
  if (q === 'low') return;
  ATMOS.soft = makeCloud(q === 'high' ? 520 : 300, false);
  ATMOS.glow = makeCloud(FIREFLY_N[q] + 8, true);
  for (let i = 0; i < FIREFLY_N[q]; i++) ATMOS.flies.push({ s: -1e9, lat: 0, h: 0, ph: vfxRand() * 6.283, sp: 0.5 + vfxRand() * 0.9 });
}

// ----- pure gates (also used by the harness) ---------------------------------------------
// Fireflies: warm evenings only. glow = DN.f.glow (0 day → 1 night), rain = 1 while it rains.
function fireflyLevel(glow, season, rain) {
  if (season === 'winter' || season === 'desert') return 0;
  return Math.max(0, Math.min(1, (glow - 0.15) / 0.5)) * Math.max(0, 1 - (rain || 0) * 2);
}
// Low mist: dawn and dusk, thicker in the wet seasons, burnt off by midday.
function mistLevel(f, season, fogMul) {
  const base = season === 'desert' ? 0 : (season === 'monsoon' || season === 'winter' ? 0.45 : 0.2);
  return Math.min(1, (f.dusk * 0.9 + f.night * 0.35) * (base + 0.55) + Math.max(0, (fogMul || 1) - 1) * 0.5) * (season === 'desert' ? 0 : 1);
}
// World position of a point given in a yawed group's local frame.
function localToWorldXZ(px, pz, yaw, lx, lz, out) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  out.x = px + lx * c + lz * s; out.z = pz - lx * s + lz * c; return out;
}

const _asp = {}, _aw = { x: 0, z: 0 };
function updateAtmos(dt) {
  applyNightFades(DN.f.glow);
  if (!ATMOS.soft) return;
  if (ATMOS.rebase !== rebaseCount) { ATMOS.rebase = rebaseCount; clearCloud(ATMOS.soft); clearCloud(ATMOS.glow); ATMOS.flies.forEach(f => { f.s = -1e9; }); }
  if (renderer && renderer.domElement) ATMOS.scale.value = (renderer.domElement.height || 800) * 0.83;
  const fog = scene.fog ? scene.fog.color : null, lit = 0.25 + 0.75 * DN.f.day;
  emitSmoke(dt, fog, lit); emitSpray(dt, lit); emitMist(dt, fog, lit);
  stepCloud(ATMOS.soft, dt, 0);
  updateFireflies(dt);
}

// Chimneys of the cottages in view, and campfires: grey puffs that rise, drift and thin out.
function emitSmoke(dt, fog, lit) {
  ATMOS.smokeT -= dt; if (ATMOS.smokeT > 0) return; ATMOS.smokeT = 0.22;
  const wind = 0.5 + WX.cur.cloud * 1.2, day = DN.f.day;
  // lit grey by day; after dark only a shade paler than the night sky behind it
  const fr = fog ? fog.r : 0.1, fg = fog ? fog.g : 0.1, fb = fog ? fog.b : 0.1, mixc = (n) => n * 1.5 + 0.02 + (0.6 - n * 1.5) * day;
  const from = (it, loc, scale) => {
    if (!it.active || Math.abs(it.s - State.s) > SMOKE_RANGE) return;
    const m = it.mesh, w = localToWorldXZ(m.position.x, m.position.z, m.rotation.y, loc[0], loc[2], _aw);
    puff(ATMOS.soft, w.x + (vfxRand() - 0.5) * 0.2, m.position.y + loc[1], w.z + (vfxRand() - 0.5) * 0.2,
      wind * (0.6 + vfxRand() * 0.5), 1.1 + vfxRand() * 0.6, wind * 0.35, 0.9 * scale, 0.75 * scale, 0.36, 5.5 + vfxRand() * 2, mixc(fr), mixc(fg), mixc(fb));
  };
  (LAYOUT.pools.house || []).forEach(it => { if (it.mesh.userData.chimney) from(it, it.mesh.userData.chimney, 1); });
  (LAYOUT.pools.campsite || []).forEach(it => { if (it.mesh.userData.fire) from(it, [0, 1.2, 0], 0.7); });
}
// Waterfalls: white spray thrown up from the plunge pool, plus slow mist hanging over it.
function emitSpray(dt, lit) {
  ATMOS.sprayT -= dt; if (ATMOS.sprayT > 0) return; ATMOS.sprayT = 0.05;
  for (const g of bridges) {
    const b = g.userData.fallBase; if (!g.visible || !b) continue;
    const w = localToWorldXZ(g.position.x, g.position.z, g.rotation.y, b[0], b[2] + (vfxRand() - 0.5) * (FALL_W - 2), _aw);
    const out = localToWorldXZ(0, 0, g.rotation.y, 1.4 + vfxRand() * 2.2, (vfxRand() - 0.5) * 2.4, { x: 0, z: 0 });
    puff(ATMOS.soft, w.x, g.position.y + b[1], w.z, out.x, 1.6 + vfxRand() * 2.6, out.z, 0.7, 1.5, 0.5, 1.1 + vfxRand() * 0.7, lit, lit, lit);
    if (vfxRand() < 0.12) puff(ATMOS.soft, w.x, g.position.y + 1.5, w.z, out.x * 0.25, 0.45, out.z * 0.25, 4.5, 2.2, 0.2, 5 + vfxRand() * 3, lit, lit, lit);
  }
}
// Low mist drifting across the fields beside the road at dawn, dusk and in wet weather.
function emitMist(dt, fog, lit) {
  const n = MIST_N[Settings.quality] || 0, lvl = mistLevel(DN.f, selectedSeason, WX.cur.fogMul);
  if (!n || lvl < 0.05 || !fog) return;
  ATMOS.mistT -= dt; if (ATMOS.mistT > 0) return; ATMOS.mistT = 7 / n;
  const s = State.s + 30 + vfxRand() * 220, side = vfxRand() < 0.5 ? -1 : 1, lat = side * (ROAD_WIDTH / 2 + 6 + vfxRand() * 36);
  if (LOC.seaOn && lat < 0) return;
  const sp = samplePath(s, _asp), x = sp.x + sp.nx * lat, z = sp.z + sp.nz * lat;
  const y = heightFromPath(sp.y, lat, x, z, s) + 0.9, k = 0.55 + 0.45 * lit;
  puff(ATMOS.soft, x, y, z, 0.35, 0.03, 0.2, 12 + vfxRand() * 9, 0.4, 0.55 * lvl,
    16, Math.min(1, fog.r * 1.25 + 0.22) * k, Math.min(1, fog.g * 1.25 + 0.22) * k, Math.min(1, fog.b * 1.25 + 0.24) * k);
}
// Fireflies keep a station on the path (arc-length, lateral, height) and wander round it;
// one that falls behind the car is re-seated ahead.
function updateFireflies(dt) {
  const A = ATMOS.glow, lvl = fireflyLevel(DN.f.glow, selectedSeason, WX.kind === 'rain' ? 1 : 0), t = WATER.time.value;
  if (!ATMOS.flies.length) return;
  if (lvl <= 0) { if (A.dirty) { clearCloud(A); stepCloud(A, 0, 0); A.dirty = false; } return; }
  for (let i = 0; i < ATMOS.flies.length; i++) {
    const f = ATMOS.flies[i];
    if (f.s < State.s - 15 || f.s > State.s + 170) {
      f.s = State.s + (f.s < -1e8 ? vfxRand() * 170 : 120 + vfxRand() * 50);
      f.lat = (vfxRand() < 0.5 ? -1 : 1) * (ROAD_WIDTH / 2 + 1.5 + vfxRand() * 26); f.h = 0.5 + vfxRand() * 2.6;
      const sp = samplePath(f.s, _asp); f.x = sp.x + sp.nx * f.lat; f.z = sp.z + sp.nz * f.lat;
      f.y = heightFromPath(sp.y, f.lat, f.x, f.z, f.s) + f.h;
    }
    const a = t * f.sp + f.ph;
    A.pos[i * 3] = f.x + Math.sin(a) * 1.4 + Math.sin(a * 0.37) * 2; A.pos[i * 3 + 1] = f.y + Math.sin(a * 1.7) * 0.5; A.pos[i * 3 + 2] = f.z + Math.cos(a * 0.8) * 1.6;
    const blink = Math.max(0, Math.sin(a * 2.3 + f.ph * 3));
    A.alpha[i] = lvl * blink * blink; A.size[i] = 0.5;
    A.col[i * 3] = 0.62; A.col[i * 3 + 1] = 0.85; A.col[i * 3 + 2] = 0.12; A.life[i] = 0;
  }
  A.dirty = true;
  const at = A.pts.geometry.attributes;
  at.position.needsUpdate = true; at.aSize.needsUpdate = true; at.aAlpha.needsUpdate = true; at.aCol.needsUpdate = true;
}
