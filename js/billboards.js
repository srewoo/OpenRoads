// ---------------------------------------------------------------------------
// Roadside billboard copy. Each billboard is redrawn on its canvas when it spawns. The mix:
//   • the player's own message (Settings.billboardMsg) on every other board, if set
//   • live info: next town + distance, your best run, Live Road notice
//   • fictional roadside ads (invented businesses, no real brands)
// Copy is chosen by the same deterministic hash as the layout, so a given road shows the
// same boards for everyone (except your personal message, which only you see).
// Text is rendered with canvas fillText (never HTML), so user input cannot inject markup.
// ---------------------------------------------------------------------------
const BB_MSG_MAX = 40;
const BB_ADS = [
  ['GREASY SPOON DINER', 'Pie so good it should be illegal', '#c23030'],
  ['NAP MOTEL', 'Vacancy · free waffles · pool (sometimes)', '#2f63b8'],
  ['WORLD’S LARGEST YAM', 'Next exit · you will never forget it', '#d0812e'],
  ['MOOSE & MOCHA', 'Coffee all night · drive-thru', '#3f7f4a'],
  ['SUNNY TYRES', 'We put the round in around', '#6a4fb0'],
  ['CLOUD 9 ICE CREAM', '31 flavours · 1 very tired cow', '#d2577e'],
  ['HONK IF YOU’RE CRUISING', 'Open Roads Tourism Board', '#1f8c8c'],
  ['LOST? GOOD.', 'Some roads are better without a map', '#3a4652'],
  ['GRANDMA’S JAM SHACK', 'Fresh preserves · 2 km', '#a8392f'],
  ['STARGAZER CAMPGROUND', 'Darkest skies on the route', '#22304a']
];

function sanitizeBillboardMsg(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, BB_MSG_MAX);
}
Settings.billboardMsg = sanitizeBillboardMsg(lsGet('openroads_bbmsg', ''));
function setBillboardMsg(v) { Settings.billboardMsg = sanitizeBillboardMsg(v); lsSet('openroads_bbmsg', Settings.billboardMsg); }

// Distance (km) to the next town region ahead of arc-length s, or null within 12 regions.
function nextTownAhead(s) {
  const k0 = regionIdx(s);
  for (let k = k0 + 1; k <= k0 + 12; k++) {
    if (regionAtIdx(k) === 'town') return { name: placeName(k), km: Math.max(0.1, (k * REGION_LEN - s) / 1000) };
  }
  return null;
}

function billboardCopy(c, s) {
  if (Settings.billboardMsg && c % 2 === 0) return [Settings.billboardMsg.toUpperCase(), 'A message from the driver', '#1b1d23'];
  const pick = Math.floor(lhash(c, 401) * 10);
  if (pick === 0) { const t = nextTownAhead(s); if (t) return [t.name.toUpperCase(), 'Next town · ' + t.km.toFixed(1) + ' km', '#2f6b4a']; }
  if (pick === 1 && State.best > 500 && !isAmbientMode()) return ['YOUR BEST RUN', (State.best / 1000).toFixed(1) + ' km · beat it?', '#1b1d23'];
  if (pick === 2 && State.mode === 'live') return ['LIVE ROAD', 'Everyone on today’s road sees this sign', '#c23030'];
  return BB_ADS[Math.floor(lhash(c, 402) * BB_ADS.length) % BB_ADS.length];
}

function drawBillboard(canvas, tex, c, s) {
  const [title, sub, bg] = billboardCopy(c, s);
  const x = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(0, H * 0.72, W, H * 0.28);       // lower band
  x.fillStyle = '#f7f3e8'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = '800 ' + Math.round(H * 0.24) + 'px -apple-system, "Segoe UI", Roboto, sans-serif';
  x.fillText(title, W / 2, H * 0.38, W - 36);
  x.font = '600 ' + Math.round(H * 0.11) + 'px -apple-system, "Segoe UI", Roboto, sans-serif';
  x.fillText(sub, W / 2, H * 0.86, W - 36);
  tex.needsUpdate = true;
}
