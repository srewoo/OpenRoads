// ---------------------------------------------------------------------------
// Begin-then-change UI.
//
//  1. Quick start: the menu opens as a short card (what you'll drive + one Start button). The
//     full option sheet is still there behind "More options" (progressive disclosure).
//  2. Scenery dock: in Zen Drive and Practice a "Scenery" button (or Tab) opens a small panel to
//     change season, location, road style, time of day or vehicle WITHOUT going back to the menu.
//     The world is rebuilt on the same road seed and the car is put back at the same distance.
//     Not offered in Challenge / Time Trial / Daily / Live, where swapping the world mid-run
//     would change the objectives or the shared road.
//  3. The keyboard help panel fades after a few seconds of driving (? brings it back).
//
// Uses only state that already exists (selectedSeason, Settings.*, selectedVehicle); nothing here
// draws from Math.random. Not thread-safe (main thread only).
// ---------------------------------------------------------------------------
const HELP_SHOW_MS = 12000;
const DOCK = { open: false, helpTimer: 0, busy: false };
const dockEl = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

function dockAllowed() { return State.running && (State.mode === 'zen' || State.mode === 'practice'); }

// ----- world switch ------------------------------------------------------------
// apply() mutates the selection; the world is then rebuilt and the car re-seated where it was.
function switchWorld(apply, rebuildVehicle) {
  if (!dockAllowed() || DOCK.busy) return false;
  DOCK.busy = true;
  try {
    const s0 = State.s, speed = State.speed;
    apply();
    applyWorld();                    // style + location (keeps this run's ROUTE_SEED)
    resetOrigin();
    State.s = 0;                     // buildWorld lays everything out from the start of the road…
    buildWorld();
    if (rebuildVehicle) { buildVehicle(); if (Audio.started) applyVehicleAudio(); }
    seatAt(s0, speed);               // …then the car, pools and set-pieces jump back to where we were
    if (propsGroup) propsGroup.visible = !isCalmMode();
    updateSceneTag();
  } finally { DOCK.busy = false; }
  refreshDock();
  return true;
}
// Time of day needs no rebuild: just re-point the sky clock.
function switchTimeOfDay(v) {
  setTimeOfDay(v);
  DN.hour = startHour(); DN.applyT = 0;
  applyDayNight(); updateSceneTag(); refreshDock();
}

// ----- dock UI -------------------------------------------------------------------
const DOCK_ROWS = [
  { id: 'season',   label: 'Season',   opts: () => Object.entries(SEASONS).map(([k, s]) => [k, s.name.replace(/^(Sunny|Soft|Harsh|Rainy) /, '')]),
    cur: () => selectedSeason, pick: (k) => switchWorld(() => { selectedSeason = k; }) },
  { id: 'location', label: 'Location', opts: () => Object.entries(LOCATIONS).map(([k, l]) => [k, l.name]),
    cur: () => Settings.location, pick: (k) => switchWorld(() => setLocation(k)) },
  { id: 'road',     label: 'Road',     opts: () => Object.entries(ROAD_STYLES).map(([k, r]) => [k, r.name]),
    cur: () => Settings.roadStyle, pick: (k) => switchWorld(() => setRoadStyle(k)) },
  { id: 'tod',      label: 'Time',     opts: () => [['auto', 'Auto'], ['day', 'Day'], ['sunset', 'Sunset'], ['night', 'Night']],
    cur: () => Settings.timeOfDay, pick: (k) => switchTimeOfDay(k) },
  { id: 'vehicle',  label: 'Vehicle',  opts: () => Object.entries(VEHICLES).filter(([k]) => isUnlocked(k)).map(([k, v]) => [k, v.name]),
    cur: () => selectedVehicle, pick: (k) => switchWorld(() => { selectedVehicle = k; }, true) }
];

// Called once from buildMenu().
function buildDock() {
  const panel = dockEl('dock-panel'), toggle = dockEl('dock-toggle');
  if (!panel || !toggle) return;
  DOCK_ROWS.forEach(row => {
    const wrap = document.createElement('div'); wrap.className = 'dock-row';
    const lab = document.createElement('span'); lab.className = 'dock-label'; lab.textContent = row.label;
    const chips = document.createElement('div'); chips.className = 'dock-chips'; chips.id = 'dock-' + row.id;
    chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', row.label);
    wrap.appendChild(lab); wrap.appendChild(chips); panel.appendChild(wrap);
  });
  toggle.addEventListener('click', () => setDockOpen(!DOCK.open));
  const more = dockEl('more-btn');
  if (more) more.addEventListener('click', () => setQuickMenu(!document.querySelector('#overlay .menu').classList.contains('quick')));
  const ov = dockEl('overlay');
  if (ov) ov.addEventListener('click', refreshQuickSummary);
  window.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.code === 'Tab' && dockAllowed() && !State.paused) { e.preventDefault(); setDockOpen(!DOCK.open); }
    else if (e.code === 'Escape' && DOCK.open) setDockOpen(false);
    else if (e.code === 'Slash' && State.running) showHelp(true);
  });
  setQuickMenu(true);
}

// Chips are rebuilt on open (the unlocked-vehicle list and the current picks can change).
function refreshDock() {
  DOCK_ROWS.forEach(row => {
    const chips = dockEl('dock-' + row.id); if (!chips) return;
    chips.textContent = '';
    const cur = row.cur();
    row.opts().forEach(([key, name]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'dock-chip' + (key === cur ? ' active' : '');
      b.textContent = name; b.setAttribute('aria-pressed', key === cur ? 'true' : 'false');
      b.addEventListener('click', () => { if (key !== row.cur()) row.pick(key); });
      chips.appendChild(b);
    });
  });
}
function setDockOpen(open) {
  const panel = dockEl('dock-panel'), toggle = dockEl('dock-toggle');
  DOCK.open = !!open && dockAllowed();
  if (panel) panel.hidden = !DOCK.open;
  if (toggle) toggle.setAttribute('aria-expanded', DOCK.open ? 'true' : 'false');
  if (DOCK.open) refreshDock();
}

// ----- quick start -----------------------------------------------------------------
function setQuickMenu(quick) {
  const menu = typeof document !== 'undefined' ? document.querySelector('#overlay .menu') : null;
  const more = dockEl('more-btn');
  if (!menu || !menu.classList) return;
  menu.classList.toggle('quick', quick);
  if (more) { more.textContent = quick ? 'More options' : 'Fewer options'; more.setAttribute('aria-expanded', quick ? 'false' : 'true'); }
  refreshQuickSummary();
}
function refreshQuickSummary() {
  const el = dockEl('quick-sum'); if (!el) return;
  const modeKey = State.daily ? 'daily' : State.mode, m = MODES[modeKey] || MODES[State.mode] || {};
  const parts = [m.name, VEHICLES[selectedVehicle].name, SEASONS[selectedSeason].name];
  if (worldIsCustom()) parts.push(LOCATIONS[Settings.location].name, ROAD_STYLES[Settings.roadStyle].name + ' road');
  el.textContent = parts.filter(Boolean).join(' \u00b7 ');
}

// ----- per-run hook (called at the end of startGame) ---------------------------------
function showHelp(on) {
  if (typeof document === 'undefined' || !document.body.classList) return;
  document.body.classList.toggle('help-off', !on);
  clearTimeout(DOCK.helpTimer);
  if (on) DOCK.helpTimer = setTimeout(() => document.body.classList.add('help-off'), HELP_SHOW_MS);
}
function dockRunStart() {
  const dock = dockEl('dock');
  if (dock) dock.hidden = !dockAllowed();
  setDockOpen(false);
  showHelp(true);
}
