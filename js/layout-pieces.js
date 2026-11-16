// ---------------------------------------------------------------------------
// Regional set-piece meshes (pooled by layout.js). Same toon/flat language as the rest of
// the scenery: chunky primitives via the shared sGeo/sMat caches, no Math.random (variety
// comes from deterministic per-spawn restyling). userData:
//   facing: 'road' (default) | 'angled' (billboards) | 'free' (random yaw)
//   sink: metres pushed into the ground (hides seams on slopes)
//   colliders: [[localX, localZ, radius], …] soft push-out circles
// ---------------------------------------------------------------------------
const HOUSE_WALLS = [0xe9dcc4, 0xc9d6e2, 0xf0d2b0, 0xd9e4cf, 0xe6c7c0, 0xf2ead8, 0xb9c9d6];
const HOUSE_ROOFS = [0x8a4a3a, 0x5a5f6a, 0x7a5a3c, 0x3f5a6e, 0x9a5b3c];
let _houseTex = null;

function buildPiece(kind, S) {
  switch (kind) {
    case 'house': return makeHouse();
    case 'lamp': return makeLampPair();
    case 'billboard': return makeBillboard();
    case 'barn': return makeBarn();
    case 'turbine': return makeTurbine();
    case 'grove': return makeGrove(S);
    case 'mountain': return makeMountain(S);
    case 'lakeset': return makeLakeSet(S);
    case 'cropfield': return makeCropField(S);
    default: return makeCampsite();
  }
}
const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(sGeo('BoxGeometry', w, h, d), mat); m.position.set(x || 0, y || 0, z || 0); return m; };

// Shared house wall texture: white wall + window grid, plus a matching emissive mask.
function houseTextures() {
  if (_houseTex) return _houseTex;
  const mk = () => { const c = document.createElement('canvas'); c.width = 128; c.height = 64; return c; };
  const cv = mk(), mv = mk(), x = cv.getContext('2d'), m = mv.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 128, 64); m.fillStyle = '#000'; m.fillRect(0, 0, 128, 64);
  [[14, 18], [50, 18], [86, 18]].forEach(([wx, wy], i) => {
    x.fillStyle = '#3a4652'; x.fillRect(wx - 2, wy - 2, 28, 26);
    x.fillStyle = '#9fc0d4'; x.fillRect(wx, wy, 24, 22);
    if (i !== 1) { m.fillStyle = '#ffcf80'; m.fillRect(wx, wy, 24, 22); }   // two of three rooms lit at night
  });
  const t = new THREE.CanvasTexture(cv), mt = new THREE.CanvasTexture(mv);
  t.userData = { shared: true }; mt.userData = { shared: true };   // r128 textures have no userData by default
  _houseTex = { map: t, mask: mt };
  return _houseTex;
}

function makeHouse() {
  const g = new THREE.Group(), T = houseTextures();
  const wall = nightGlow(surf(0xffffff, { map: T.map }), T.mask, 0xffffff, 0.9);
  const body = new THREE.Mesh(sGeo('BoxGeometry', 7, 3.6, 5.5), wall); body.position.y = 1.8; body.castShadow = true; g.add(body);
  const roofMat = surf(HOUSE_ROOFS[0]);
  // gable roof: a 3-sided cylinder laid along Z (ridge runs away from the road), apex up, squashed
  const roof = new THREE.Mesh(sGeo('CylinderGeometry', 4.27, 4.27, 6, 3), roofMat);
  roof.rotation.x = -Math.PI / 2; roof.scale.set(1, 1, 0.5); roof.position.y = 4.67; roof.castShadow = true; g.add(roof);
  g.add(box(0.9, 1.9, 0.15, sMat(0x6b4a34), 1.6, 0.95, 2.8));        // door (faces the road)
  g.add(box(0.7, 1.6, 0.7, sMat(0x8a8f96), -2.2, 5.2, -0.6));         // chimney
  g.add(box(0.12, 0.8, 7.5, sMat(0xf2efe6), -4.2, 0.4, 0));            // picket fence (side)
  g.userData = { sink: 0.2, colliders: [[0, 0, 3.6]], wallMat: wall, roofMat };
  return g;
}

function makeLampPair() {
  const g = new THREE.Group(), hw = ROAD_WIDTH / 2 + 1.3;
  const pole = sMat(0x4a5058);
  const head = nightGlow(surf(0xfff3c8), null, 0xffe2a0, 1.6);
  [-1, 1].forEach(sd => {
    const p = new THREE.Mesh(sGeo('CylinderGeometry', 0.09, 0.13, 6, 6), pole); p.position.set(sd * hw, 3, 0); g.add(p);
    g.add(box(1.4, 0.12, 0.12, pole, sd * (hw - 0.65), 5.95, 0));
    const h = new THREE.Mesh(sGeo('BoxGeometry', 0.6, 0.22, 0.4), head); h.position.set(sd * (hw - 1.25), 5.8, 0); g.add(h);
  });
  g.userData = { colliders: [[-hw, 0, 0.35], [hw, 0, 0.35]] };
  return g;
}

function makeBarn() {
  const g = new THREE.Group();
  g.add(box(9, 5, 7, sMat(0xa8392f), 0, 2.5, 0));
  const roof = new THREE.Mesh(sGeo('CylinderGeometry', 5.43, 5.43, 7.4, 3), sMat(0x4a4440));
  roof.rotation.x = -Math.PI / 2; roof.scale.set(1, 1, 0.55); roof.position.y = 6.5; roof.castShadow = true; g.add(roof);
  g.add(box(3.2, 3.6, 0.2, sMat(0xeae6da), 0, 1.8, 3.55));             // white-trim doors
  g.add(box(0.25, 3.6, 0.25, sMat(0xeae6da), 0, 1.8, 3.65));
  const silo = new THREE.Mesh(sGeo('CylinderGeometry', 1.8, 1.8, 10, 12), sMat(0xc9ced3)); silo.position.set(6.6, 5, -1); silo.castShadow = true; g.add(silo);
  const dome = new THREE.Mesh(sGeo('SphereGeometry', 1.85, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), sMat(0x8a9097)); dome.position.set(6.6, 10, -1); g.add(dome);
  g.children[0].castShadow = true;
  g.userData = { sink: 0.3, colliders: [[0, 0, 5.2], [6.6, -1, 2.2]] };
  return g;
}

function makeTurbine() {
  const g = new THREE.Group(), white = sMat(0xf1f3f5);
  const tower = new THREE.Mesh(sGeo('CylinderGeometry', 0.35, 0.75, 28, 8), white); tower.position.y = 14; tower.castShadow = true; g.add(tower);
  g.add(box(1.2, 1.1, 2.6, white, 0, 28.3, 0));
  const rotor = new THREE.Group(); rotor.position.set(0, 28.3, 1.4);
  for (let b = 0; b < 3; b++) {
    const blade = box(0.7, 12, 0.18, white, 0, 6, 0);
    const arm = new THREE.Group(); arm.rotation.z = (b / 3) * Math.PI * 2; arm.add(blade); rotor.add(arm);
  }
  g.add(rotor);
  g.userData = { facing: 'free', colliders: [[0, 0, 1.0]], rotor };
  return g;
}

// A clump of trees in the season's style (built here without Math.random).
function makeGrove(S) {
  const g = new THREE.Group(), style = S.treeStyle;
  const spots = [[0, 0, 1.15], [3.4, 1.2, 0.9], [-2.8, 2.4, 1.0], [1.4, -3.2, 0.8], [-3.6, -2.1, 1.25], [4.6, -2.6, 0.75], [-0.6, 4.4, 0.95]];
  spots.forEach(([x, z, sc], i) => {
    const t = new THREE.Group(); t.position.set(x, 0, z); t.scale.setScalar(sc);
    if (style === 'cactus') {
      const m = sMat(treeTint(S.treeColor)); const c = new THREE.Mesh(sGeo('CylinderGeometry', 0.4, 0.5, 4, 7), m); c.position.y = 2; t.add(c);
    } else if (style === 'blossom' && i % 2) {
      t.add(box(0.4, 2.2, 0.4, sMat(0x9a7256), 0, 1.1, 0));
      const f = new THREE.Mesh(sGeo('SphereGeometry', 1.8, 8, 7), sMat(0xf2c2d6)); f.position.y = 3.2; t.add(f);
    } else {                                                            // pine
      t.add(box(0.4, 1.6, 0.4, sMat(0x6e5440), 0, 0.8, 0));
      const leaf = sMat(style === 'snowy' ? 0x5f7f78 : 0x3f6e4a);
      [0, 1, 2].forEach(k => { const c = new THREE.Mesh(sGeo('ConeGeometry', 2.1 - k * 0.5, 2.4, 7), leaf); c.position.y = 2.2 + k * 1.4; c.castShadow = k === 0; t.add(c); });
      if (style === 'snowy') { const cap = new THREE.Mesh(sGeo('ConeGeometry', 0.9, 0.9, 7), sMat(0xf4f8fc)); cap.position.y = 5.5; t.add(cap); }
    }
    g.add(t);
  });
  g.userData = { facing: 'free', sink: 0.1, colliders: [[0, 0, 1.0], [-3.6, -2.1, 1.0]] };
  return g;
}

// Distant peak (or a flat-topped mesa in the desert) — sells scale on the horizon.
function makeMountain(S) {
  const g = new THREE.Group(), desert = selectedSeason === 'desert';
  const rock = new THREE.Color(desert ? 0xc98b5e : 0x8b8f88).lerp(new THREE.Color(S.fog), 0.28).getHex();
  const geo = desert ? sGeo('CylinderGeometry', 0.72, 1, 1, 8) : sGeo('ConeGeometry', 1, 1, 7);
  const body = new THREE.Mesh(geo, sMat(rock)); body.position.y = 0.5; g.add(body);
  if (!desert) {
    const cap = new THREE.Mesh(sGeo('ConeGeometry', 0.36, 0.36, 7), sMat(selectedSeason === 'monsoon' ? 0x9fb39a : 0xf4f6f8));
    cap.position.y = 0.82; g.add(cap);
  }
  g.userData = { facing: 'free', sink: 4, scaleNode: g };
  return g;
}

function makeLakeSet(S) {
  const g = new THREE.Group(), frozen = selectedSeason === 'winter';
  const water = new THREE.Mesh(sGeo('CircleGeometry', 26, 28), sMat(frozen ? 0xcfe3ef : 0x5fa8d6, { transparent: true, opacity: 0.88 }));
  water.rotation.x = -Math.PI / 2; water.position.y = 0.08; g.add(water);
  const shore = new THREE.Mesh(sGeo('RingGeometry', 26, 29, 28), sMat(new THREE.Color(S.ground).offsetHSL(0, -0.1, 0.08).getHex()));
  shore.rotation.x = -Math.PI / 2; shore.position.y = 0.06; g.add(shore);
  const wood = sMat(0x8a6a48);
  g.add(box(2.2, 0.25, 12, wood, 0, 0.6, 17));                          // dock toward the road
  [12, 16, 20].forEach(z => [-1, 1].forEach(sd => g.add(box(0.25, 1.4, 0.25, wood, sd * 1, 0.2, z))));
  const boat = new THREE.Group(); boat.position.set(-8, 0.3, 4);
  boat.add(box(1.6, 0.6, 4, sMat(0xf2efe6), 0, 0.2, 0));
  boat.add(box(0.12, 5, 0.12, sMat(0x6b4a34), 0, 2.8, 0.3));
  const sail = new THREE.Mesh(sGeo('ConeGeometry', 1.4, 4.2, 3), sMat(0xe8534e)); sail.scale.z = 0.12; sail.position.set(0, 2.9, -0.4); boat.add(sail);
  if (!frozen) g.add(boat);
  g.userData = { sink: -0.05, boat: frozen ? null : boat };
  return g;
}

function makeCropField(S) {
  const g = new THREE.Group();
  const cols = [new THREE.Color(S.ground).offsetHSL(0.02, 0.1, -0.08).getHex(), 0xd9c172];
  for (let r = 0; r < 9; r++) {
    const row = box(34, 0.5, 1.6, sMat(cols[r % 2 ? 1 : 0]), 0, 0.25, (r - 4) * 2.4);
    g.add(row);
  }
  g.userData = { sink: 0.15, rowMat: g.children[0].material };
  return g;
}

function makeCampsite() {
  const g = new THREE.Group();
  const tent = new THREE.Mesh(sGeo('ConeGeometry', 1.9, 2.4, 4), sMat(0xe8a13a)); tent.position.set(0, 1.2, -1.5); tent.rotation.y = Math.PI / 4; g.add(tent);
  [0, 1, 2, 3].forEach(i => { const lg = box(1.0, 0.18, 0.18, sMat(0x6b4a34), 0, 0.1, 1.4); lg.rotation.y = i * 0.8; g.add(lg); });
  const fire = new THREE.Mesh(sGeo('ConeGeometry', 0.35, 0.9, 6), new THREE.MeshBasicMaterial({ color: 0xffa040 }));
  fire.position.set(0, 0.5, 1.4); g.add(fire);
  g.userData = { facing: 'free', colliders: [[0, -1.5, 1.6]], fire };
  return g;
}

// Billboard + welcome sign share a canvas-textured board on two legs.
function makeBoard(w, h, legH, glow) {
  const g = new THREE.Group(), canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = Math.round(512 * h / w);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = surf(0xffffff, { map: tex });
  if (glow) nightGlow(mat, tex, 0xffffff, glow);
  const legMat = sMat(0x5d6168);
  [-w * 0.32, w * 0.32].forEach(x => g.add(box(0.28, legH, 0.28, legMat, x, legH / 2, -0.1)));
  const board = new THREE.Mesh(sGeo('BoxGeometry', w, h, 0.25), mat); board.position.y = legH + h / 2; board.castShadow = true; g.add(board);
  g.add(box(w + 0.3, 0.18, 0.4, legMat, 0, legH + h + 0.09, 0));
  g.userData = { canvas, tex, colliders: [[-w * 0.32, 0, 0.5], [w * 0.32, 0, 0.5]] };
  return g;
}
function makeBillboard() { const g = makeBoard(8, 3.6, 3.4, 0.55); g.userData.facing = 'angled'; return g; }
function makeWelcomeSign() { return makeBoard(5.2, 1.9, 1.4, 0.35); }

function drawSignText(canvas, tex, lines, bg, fg) {
  const x = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  x.fillStyle = bg || '#2f6b4a'; x.fillRect(0, 0, W, H);
  x.strokeStyle = fg || '#f4f1e4'; x.lineWidth = 8; x.strokeRect(10, 10, W - 20, H - 20);
  x.fillStyle = fg || '#f4f1e4'; x.textAlign = 'center'; x.textBaseline = 'middle';
  const n = lines.length;
  lines.forEach((ln, i) => {
    const size = i === n - 1 && n > 1 ? H * 0.3 : H * (n > 1 ? 0.2 : 0.34);
    x.font = '700 ' + Math.round(size) + 'px -apple-system, "Segoe UI", Roboto, sans-serif';
    x.fillText(String(ln).slice(0, 28), W / 2, H * (n === 1 ? 0.5 : (i + 0.7) / (n + 0.4)), W - 40);
  });
  tex.needsUpdate = true;
}

// Per-spawn deterministic variety (colours, scale, billboard copy).
function restylePiece(it, c) {
  const ud = it.mesh.userData, h = (k) => lhash(c, k);
  if (it.kind === 'house') {
    ud.wallMat.color.setHex(HOUSE_WALLS[Math.floor(h(301) * HOUSE_WALLS.length) % HOUSE_WALLS.length]);
    ud.roofMat.color.setHex(HOUSE_ROOFS[Math.floor(h(302) * HOUSE_ROOFS.length) % HOUSE_ROOFS.length]);
  } else if (it.kind === 'mountain') {
    const r = 42 + h(303) * 30, ht = 55 + h(304) * 60;
    it.mesh.scale.set(r, selectedSeason === 'desert' ? ht * 0.45 : ht, r);
  } else if (it.kind === 'billboard') {
    drawBillboard(ud.canvas, ud.tex, c, it.s);
  } else if (it.kind === 'turbine') {
    it.mesh.scale.setScalar(0.85 + h(305) * 0.35);
  }
}

function animatePiece(it, dt) {
  const ud = it.mesh.userData;
  it.t += dt;
  if (ud.rotor) ud.rotor.rotation.z -= dt * 0.9;
  else if (ud.boat) { ud.boat.position.y = 0.3 + Math.sin(it.t * 1.3) * 0.08; ud.boat.rotation.z = Math.sin(it.t * 0.9) * 0.05; }
  else if (ud.fire) ud.fire.scale.set(1, 0.8 + 0.35 * Math.abs(Math.sin(it.t * 9) + Math.sin(it.t * 13.7) * 0.5), 1);
}
