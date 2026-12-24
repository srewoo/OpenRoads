// ---------------------------------------------------------------------------
// The stone cottage: assembled piece by piece (plinth, coursed walls, corner quoins, gable
// roof, chimney stack and pot, plank door, framed and shuttered windows, flower boxes, a
// woodpile) and welded into a handful of meshes with the builder in js/craft.js.
// Three variants cycle through the layout pool; colours are restyled per spawn.
//   userData.chimney   local [x, y, z] of the chimney top (smoke emitter, js/atmos.js)
//   userData.paneB     the upstairs panes: lit only when somebody is home
// ---------------------------------------------------------------------------
const COTTAGE_VARIANTS = [
  { W: 7.0, D: 5.5, roofH: 2.3, chim: -1, shutter: 0x4f6f5a },
  { W: 6.2, D: 5.0, roofH: 2.7, chim: 1,  shutter: 0x7a3b33 },
  { W: 8.0, D: 5.2, roofH: 2.0, chim: -1, shutter: 0x3f5a78 }
];
const COTTAGE_WALL_H = 3.0;
const WINDOW_GLOW = 0xffb45c;
const NIGHT_FADES = [];               // { mat, max }: additive light pools that fade in after dark
let _cottageN = 0;

function nightFade(mat, max) { mat.opacity = 0; NIGHT_FADES.push({ mat, max }); return mat; }
function resetNightFades() { NIGHT_FADES.length = 0; }
function applyNightFades(glow) { for (const n of NIGHT_FADES) n.mat.opacity = n.max * glow; }

// A window on a wall. axis 'z' = front/back wall (along X), 'x' = a gable-end wall (along Z).
function cottageWindow(K, axis, sign, a, y, w, h, shutterHex, panes) {
  const half = (axis === 'z' ? K.D : K.W) / 2;
  const put = (B, along, up, thick, da, dy, out, hex) => {
    if (axis === 'z') mbBox(B, along, up, thick, a + da, y + dy, sign * (half + out), hex);
    else mbBox(B, thick, up, along, sign * (half + out), y + dy, a + da, hex);
  };
  put(panes, w, h, 0.05, 0, 0, 0.02, 0xffffff);
  const f = 0.1, cream = 0xf0ece2;
  put(K.trim, w + f * 2, f, 0.12, 0, h / 2 + f / 2, 0.05, cream);            // frame: head, foot, jambs
  put(K.trim, w + f * 2, f, 0.12, 0, -h / 2 - f / 2, 0.05, cream);
  [-1, 1].forEach(sd => put(K.trim, f, h, 0.12, sd * (w / 2 + f / 2), 0, 0.05, cream));
  put(K.trim, 0.05, h, 0.09, 0, 0, 0.06, cream);                              // mullion + transom
  put(K.trim, w, 0.05, 0.09, 0, 0.08, 0.06, cream);
  put(K.walls, w + 0.5, 0.16, 0.3, 0, -h / 2 - f - 0.08, 0.1, 0xe9e4d8);     // stone sill
  put(K.walls, w + 0.6, 0.26, 0.14, 0, h / 2 + f + 0.13, 0.04, 0xcfc9bc);    // lintel
  if (shutterHex == null) return;
  [-1, 1].forEach(sd => put(K.trim, 0.42, h + f, 0.07, sd * (w / 2 + f + 0.24), 0, 0.05, shutterHex));
  put(K.trim, w + 0.1, 0.2, 0.26, 0, -h / 2 - f - 0.3, 0.18, 0x6b4a34);       // flower box + blooms
  [-0.32, 0, 0.32].forEach((dx, i) => put(K.trim, 0.2, 0.16, 0.2, dx * w, -h / 2 - f - 0.14, 0.2, [0xe0607a, 0xf2c14e, 0xf4f1ea][i]));
}

function makeCottage() {
  const V = COTTAGE_VARIANTS[_cottageN++ % COTTAGE_VARIANTS.length], W = V.W, D = V.D, H = COTTAGE_WALL_H;
  const g = new THREE.Group(), stone = stoneMaps();
  const K = { W, D, walls: meshBuilder(), trim: meshBuilder() };
  const gables = meshBuilder(), roof = meshBuilder(), paneA = meshBuilder(), paneB = meshBuilder();

  // plinth, walls, corner quoins
  mbBox(K.walls, W + 0.4, 0.6, D + 0.4, 0, 0.1, 0, 0xa8a399);
  mbBox(K.walls, W, H, D, 0, H / 2, 0, 0xffffff);
  [-1, 1].forEach(sx => [-1, 1].forEach(sz => {
    for (let q = 0; q < 6; q++) {
      const long = q % 2 === 0;
      mbBox(K.walls, long ? 0.62 : 0.42, 0.44, long ? 0.42 : 0.62, sx * (W / 2 - 0.16), 0.5 + q * 0.47, sz * (D / 2 - 0.16), long ? 0xe6e0d4 : 0xcbc5b8);
    }
  }));
  // chimney: a stack up the gable end, a capstone, a clay pot
  const cx = V.chim * (W / 2 + 0.12), cz = -D * 0.16, cTop = H + V.roofH + 0.75;
  mbBox(K.walls, 0.95, cTop, 0.95, cx, cTop / 2, cz, 0xd9d3c6);
  mbBox(K.walls, 1.2, 0.2, 1.2, cx, cTop + 0.1, cz, 0x9a958c);
  mbBox(K.trim, 0.38, 0.5, 0.38, cx, cTop + 0.45, cz, 0xb5653c);

  // door: stone step, plank door with ledges, timber lintel, brass knob
  const dx = W * 0.14, fz = D / 2;
  mbBox(K.walls, 1.6, 0.24, 0.7, dx, 0.12, fz + 0.3, 0xbdb8ad);
  mbBox(K.trim, 1.0, 2.05, 0.1, dx, 1.26, fz + 0.03, 0x5c4030);
  [-0.33, 0, 0.33].forEach(o => mbBox(K.trim, 0.03, 2.0, 0.03, dx + o, 1.26, fz + 0.09, 0x3f2b1f));
  [0.7, 1.9].forEach(yy => mbBox(K.trim, 0.96, 0.12, 0.04, dx, yy, fz + 0.1, 0x4a3424));
  mbBox(K.trim, 1.5, 0.24, 0.22, dx, 2.42, fz + 0.08, 0x4a3424);
  mbBox(K.trim, 0.08, 0.08, 0.08, dx + 0.36, 1.25, fz + 0.12, 0xd8b45a);
  // lantern by the door (glass in the lit-pane mesh)
  mbBox(K.trim, 0.06, 0.06, 0.3, dx - 0.85, 2.3, fz + 0.15, 0x2b2e33);
  mbBox(paneA, 0.2, 0.28, 0.2, dx - 0.85, 2.1, fz + 0.3, 0xffffff);

  // windows: front pair, one on each gable end, attic lights up in the gables
  cottageWindow(K, 'z', 1, -W * 0.27, 1.75, 1.15, 1.15, V.shutter, paneA);
  if (W >= 7) cottageWindow(K, 'z', 1, W * 0.335, 1.75, 0.62, 1.15, null, paneA);
  cottageWindow(K, 'x', -V.chim, 0, 1.75, 1.05, 1.1, V.shutter, paneA);
  cottageWindow(K, 'x', V.chim, D * 0.22, 1.75, 0.8, 1.0, null, paneB);
  cottageWindow(K, 'x', -V.chim, 0, H + V.roofH * 0.36, 0.6, 0.6, null, paneB);
  cottageWindow(K, 'z', -1, 0, 1.75, 1.0, 1.0, null, paneB);
  // eave boards + a woodpile against the back wall
  [-1, 1].forEach(sz => mbBox(K.trim, W + 0.7, 0.16, 0.1, 0, H + 0.02, sz * (D / 2 + 0.34), 0x4a3424));
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4 - r; c++) mbBox(K.trim, 0.3, 0.3, 0.9, -W * 0.3 + (c + r * 0.5) * 0.32, 0.15 + r * 0.3, -D / 2 - 0.5, r % 2 ? 0x8a6a48 : 0x74573f);

  // roof and gable walls are modelled with the ridge along local Z, then turned a quarter so
  // the ridge runs parallel to the road and the eaves face it
  mbGable(gables, D, V.roofH, W, 0, H, 0, 0xffffff, false, true);
  mbGable(roof, D + 0.9, V.roofH + 0.36, W + 0.7, 0, H - 0.14, 0, 0xffffff, true, false);
  mbBox(roof, 0.3, 0.14, W + 0.8, 0, H + V.roofH + 0.24, 0, 0xd8d8d8);     // ridge tiles

  const wallMat = surf(0xffffff, { map: stone.map, vertexColors: true, stone: true, rough: 0.92 });
  const roofMat = surf(HOUSE_ROOFS[0], { vertexColors: true, rough: 0.78 });
  const trimMat = surf(0xffffff, { vertexColors: true, rough: 0.7 });
  const glass = () => nightGlow(surf(0x33414d, { rough: 0.15, metal: 0.1 }), null, WINDOW_GLOW, 1.5);
  const add = (B, mat, turn, cast) => {
    const m = mbMesh(B, mat); if (turn) m.rotation.y = Math.PI / 2;
    m.castShadow = cast; m.receiveShadow = true; g.add(m); return m;
  };
  add(K.walls, wallMat, false, true); add(gables, wallMat, true, true);
  add(roof, roofMat, true, true); add(K.trim, trimMat, false, false);
  add(paneA, glass(), false, false);
  const pb = add(paneB, glass(), false, false);

  // warm light spilling onto the ground from the front windows after dark
  const pool = new THREE.Mesh(sGeo('PlaneGeometry', 5.2, 3.6), nightFade(new THREE.MeshBasicMaterial({
    map: makeDotTexture(), color: WINDOW_GLOW, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }), 0.34));
  pool.rotation.x = -Math.PI / 2; pool.position.set(-W * 0.1, 0.3, fz + 1.9); g.add(pool);

  g.userData = { sink: 0.2, colliders: [[0, 0, Math.max(3.6, W / 2 + 0.2)]], wallMat, roofMat, paneB: pb, chimney: [cx, cTop + 0.75, cz] };
  return g;
}
// Somebody is home in most cottages: the rest keep their upstairs dark.
function cottageHome(mesh, h) { const p = mesh.userData.paneB; if (p && p.material.emissive) p.material.emissive.setHex(h < 0.7 ? WINDOW_GLOW : 0x000000); }
