// ---------------------------------------------------------------------------
// Day/night cycle + rolling weather.
//
// buildWorld() lights the scene for the season at noon; captureDayBase() snapshots that as
// the "day" palette and every ~0.2 s applyDayNight() re-derives sun direction/colour, sky
// gradient, fog, ambient/hemi fill, stars, moon, cloud tint, window/lamp glow and the
// headlight from (hour, weather). Nothing here touches Math.random (shared gameplay RNG).
//
//   Time of day setting: 'auto' cycles in Zen/Frame (starting at the real local hour, one
//   game day per DAY_SECONDS), follows the shared clock in Live, and is noon elsewhere.
// ---------------------------------------------------------------------------
const DAY_SECONDS = 30 * 60;          // one full day per 30 real minutes in Zen / Frame
const TOD_FIXED = { day: 11, sunset: 17.6, night: 23 };   // sunset = golden hour (sun ~6° up)
Settings.timeOfDay = (() => { const v = lsGet('openroads_tod', 'auto'); return ['auto', 'day', 'sunset', 'night'].includes(v) ? v : 'auto'; })();
function setTimeOfDay(v) { if (!['auto', 'day', 'sunset', 'night'].includes(v)) return; Settings.timeOfDay = v; lsSet('openroads_tod', v); }

const NIGHT = { fog: 0x0f1828, top: 0x040916, horizon: 0x16223a, amb: 0x5b6a9a, hemi: 0x2c3c66, moon: 0x9fb4ff, cloud: 0x2a3448 };
const DUSK = { fog: 0xf0b088, top: 0x5a6fa8, horizon: 0xf4a06a, sun: 0xffa060, cloud: 0xffc0a0 };
const DN = { hour: 11, base: null, applyT: 0, tagT: 0, stars: null, moon: null, headlight: null,
             f: { day: 1, dusk: 0, night: 0, glow: 0, elev: 1 } };
const NIGHT_MATS = [];                // { mat, max } — emissive that switches on after dark
const _dc = [0, 1, 2, 3, 4].map(() => new THREE.Color());
const smooth01 = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Register a material whose emissive (optionally masked, e.g. lit windows) glows at night.
function nightGlow(mat, mask, color, max) {
  if (!mat) return mat;
  mat.emissive = new THREE.Color(color == null ? 0xffffff : color);
  if (mask) mat.emissiveMap = mask;
  mat.emissiveIntensity = 0;
  NIGHT_MATS.push({ mat, max: max == null ? 1 : max });
  return mat;
}
function resetNightGlow() { NIGHT_MATS.length = 0; }

function dayCycles() { return State.mode === 'zen' || State.mode === 'frame'; }
function startHour() {
  if (State.mode === 'live') return liveHour(Date.now());
  if (Settings.timeOfDay !== 'auto') return TOD_FIXED[Settings.timeOfDay];
  if (!dayCycles()) return 11;
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;   // a frame on the wall matches the real sky at start
}

function captureDayBase(S) {
  const top = S.skyTop != null ? new THREE.Color(S.skyTop) : new THREE.Color(S.sky).offsetHSL(0, 0.18, -0.06);
  const cm = cloudGroup && cloudGroup.userData.mat;
  DN.base = {
    fog: scene.fog.color.clone(), fogDensity: scene.fog.density,
    sun: sunLight.color.clone(), sunInt: sunLight.intensity,
    amb: ambLight.color.clone(), ambInt: ambLight.intensity,
    hemiSky: hemiLight.color.clone(), hemiInt: hemiLight.intensity,
    top, horizon: new THREE.Color(S.sky).offsetHSL(0, 0.06, 0.10),
    cloud: cm ? cm.color.clone() : null, cloudOp: cm ? cm.opacity : 0.8,
    particles: S.particles || null, name: S.name
  };
  addSkyBodies();
  ensureHeadlight();
  DN.hour = startHour();
  weatherReset();
  applyDayNight();
}

// Stars + moon live on the sky dome (rebuilt per world). Deterministic xorshift placement.
function addSkyBodies() {
  if (!skyDome) return;
  let seed = 0x5bd1e995 >>> 0;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const N = Settings.quality === 'low' ? 220 : 520, R = 600, pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const a = rnd() * Math.PI * 2, y = 0.08 + rnd() * 0.92, r = Math.sqrt(1 - y * y);
    pos[i * 3] = Math.cos(a) * r * R; pos[i * 3 + 1] = y * R; pos[i * 3 + 2] = Math.sin(a) * r * R;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  DN.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false,
    transparent: true, opacity: 0, depthWrite: false, fog: false }));
  DN.stars.frustumCulled = false; skyDome.add(DN.stars);
  DN.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeDotTexture(), color: 0xeef2ff,
    transparent: true, opacity: 0, depthWrite: false, fog: false }));
  DN.moon.scale.setScalar(26); skyDome.add(DN.moon);
}
function ensureHeadlight() {
  if (DN.headlight) return;
  // Created once at boot (before first render) so adding it never forces a shader recompile.
  const L = new THREE.SpotLight(0xfff1d0, 0, 75, 0.48, 0.55, 1.4);
  L.castShadow = false; scene.add(L); scene.add(L.target);
  DN.headlight = L;
}

// hour → sun elevation + blend factors (pure; also used by the harness)
function skyFactors(hour, out) {
  const a = ((hour - 6) / 12) * Math.PI;           // 0 at sunrise, π at sunset
  const elev = Math.sin(a);
  const o = out || {};
  o.a = a; o.elev = elev;
  o.day = smooth01(-0.10, 0.22, elev);
  o.dusk = elev > -0.3 ? Math.exp(-(elev / 0.2) * (elev / 0.2)) : 0;
  o.night = 1 - o.day;
  o.glow = smooth01(0.35, 0.85, o.night);
  return o;
}

function updateDayNight(dt) {
  if (!DN.base) return;
  if (State.mode === 'live') DN.hour = liveHour(Date.now());
  else if (dayCycles() && Settings.timeOfDay === 'auto') DN.hour = (DN.hour + dt * 24 / DAY_SECONDS) % 24;
  weatherTick(dt);
  updateHeadlight();
  DN.applyT -= dt;
  if (DN.applyT > 0) return;
  DN.applyT = 0.2;
  applyDayNight();
  DN.tagT -= 0.2;
  if (DN.tagT <= 0) { DN.tagT = 1; updateSceneTag(); }
}

function applyDayNight() {
  const B = DN.base; if (!B) return;
  const f = skyFactors(DN.hour, DN.f), W = WX.cur;
  applySunDir(f);
  applyLights(f, W);
  // fog + background: day → dusk orange → night navy, greyed by cloud cover
  const fog = _dc[0].copy(B.fog).lerp(_dc[1].setHex(0x9aa3ad), W.cloud * 0.3)
    .lerp(_dc[1].setHex(DUSK.fog), f.dusk * 0.5).lerp(_dc[1].setHex(NIGHT.fog), f.night * 0.92);
  scene.fog.color.copy(fog);
  scene.fog.density = B.fogDensity * W.fogMul;
  if (scene.background && scene.background.copy) scene.background.copy(fog);
  const top = _dc[2].copy(B.top).lerp(_dc[1].setHex(0x8e98a4), W.cloud * 0.4)
    .lerp(_dc[1].setHex(DUSK.top), f.dusk * 0.4).lerp(_dc[1].setHex(NIGHT.top), f.night);
  const hor = _dc[3].copy(B.horizon).lerp(_dc[1].setHex(0xb4bcc6), W.cloud * 0.35)
    .lerp(_dc[1].setHex(DUSK.horizon), f.dusk * 0.7).lerp(_dc[1].setHex(NIGHT.horizon), f.night);
  paintSky(top, hor, fog);
  applySkyBodies(f, W);
  for (const n of NIGHT_MATS) n.mat.emissiveIntensity = n.max * f.glow;
}

function applySunDir(f) {
  // sun arcs east → west; below the horizon the shadow light becomes a high, cool moon
  if (f.elev > -0.06) SUN_DIR.set(-Math.cos(f.a) * 0.75, Math.max(0.1, f.elev), 0.45).normalize();
  else SUN_DIR.set(Math.cos(f.a) * 0.5, Math.max(0.45, -f.elev), 0.4).normalize();
}
function applyLights(f, W) {
  const B = DN.base, sunUp = f.elev > -0.06;
  sunLight.color.copy(B.sun).lerp(_dc[4].setHex(DUSK.sun), f.dusk * 0.75);
  if (!sunUp) sunLight.color.setHex(NIGHT.moon);
  sunLight.intensity = sunUp ? B.sunInt * f.day * (1 - 0.5 * W.cloud) + 0.05 : 0.24 * f.night * (1 - 0.6 * W.cloud);
  ambLight.color.copy(B.amb).lerp(_dc[4].setHex(NIGHT.amb), f.night);
  ambLight.intensity = B.ambInt * (0.42 + 0.58 * f.day) * (1 + 0.25 * W.cloud);
  hemiLight.color.copy(B.hemiSky).lerp(_dc[4].setHex(NIGHT.hemi), f.night);
  hemiLight.intensity = B.hemiInt * (0.4 + 0.6 * f.day);
}

// Same gradient formula as buildSky, re-painted in place (551 verts, ~5 Hz).
function paintSky(top, horizon, haze) {
  if (!skyDome) return;
  const geo = skyDome.geometry, pos = geo.attributes.position, col = geo.attributes.color;
  if (!col || !col.array) return;
  const R = 640, c = _dc[4], arr = col.array;
  for (let i = 0; i < pos.count; i++) {
    const h = Math.max(0, pos.getY(i)) / R;
    if (h < 0.06) c.copy(haze).lerp(horizon, h / 0.06);
    else c.copy(horizon).lerp(top, Math.pow((h - 0.06) / 0.94, 0.55));
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  col.needsUpdate = true;
}

function applySkyBodies(f, W) {
  const R = 640 * 0.9, clear = 1 - W.cloud;
  const sx = -Math.cos(f.a) * 0.75, sy = f.elev, sz = 0.45, sl = Math.hypot(sx, sy, sz) || 1;
  const sun = skyDome && skyDome.userData.sun;
  if (sun) sun.forEach((sp, i) => {
    sp.position.set(sx / sl * R, sy / sl * R, sz / sl * R);
    sp.visible = f.elev > -0.1;
    sp.material.color.copy(DN.base.sun).lerp(_dc[4].setHex(DUSK.sun), f.dusk);
    sp.material.opacity = (i === 0 ? 0.22 : 0.9) * (0.35 + 0.65 * clear);
    sp.scale.setScalar((i === 0 ? 85 : 34) * (1 + 0.45 * f.dusk));
  });
  if (DN.moon) {
    DN.moon.position.set(-sx / sl * R, Math.max(0.25, -sy / sl) * R, -sz / sl * R);
    DN.moon.material.opacity = 0.95 * f.night * (0.3 + 0.7 * clear);
  }
  if (DN.stars) DN.stars.material.opacity = 0.9 * smooth01(0.5, 0.95, f.night) * clear;
  const cm = cloudGroup && cloudGroup.userData.mat;
  if (cm && DN.base.cloud) {
    cm.color.copy(DN.base.cloud).lerp(_dc[4].setHex(0x9aa1aa), W.cloud * 0.5)
      .lerp(_dc[4].setHex(DUSK.cloud), f.dusk * 0.55).lerp(_dc[4].setHex(NIGHT.cloud), f.night * 0.9);
    cm.opacity = Math.min(0.97, DN.base.cloudOp + W.cloud * 0.2);
  }
}

// Headlight follows the vehicle, aimed down the road ahead; only lit after dusk.
function updateHeadlight() {
  const L = DN.headlight; if (!L || !vehicleGroup) return;
  const v = vehicleGroup.position, hx = Math.sin(State.heading), hz = Math.cos(State.heading);
  L.position.set(v.x + hx * 1.8, v.y + 1.3, v.z + hz * 1.8);
  L.target.position.set(v.x + hx * 24, v.y - 0.5, v.z + hz * 24);
  L.intensity = 2.8 * DN.f.glow;
}

function fmtHour(h) {
  const hh = Math.floor(h) % 24, mm = Math.floor((h % 1) * 60);
  return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
}
function updateSceneTag() {
  const el = document.getElementById('scene-name'); if (!el || !DN.base) return;
  const parts = [currentRegionLabel() || DN.base.name];
  if (weatherVaries()) parts.push(WX.label);
  if (dayCycles() || State.mode === 'live' || Settings.timeOfDay !== 'auto') parts.push(fmtHour(DN.hour));
  const txt = parts.join(' · ');
  if (el.textContent !== txt) el.textContent = txt;
}
