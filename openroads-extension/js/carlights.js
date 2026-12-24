// ---------------------------------------------------------------------------
// Vehicle lights: tail lights that brighten under braking, and headlight lenses that light up
// after dusk (the SpotLight that actually illuminates the road lives in js/daynight.js).
//
// A loaded GLTF model usually has its own lamp surfaces (a red patch at the tail, a pale one at
// the nose): those are found by place + colour and switched to the unlit lamp materials. A body
// without them (the procedural vehicles) gets small lens boxes on its front and rear faces,
// sized from its bounding box.
// buildCarLights() runs after the procedural build and again, with the model, when a GLTF
// finishes loading (the loader empties vehicleGroup). Materials belong to vehicleGroup: disposeTree frees them.
// Not thread-safe (main thread only).
// ---------------------------------------------------------------------------
const CARLIGHT_FIT = {            // tailY/headY: lens height as a fraction of body height
  car:   { tailY: 0.5,  headY: 0.44, w: 0.42, h: 0.15 },
  bike:  { tailY: 0.52, headY: 0.66, w: 0.2,  h: 0.14 },
  truck: { tailY: 0.3,  headY: 0.3,  w: 0.42, h: 0.2 },
  coupe: { tailY: 0.5,  headY: 0.44, w: 0.42, h: 0.15 }
};
const TAIL_OFF = 0x7c1712, TAIL_RUN = 0xb81d16, TAIL_BRAKE = 0xff2a14;
const HEAD_OFF = 0xcfcabb, HEAD_ON = 0xfff4cf;
const BRAKE_HOLD = 0.2;           // s the lamps stay lit after it stops, so they don't flicker

const CARLIGHTS = { group: null, tail: null, head: null, hold: 0, braking: false,
                    c0: null, c1: null };

function buildCarLights(model) {
  const CL = CARLIGHTS;
  if (!vehicleGroup) return;
  if (CL.group && CL.group.parent) CL.group.parent.remove(CL.group);
  const v = VEHICLES[selectedVehicle], fit = CARLIGHT_FIT[selectedVehicle] || CARLIGHT_FIT.car;
  // measured body size, with the vehicle spec as fallback (the headless harness has no real Box3)
  // Box3 measures in world space and a GLTF can finish loading mid-drive, so measure with the
  // vehicle moved back to the origin, then put it where it was.
  const P = vehicleGroup.position, R = vehicleGroup.rotation;
  const px = P.x, py = P.y, pz = P.z, rx = R.x, ry = R.y, rz = R.z;
  P.set(0, 0, 0); R.set(0, 0, 0); vehicleGroup.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(vehicleGroup);
  P.set(px, py, pz); R.set(rx, ry, rz); vehicleGroup.updateMatrixWorld(true);
  const num = (n, fallback) => { n = +n; return n > 0.2 && n < 20 ? n : fallback; };
  const front = num(box.max.z, v.len * 1.1), rear = num(-box.min.z, v.len * 1.1);
  const halfW = num(box.max.x, Math.max(0.35, v.wheel.offX)), top = num(box.max.y, 1.3);
  const single = v.wheel.offX < 0.3;                        // bike: one lamp each end

  CL.tail = new THREE.MeshBasicMaterial({ color: TAIL_OFF });
  CL.head = new THREE.MeshBasicMaterial({ color: HEAD_OFF });
  CL.c0 = new THREE.Color(); CL.c1 = new THREE.Color();
  CL.hold = 0; CL.braking = false; CL.group = null;
  if (model && adoptModelLamps(model, front, rear, P, R)) return;
  const g = new THREE.Group(), geo = new THREE.BoxGeometry(fit.w, fit.h, 0.08);
  // a dark housing behind each lens: a red lamp on red paint is invisible without it
  const bezelGeo = new THREE.BoxGeometry(fit.w + 0.1, fit.h + 0.1, 0.06), bezel = new THREE.MeshBasicMaterial({ color: 0x17181c });
  const lamp = (mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z + Math.sign(z) * 0.03); g.add(m);
    const b = new THREE.Mesh(bezelGeo, bezel); b.position.set(x, y, z); g.add(b);
  };
  const xs = single ? [0] : [-halfW * 0.58, halfW * 0.58];
  xs.forEach(x => { lamp(CL.tail, x, top * fit.tailY, -rear - 0.01); lamp(CL.head, x, top * fit.headY, front + 0.01); });
  vehicleGroup.add(g);
  CL.group = g;
}

// Find the model's own lamp meshes. By material name first ("TailLights", "BrakeLight",
// "Headlights"); failing that by place + colour: wholly within the last/first fifth of the body,
// and red (tail) or near-white (head). Named lamps also tell which way the model faces: one
// built nose-to-the-rear is turned round. Returns false when the model has no lamps, so lens
// boxes get added instead.
function adoptModelLamps(model, front, rear, P, R) {
  const CL = CARLIGHTS, px = P.x, py = P.y, pz = P.z, rx = R.x, ry = R.y, rz = R.z, box = new THREE.Box3();
  const tails = [], heads = [];
  let tailZ = 0, headZ = 0;
  P.set(0, 0, 0); R.set(0, 0, 0); vehicleGroup.updateMatrixWorld(true);
  model.traverse(o => {
    if (!o.isMesh || !o.material || !o.material.color) return;
    box.setFromObject(o);
    const c = o.material.color, nm = (o.material.name || '').toLowerCase(), mid = (box.min.z + box.max.z) / 2;
    if (/tail|brake|rear.?li/.test(nm)) { tails.push(o); tailZ += mid; }
    else if (/head.?li|front.?li/.test(nm)) { heads.push(o); headZ += mid; }
    else if (box.max.z < -rear * 0.8 && c.r > 0.5 && c.g < c.r * 0.6 && c.b < c.r * 0.6) tails.push(o);
    else if (box.min.z > front * 0.8 && c.r > 0.8 && c.g > 0.8 && c.b > 0.7) heads.push(o);
  });
  if (tailZ > 0.1 || headZ < -0.1) {                        // lamps say the nose points backwards
    model.rotation.y += Math.PI; model.position.x *= -1; model.position.z *= -1;
  }
  tails.forEach(o => { o.material = CL.tail; o.castShadow = false; });
  heads.forEach(o => { o.material = CL.head; o.castShadow = false; });
  P.set(px, py, pz); R.set(rx, ry, rz); vehicleGroup.updateMatrixWorld(true);
  return tails.length + heads.length > 0;
}

// Called every frame from update().
function updateCarLights(dt) {
  const CL = CARLIGHTS;
  if (!CL.tail) return;
  // the pedal, slowing a car that is rolling the other way, or autodrive shedding speed for a
  // bend — not coasting, which only lifts off
  const pedal = keys.brake || (keys.down && State.speed > 1) || (keys.up && State.speed < -1);
  if (pedal || State.autoBrake) CL.hold = BRAKE_HOLD; else CL.hold -= dt;
  CL.braking = CL.hold > 0;
  const night = DN.f ? DN.f.glow : 0;
  CL.tail.color.copy(CL.c0.setHex(TAIL_OFF)).lerp(CL.c1.setHex(TAIL_RUN), night);
  if (CL.braking) CL.tail.color.setHex(TAIL_BRAKE);
  CL.head.color.copy(CL.c0.setHex(HEAD_OFF)).lerp(CL.c1.setHex(HEAD_ON), night);
}
