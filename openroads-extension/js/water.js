// ---------------------------------------------------------------------------
// Water. One lit material (whatever the art style uses) with its shader patched so the
// surface moves: two drifting ripple layers, sun glints, a brighter sky sheen at grazing
// angles, foam along banks and shores, and a streaked variant for falling water. Because
// it stays a lit material it still takes fog, shadows and the day/night lighting.
//
//   mode 'world'  ripples in world space (the sea follows the car, the pattern must not)
//   mode 'uv'     ripples in the mesh's own UVs scaled to metres (rivers flow along +U)
//   edge 'band'   foam along both long edges (river banks);  'rim' foam round a disc
//   fall          vertical streaks racing downward (waterfall sheet)
// ---------------------------------------------------------------------------
const WATER = { time: { value: 0 }, sky: { value: new THREE.Color(0xbfd8ea) }, falls: [] };

const WATER_VERT_PARS = 'varying vec3 vWp; varying vec2 vWuv; varying vec3 vWn; varying vec3 vWv;\n';
const WATER_VERT = `#include <project_vertex>
  vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vWuv = uv;
  vWn = normalize(normalMatrix * normal);
  vWv = -mvPosition.xyz;`;
const WATER_FRAG_PARS = `uniform float uTime; uniform vec3 uSky; uniform vec2 uSize; uniform vec2 uFlow;
uniform vec4 uOpt;   // x: 1 = uv space, y: edge (0 none, 1 band, 2 rim), z: fall, w: glint
varying vec3 vWp; varying vec2 vWuv; varying vec3 vWn; varying vec3 vWv;
float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;
const WATER_FRAG = `#include <color_fragment>
  {
    vec2 wp = uOpt.x > 0.5 ? vWuv * uSize : vWp.xz;
    vec2 fl = uFlow * uTime;
    float n1 = wNoise(wp * 0.33 - fl);
    float n2 = wNoise(wp * 0.95 + vec2(3.1, 1.7) - fl * 1.6 + n1);
    float rip = n1 * 0.6 + n2 * 0.4;
    diffuseColor.rgb *= 0.72 + 0.5 * rip;
    float glint = smoothstep(0.86, 0.98, wNoise(wp * 3.4 - fl * 2.6 + rip * 2.0));
    diffuseColor.rgb += glint * uOpt.w;
    float fres = pow(1.0 - abs(dot(normalize(vWv), normalize(vWn))), 4.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, uSky, fres * 0.42);
    diffuseColor.a = mix(diffuseColor.a, 1.0, 0.25 + fres * 0.75);
    if (uOpt.y > 0.5) {
      float e = uOpt.y < 1.5 ? min(vWuv.y, 1.0 - vWuv.y) * uSize.y : (1.0 - length(vWuv - 0.5) * 2.0) * uSize.x * 0.5;
      float foam = smoothstep(uOpt.y < 1.5 ? 3.2 + rip * 1.6 : 1.3 + rip * 1.6, uOpt.y < 1.5 ? 1.6 : 0.15, e) * (0.45 + 0.55 * wNoise(wp * 1.9 - fl * 1.3));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), foam * 0.85);
      diffuseColor.a = mix(diffuseColor.a, 1.0, foam);
    }
    if (uOpt.z > 0.5) {
      float st = wNoise(vec2(wp.x * 1.7, wp.y * 0.16 + uTime * 2.6)) * 0.65 + wNoise(vec2(wp.x * 4.5, wp.y * 0.3 + uTime * 3.7)) * 0.35;
      diffuseColor.rgb = mix(diffuseColor.rgb * 1.25, vec3(1.0), smoothstep(0.25, 0.75, st) * 0.85);
      diffuseColor.a = 0.86 + 0.14 * st;
    }
  }`;

// o: { opacity, mode, size:[u metres, v metres], flow:[x, y] m/s, edge, fall, glint }
function waterMat(hex, o) {
  o = o || {};
  const m = surf(hex, { transparent: true, opacity: o.opacity == null ? 0.86 : o.opacity, rough: 0.12, metal: 0.05 });
  const size = o.size || [1, 1], flow = o.flow || [0.35, 0.2];
  const opt = new THREE.Vector4(o.mode === 'uv' ? 1 : 0, o.edge === 'band' ? 1 : (o.edge === 'rim' ? 2 : 0), o.fall ? 1 : 0, o.glint == null ? 0.3 : o.glint);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = WATER.time; sh.uniforms.uSky = WATER.sky;
    sh.uniforms.uSize = { value: new THREE.Vector2(size[0], size[1]) };
    sh.uniforms.uFlow = { value: new THREE.Vector2(flow[0], flow[1]) };
    sh.uniforms.uOpt = { value: opt };
    sh.vertexShader = WATER_VERT_PARS + sh.vertexShader.replace('#include <project_vertex>', WATER_VERT);
    sh.fragmentShader = WATER_FRAG_PARS + sh.fragmentShader.replace('#include <color_fragment>', WATER_FRAG);
  };
  if (o.fall) m.side = THREE.DoubleSide;
  return m;
}
function waterOn() { return Settings.quality !== 'low'; }      // Low keeps the plain flat surface
function waterSurface(hex, o) { return waterOn() ? waterMat(hex, o) : surf(hex, { transparent: true, opacity: o.opacity == null ? 0.86 : o.opacity }); }

// Clock + sky sheen colour (called every frame; the sheen follows the day/night sky).
function updateWater(dt) {
  WATER.time.value = (WATER.time.value + dt) % 3600;
  if (scene && scene.fog) WATER.sky.value.copy(scene.fog.color).lerp(_dc[4].setHex(0x9fd0f0), 0.35);
}

// ----- waterfall -------------------------------------------------------------------
// Built into each river crossing, upstream of the bridge: a horseshoe of mossy boulders, an
// upper pool, the falling sheet and the plunge. Local frame = the bridge group's (X runs
// along the river). Returns the local position of the plunge for spray (js/atmos.js).
const FALL_X = -34, FALL_H = 7.2, FALL_W = 10;
function buildWaterfall(g, riverHex) {
  const rockHex = rockHexFor(), moss = mossHexFor(), mat = rockMaterial(), detail = Settings.quality === 'high' ? 6 : 3;
  const boulder = (seed, x, y, z, sx, sy, sz, ry, flatTop) => {
    const m = new THREE.Mesh(rockGeometry(seed, detail, rockHex, moss, flatTop), mat);
    m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.y = ry;
    m.castShadow = true; g.add(m);                 // no self-shadowing: big flat facets stripe badly
  };
  // the ledge the water runs off (planed flat just under the upper pool), buttresses either
  // side of the chute, a wall behind, rubble in the plunge pool
  boulder(9, FALL_X - 5.2, -0.6, 0, 4.9, (FALL_H + 0.45) / 0.8, 8.5, 0, 0.8);
  boulder(1, FALL_X - 2.5, 0.6, -10.5, 7, 9.5, 6.5, 0.4);
  boulder(2, FALL_X - 2.5, 0.6, 10.5, 7.5, 10, 6, 2.1);
  boulder(3, FALL_X - 12, 1.0, 0, 8, 9.4, 13, 1.2);
  boulder(4, FALL_X - 8, 1.5, -17, 6.5, 6.5, 6.5, 3.3);
  boulder(5, FALL_X - 8, 1.5, 17, 6.5, 7, 6.5, 0.9);
  boulder(6, FALL_X + 3.4, -0.9, -6.8, 2.2, 1.6, 2.4, 0.3);
  boulder(7, FALL_X + 4.2, -0.9, 6.4, 2.6, 1.8, 2.2, 1.7);
  boulder(8, FALL_X + 6.5, -1.0, 1.5, 1.3, 1.1, 1.5, 2.6);
  if (!waterOn()) return null;
  const deep = new THREE.Color(riverHex).multiplyScalar(0.8).getHex();
  const top = new THREE.Mesh(new THREE.PlaneGeometry(10, FALL_W),
    waterMat(deep, { mode: 'uv', size: [10, FALL_W], flow: [1.6, 0], opacity: 0.92, glint: 0.2 }));
  top.rotation.x = -Math.PI / 2; top.position.set(FALL_X - 4.6, FALL_H, 0); g.add(top);
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(FALL_W, FALL_H + 0.9),
    waterMat(riverHex, { mode: 'uv', size: [FALL_W, FALL_H + 0.9], flow: [0, -3.2], fall: true, opacity: 0.9, glint: 0.1 }));
  sheet.rotation.y = Math.PI / 2; sheet.position.set(FALL_X + 0.4, (FALL_H - 0.9) / 2 + 0.02, 0); g.add(sheet);
  return [FALL_X + 1.6, 0.5, 0];
}

// Coast: the river cannot reach the sea at its own level (the beach falls away below it), so
// it ends at a stone weir across the mouth and spills down the seaward face.
function buildWeir(g, riverHex, wide, stone) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1.4, 9, wide - 1), stone);
  wall.position.set(RIVER_MOUTH + 0.6, 0.3 + 0.25 - 4.5, 0); wall.castShadow = true; g.add(wall);
  if (!waterOn()) return;
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(9, 6),
    waterMat(riverHex, { mode: 'uv', size: [9, 6], flow: [0, -3.2], fall: true, opacity: 0.9, glint: 0.1 }));
  sheet.rotation.y = Math.PI / 2; sheet.position.set(RIVER_MOUTH + 1.36, 0.3 + 0.3 - 3, 0); g.add(sheet);
}

// Called from update() with the ground height under the car: below the river surface the
// water drags the car and throws spray (same feel as wading into the sea).
function riverDrive(groundY, dt) {
  if (!riverCut(State.s, 0, true) || groundY > _riverBed + RIVER_BED + 0.05) return;
  State.speed *= 1 - Math.min(0.9, 1.3 * dt);
  WATER.splashT = (WATER.splashT || 0) - dt;
  if (WATER.splashT <= 0 && Math.abs(State.speed) > 3) {
    WATER.splashT = 0.4;
    spawnBlood(State.carX, _riverBed + RIVER_BED + 0.6, State.carZ, 14, 'poof'); playSplash();
  }
}
