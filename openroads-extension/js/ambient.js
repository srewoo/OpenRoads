// ---------------------------------------------------------------------------
// Ambient modes — "Ambient Frame" (a screensaver road trip) and "Live Road".
//
// Hands-off autodrive at a calm cruise, HUD hidden (H brings it back), cinematic camera
// (director.js), lower-third captions when entering a new place or weather, the screen kept
// awake via the Wake Lock API, the cursor hidden when idle, and no pausing on blur so a frame
// on a second monitor keeps playing. Screensaver modes earn no coins and set no records.
// ---------------------------------------------------------------------------
const AMBIENT_CRUISE_MS = 21;          // ~76 km/h: scenic, not frantic
const AMB = { wake: null, idleT: 0, capT: 0, liveT: 0, hiddenPause: false, bound: false };

function isAmbientMode() { return State.mode === 'frame' || State.mode === 'live'; }
// Calm modes have no objectives: the screensavers plus Zen Drive. They get a clear road (no
// obstacles, hazards or mission props) and no near-miss rewards.
function isCalmMode() { return State.mode === 'zen' || isAmbientMode(); }
function ambientCruise(maxMs) {
  if (State.mode === 'live') return Math.min(maxMs, LIVE.pace);
  if (State.mode === 'frame') return Math.min(maxMs * 0.62, AMBIENT_CRUISE_MS);
  return maxMs * 0.62;
}
const $id = (id) => document.getElementById(id);

function enterAmbient() {
  bindAmbientOnce();
  const on = isAmbientMode();
  document.body.classList.toggle('ambient', on);
  document.body.classList.toggle('live', State.mode === 'live');
  document.body.classList.remove('ambient-hud', 'ambient-idle');
  if (propsGroup) propsGroup.visible = !isCalmMode();   // no mission props on a zen / screensaver road
  if (!on) return;
  resetDirector();
  AMB.idleT = 0;
  requestWakeLock();
}
function exitAmbient() {
  document.body.classList.remove('ambient', 'live', 'ambient-hud', 'ambient-idle');
  const cap = $id('amb-caption'); if (cap) cap.classList.remove('show');
  releaseWakeLock();
}
function toggleAmbientHud() { document.body.classList.toggle('ambient-hud'); }

async function requestWakeLock() {
  if (AMB.wake || typeof navigator === 'undefined' || !navigator.wakeLock) return;
  try {
    AMB.wake = await navigator.wakeLock.request('screen');
    AMB.wake.addEventListener('release', () => { AMB.wake = null; });
  } catch (e) {
    AMB.wake = null;
    console.warn('[OpenRoads] screen wake lock unavailable — the display may sleep:', e && e.message);
  }
}
function releaseWakeLock() {
  if (!AMB.wake) return;
  AMB.wake.release().catch(e => console.warn('[OpenRoads] wake lock release failed:', e && e.message));
  AMB.wake = null;
}

// Listeners registered once: wake-lock re-acquire + auto-resume when the tab comes back,
// and cursor/pause-button reveal on pointer activity.
function bindAmbientOnce() {
  if (AMB.bound) return; AMB.bound = true;
  document.addEventListener('visibilitychange', () => {
    if (!State.running || !isAmbientMode()) return;
    if (document.hidden) { AMB.hiddenPause = true; return; }
    requestWakeLock();
    if (AMB.hiddenPause && State.paused) togglePause();   // screensaver resumes by itself
    AMB.hiddenPause = false;
  });
  const wake = () => { AMB.idleT = 0; document.body.classList.remove('ambient-idle'); };
  window.addEventListener('pointermove', wake);
  window.addEventListener('pointerdown', wake);
}

function updateAmbient(dt) {
  if (!isAmbientMode()) return;
  AMB.idleT += dt;
  if (AMB.idleT > 3) document.body.classList.add('ambient-idle');
  if (AMB.capT > 0) { AMB.capT -= dt; if (AMB.capT <= 0) { const c = $id('amb-caption'); if (c) c.classList.remove('show'); } }
  if (State.mode === 'live') {
    AMB.liveT -= dt;
    if (AMB.liveT <= 0) { AMB.liveT = 0.5; const el = $id('live-km'); if (el) el.textContent = 'km ' + (State.s / 1000).toFixed(1); }
  }
}

function showCaption(title, sub, secs) {
  const c = $id('amb-caption'); if (!c) return;
  $id('amb-cap-title').textContent = title;
  $id('amb-cap-sub').textContent = sub;
  c.classList.add('show');
  AMB.capT = secs || 7;
}
function showAmbientIntro() {
  if (State.mode === 'live') showCaption('Live Road', 'Same road, same moment, same weather for everyone right now · Esc for menu', 9);
  else showCaption('Ambient Frame', 'Sit back · C next shot · H show HUD · Esc for menu', 8);
}

// Called by layout.js when the car crosses into a new region.
function onRegionEnter(name, label, region) {
  if (isAmbientMode()) showCaption(name, label + ' · ' + fmtHour(DN.hour));
  else if (State.mode === 'zen' || State.mode === 'practice') showToast('📍 ' + name, label);
  if (typeof updateSceneTag === 'function') updateSceneTag();
}
function onWeatherChange(label) {
  if (isAmbientMode() && AMB.capT <= 0) showCaption(label, currentRegionLabel(), 5);
  else if (State.mode === 'zen') showToast('🌦️ ' + label, 'The weather is turning');
}

// Menu: time-of-day chips + personal billboard message.
const TOD_OPTS = [['auto', 'Auto', 'Real time, cycles'], ['day', 'Day', 'Always noon'], ['sunset', 'Sunset', 'Golden hour'], ['night', 'Night', 'Stars & lamps']];
function buildAmbientMenu() {
  const tc = $id('tod-choices');
  if (tc) TOD_OPTS.forEach(([key, label, desc]) => {
    const el = document.createElement('div');
    el.className = 'choice' + (key === Settings.timeOfDay ? ' active' : '');
    el.dataset.key = key;
    el.innerHTML = `<div class="name">${label}</div><div class="desc">${desc}</div>`;
    el.addEventListener('click', () => {
      setTimeOfDay(key);
      tc.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.dataset.key === key));
    });
    tc.appendChild(el);
  });
  const bb = $id('bb-msg');
  if (bb) {
    bb.maxLength = BB_MSG_MAX;
    bb.value = Settings.billboardMsg;
    bb.addEventListener('input', () => setBillboardMsg(bb.value));
    bb.addEventListener('keydown', e => e.stopPropagation());   // typing must not steer the car
  }
}
