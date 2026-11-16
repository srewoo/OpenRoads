// ---------------------------------------------------------------------------
// Rolling weather for the endless modes (Zen / Frame / Live).
//
// Weather is a pure function of (route seed, wall-clock slot): every WX_SLOT_MS the slot
// hashes to a kind from the season's list. In Live mode the seed is shared, so everybody
// watching sees the same rain at the same time. Current values ease toward the target so
// changes roll in over ~20 s. Precipitation swaps particle type only after fading to zero.
// Other modes keep the season's fixed weather (cloud 0, fog x1, season particles).
// ---------------------------------------------------------------------------
const WX_SLOT_MS = 150 * 1000;
const WX_KINDS = {
  summer:  ['clear', 'clear', 'cloudy', 'rain', 'clear', 'fog'],
  spring:  ['clear', 'cloudy', 'rain', 'clear', 'fog'],
  winter:  ['clear', 'cloudy', 'snow', 'snow', 'fog'],
  monsoon: ['rain', 'rain', 'cloudy', 'fog'],
  desert:  ['clear', 'clear', 'haze', 'cloudy']
};
const WX_DEF = {
  clear:  { label: 'Clear',  cloud: 0.1, fogMul: 1.0, precip: null },
  cloudy: { label: 'Cloudy', cloud: 0.6, fogMul: 1.15, precip: null },
  rain:   { label: 'Rain',   cloud: 0.9, fogMul: 1.5, precip: 'rain' },
  snow:   { label: 'Snow',   cloud: 0.7, fogMul: 1.6, precip: 'snow' },
  fog:    { label: 'Fog',    cloud: 0.4, fogMul: 2.4, precip: null },
  haze:   { label: 'Haze',   cloud: 0.2, fogMul: 1.6, precip: 'dust' }
};
const WX = { kind: 'clear', label: 'Clear', cur: { cloud: 0, fogMul: 1 }, precipF: 1, type: null };

function weatherVaries() { return State.mode === 'zen' || State.mode === 'frame' || State.mode === 'live'; }
function wxHash(n) { const x = Math.sin(n * 91.345 + ROUTE_SEED * 0.0173) * 47453.5453; return x - Math.floor(x); }
function weatherKindAt(nowMs) {
  const list = WX_KINDS[selectedSeason] || WX_KINDS.summer;
  return list[Math.floor(wxHash(Math.floor(nowMs / WX_SLOT_MS)) * list.length) % list.length];
}

// Season default particles: petals/dust stay through clear spells; rain/snow follow weather.
function wantedParticles() {
  const base = DN.base ? DN.base.particles : null;
  if (!weatherVaries()) return base;
  const p = WX_DEF[WX.kind].precip;
  if (p) return p;
  return (base === 'petals' || base === 'dust') ? base : null;
}

function weatherReset() {
  WX.kind = weatherVaries() ? weatherKindAt(Date.now()) : 'clear';
  const d = WX_DEF[WX.kind];
  WX.label = d.label;
  WX.cur.cloud = weatherVaries() ? d.cloud : 0;
  WX.cur.fogMul = weatherVaries() ? d.fogMul : 1;
  WX.type = particleData ? particleData.type : null;
  WX.precipF = 1;
  if (weatherVaries() && WX.type !== wantedParticles()) swapParticles(wantedParticles());
}

function weatherTick(dt) {
  if (!weatherVaries()) return;
  const k = weatherKindAt(Date.now());
  if (k !== WX.kind) { WX.kind = k; WX.label = WX_DEF[k].label; onWeatherChange(WX.label); }
  const d = WX_DEF[WX.kind], e = Math.min(1, dt / 20);
  WX.cur.cloud += (d.cloud - WX.cur.cloud) * e;
  WX.cur.fogMul += (d.fogMul - WX.cur.fogMul) * e;
  const want = wantedParticles();
  if (want !== WX.type) {                       // fade out, then swap system, then fade in
    WX.precipF = Math.max(0, WX.precipF - dt / 4);
    if (WX.precipF <= 0) swapParticles(want);
  } else WX.precipF = Math.min(1, WX.precipF + dt / 6);
  fadeParticles();
}

function swapParticles(type) {
  buildParticles({ particles: type });
  WX.type = type;
  WX.precipF = 0;
  fadeParticles();
}
function fadeParticles() {
  if (!particleSystem || !particleSystem.material) return;
  const base = WX.type === 'rain' ? 0.5 : 0.85;
  particleSystem.material.opacity = base * WX.precipF;
  particleSystem.visible = WX.precipF > 0.01;
}
