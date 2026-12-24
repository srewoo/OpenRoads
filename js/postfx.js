// ---------------------------------------------------------------------------
// Screen-space finishing passes, appended to the composer by setupPost():
//   light shafts (High)   the scene is drawn once more, small and all black, in front of a
//                         glowing sun disc; that mask is smeared outward from the sun's
//                         screen position, so trees and hills in front of it cut beams
//   colour grade (Med+)   split-tone (cool shadows, warm highlights), a contrast curve,
//                         saturation and a vignette; the look follows the time of day
// Both are plain ShaderPasses over the rendered frame; Low quality has no composer.
// ---------------------------------------------------------------------------
const SHAFT_SHADER = {
  uniforms: { tDiffuse: { value: null }, tMask: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) },
              uStrength: { value: 0 }, uTint: { value: new THREE.Color(0xfff0d0) } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform sampler2D tMask; uniform vec2 uSun; uniform float uStrength; uniform vec3 uTint;
varying vec2 vUv;
void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  if (uStrength < 0.004) { gl_FragColor = base; return; }
  vec2 stepv = (vUv - uSun) / 30.0 * 0.96, uv = vUv;
  float acc = 0.0, w = 1.0;
  for (int i = 0; i < 30; i++) {
    uv -= stepv;
    acc += texture2D(tMask, uv).r * w;
    w *= 0.955;
  }
  gl_FragColor = vec4(base.rgb + uTint * (acc / 30.0) * uStrength, base.a);
}`
};
const GRADE_SHADER = {
  uniforms: { tDiffuse: { value: null }, uShadow: { value: new THREE.Vector3(1, 1, 1) }, uHigh: { value: new THREE.Vector3(1, 1, 1) },
              uLook: { value: new THREE.Vector3(0.2, 1.05, 0.25) } },   // contrast, saturation, vignette
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 uShadow; uniform vec3 uHigh; uniform vec3 uLook;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(tDiffuse, vUv);
  vec3 c = clamp(t.rgb, 0.0, 1.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= mix(vec3(1.0), uShadow, 1.0 - smoothstep(0.0, 0.5, l));
  c *= mix(vec3(1.0), uHigh, smoothstep(0.5, 1.0, l));
  c = mix(c, c * c * (3.0 - 2.0 * c), uLook.x);
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uLook.y);
  vec2 q = (vUv - 0.5) * vec2(1.15, 1.0);
  c *= 1.0 - uLook.z * smoothstep(0.38, 0.95, length(q) * 1.35);
  gl_FragColor = vec4(c, t.a);
}`
};
const POSTFX = { shafts: null, grade: null, v: null, mask: null, sunScene: null, sun: null, black: null, clear: null };
const SHAFT_MASK_SCALE = 0.25;      // the occlusion mask is rendered at a quarter of the frame

// Called by setupPost() after bloom and before FXAA.
function addFinishingPasses(comp, quality) {
  POSTFX.shafts = POSTFX.grade = null;
  perfReset();
  if (POSTFX.mask) { POSTFX.mask.dispose(); POSTFX.mask = null; }
  if (quality === 'high') {
    POSTFX.mask = new THREE.WebGLRenderTarget(4, 4);          // sized by resizePostFx
    POSTFX.shafts = new THREE.ShaderPass(SHAFT_SHADER); POSTFX.shafts.uniforms.tMask.value = POSTFX.mask.texture;
    comp.addPass(POSTFX.shafts);
    if (!POSTFX.sunScene) {
      POSTFX.sunScene = new THREE.Scene();
      POSTFX.sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeDotTexture(), color: 0xffffff, depthWrite: false, fog: false }));
      POSTFX.sunScene.add(POSTFX.sun);
      POSTFX.black = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
      POSTFX.clear = new THREE.Color();
    }
  }
  POSTFX.grade = new THREE.ShaderPass(GRADE_SHADER); comp.addPass(POSTFX.grade);
}

// ----- pure look maths (harness-tested) -----------------------------------------------
// f = day/night factors (DN.f). Returns multipliers for shadows/highlights plus contrast,
// saturation and vignette. Day is a gentle teal-and-amber, dusk goes amber, night blue.
function gradeLook(f, flat, out) {
  const o = out || {}, d = f.dusk, n = f.night, k = flat ? 0.4 : 1;   // the flat style wants its literal colours
  o.shadow = [1 - (0.05 + 0.02 * d - 0.07 * n) * k, 1 + (0.0 - 0.02 * d) * k, 1 + (0.06 - 0.04 * d + 0.1 * n) * k];
  o.high = [1 + (0.04 + 0.07 * d - 0.04 * n) * k, 1 + (0.01 + 0.01 * d) * k, 1 - (0.05 + 0.08 * d - 0.07 * n) * k];
  o.contrast = (0.22 + 0.1 * d) * k;
  o.sat = 1 + (0.08 + 0.1 * d - 0.14 * n) * k;
  o.vignette = 0.2 + 0.08 * d + 0.1 * n;
  return o;
}
// How strong the shafts are: sx, sy = sun position in screen UV (0..1), facing = the sun is
// in front of the camera. Fades as the sun leaves the frame, under cloud and after dark;
// strongest when the sun is low.
function shaftStrength(sx, sy, facing, f, cloud) {
  if (!facing || f.elev < -0.05) return 0;
  const off = Math.max(Math.abs(sx - 0.5), Math.abs(sy - 0.5)) - 0.5;      // > 0 once off screen
  const inFrame = Math.max(0, Math.min(1, 1 - off / 0.35));
  return inFrame * (0.5 + 0.7 * f.dusk) * Math.max(f.day, f.dusk) * (1 - 0.8 * cloud);
}

function updatePostFx() {
  if (!POSTFX.grade) return;
  const f = DN.f, L = gradeLook(f, isFlat(), POSTFX.look || (POSTFX.look = {})), u = POSTFX.grade.uniforms;
  u.uShadow.value.set(L.shadow[0], L.shadow[1], L.shadow[2]);
  u.uHigh.value.set(L.high[0], L.high[1], L.high[2]);
  u.uLook.value.set(L.contrast, L.sat, L.vignette);
  const S = POSTFX.shafts; if (!S) return;
  const sun = skyDome && skyDome.userData.sun && skyDome.userData.sun[1];
  if (!sun || !sun.visible) { S.uniforms.uStrength.value = 0; S.enabled = false; return; }
  const v = POSTFX.v || (POSTFX.v = new THREE.Vector3());
  sun.getWorldPosition(v); v.project(camera);
  const sx = v.x * 0.5 + 0.5, sy = v.y * 0.5 + 0.5;
  S.uniforms.uSun.value.set(sx, sy);
  S.uniforms.uStrength.value = shaftStrength(sx, sy, v.z < 1, f, WX.cur.cloud) * 1.1;
  S.uniforms.uTint.value.copy(sunLight.color);
  if (PERF.level >= 1) S.uniforms.uStrength.value = 0;     // eased off by the frame-rate guard
  S.enabled = S.uniforms.uStrength.value >= 0.004;      // sun out of view: skip the full-screen pass entirely
}
// ----- frame-rate guard (High quality only) ------------------------------------------------
// High adds two costly extras: the sun shafts (a second, small scene render plus a full-screen
// pass) and bloom. If the frame rate stays under PERF_FLOOR for PERF_HOLD seconds they are
// switched off one at a time for the rest of the session; the saved quality setting is not
// touched, and changing quality in the menu re-arms the guard.
const PERF_FLOOR = 42, PERF_HOLD = 4;
const PERF = { avg: 1 / 60, slow: 0, level: 0 };
function perfReset() { PERF.avg = 1 / 60; PERF.slow = 0; PERF.level = 0; }
// Pure: feed one real frame time (s); returns true when the level has just stepped up.
function perfStep(P, dt) {
  if (P.level >= 2 || dt <= 0 || dt > 0.25) return false;        // 0.25 s+ is a hitch or a tab switch, not a frame rate
  P.avg += (dt - P.avg) * 0.05;
  if (P.avg > 1 / PERF_FLOOR) P.slow += dt; else P.slow = Math.max(0, P.slow - dt * 2);
  if (P.slow < PERF_HOLD) return false;
  P.level++; P.slow = 0; P.avg = 1 / 60;
  return true;
}
function perfGuard(dt) {
  if (Settings.quality !== 'high' || !postReady || !State.running || State.paused) return;
  if (!perfStep(PERF, dt)) return;
  if (PERF.level >= 2 && bloomPass) bloomPass.enabled = false;
  showToast('Graphics eased', PERF.level === 1 ? 'Sun shafts off to keep the drive smooth' : 'Glow off to keep the drive smooth');
}
function resizePostFx(w, h) { if (POSTFX.mask) POSTFX.mask.setSize(Math.max(2, Math.round(w * SHAFT_MASK_SCALE)), Math.max(2, Math.round(h * SHAFT_MASK_SCALE))); }

// Draw the occlusion mask for this frame: the sun disc, then every object in flat black over
// it. Called just before the composer renders; skipped while the shafts are switched off.
function renderShaftMask() {
  const S = POSTFX.shafts, sun = skyDome && skyDome.userData.sun && skyDome.userData.sun[1];
  if (!S || !sun || S.uniforms.uStrength.value < 0.004) return;
  sun.getWorldPosition(POSTFX.sun.position); POSTFX.sun.scale.setScalar(120);
  const bg = scene.background, auto = renderer.autoClear, shadows = renderer.shadowMap.autoUpdate, alpha = renderer.getClearAlpha();
  renderer.getClearColor(POSTFX.clear);
  scene.background = null; skyDome.visible = false;          // the sky must not cover the sun disc
  renderer.shadowMap.autoUpdate = false;                      // no second shadow pass
  renderer.setRenderTarget(POSTFX.mask); renderer.setClearColor(0x000000, 1); renderer.clear();
  renderer.autoClear = false;
  renderer.render(POSTFX.sunScene, camera);
  scene.overrideMaterial = POSTFX.black;
  renderer.render(scene, camera);
  scene.overrideMaterial = null; scene.background = bg; skyDome.visible = true;
  renderer.autoClear = auto; renderer.shadowMap.autoUpdate = shadows;
  renderer.setClearColor(POSTFX.clear, alpha); renderer.setRenderTarget(null);
}
