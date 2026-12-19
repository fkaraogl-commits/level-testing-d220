// ihos audio lab: tone generator, level/THD+N meter with record sheet, noise gate tests
{
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('ihosLab.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('ihosLab.' + k, JSON.stringify(v)); } catch (e) {} },
};
const num = (v, d = 1) => (v == null || !isFinite(v)) ? '–' : v.toFixed(d).replace('-', '−').replace('.', ',');
const status = t => { $('status').textContent = t; };
const db = x => 20 * Math.log10(Math.max(x, 1e-12));
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- tabs (hash routing) ----------
const tabs = ['gen', 'meter', 'gate'];
function showTab(t) {
  if (!tabs.includes(t)) t = 'gen';
  tabs.forEach(k => { $('tab-' + k).hidden = k !== t; });
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => { location.hash = b.dataset.tab; });
addEventListener('hashchange', () => showTab(location.hash.slice(1)));
showTab(location.hash.slice(1));

// ---------- audio context and devices ----------
let ctx;
async function audio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const sink = $('outDev').value;
    if (sink && ctx.setSinkId) { try { await ctx.setSinkId(sink); } catch (e) { status('Η έξοδος δεν άλλαξε: ' + e.message); } }
  }
  if (ctx.state !== 'running') await ctx.resume();
  return ctx;
}
async function listDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  const devs = await navigator.mediaDevices.enumerateDevices();
  const fill = (sel, kind) => {
    const cur = sel.value;
    sel.innerHTML = '<option value="">Προεπιλογή συστήματος</option>';
    devs.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default').forEach((d, i) => {
      const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || (kind === 'audioinput' ? 'Είσοδος ' : 'Έξοδος ') + (i + 1); sel.append(o);
    });
    sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';
  };
  fill($('inDev'), 'audioinput'); fill($('outDev'), 'audiooutput');
  if (!('setSinkId' in AudioContext.prototype)) $('outDev').disabled = true;
}
listDevices(); navigator.mediaDevices?.addEventListener?.('devicechange', listDevices);
$('outDev').onchange = async () => { if (ctx?.setSinkId) { try { await ctx.setSinkId($('outDev').value); status('Η έξοδος άλλαξε.'); } catch (e) { status('Η έξοδος δεν άλλαξε: ' + e.message); } } };
$('inDev').onchange = () => { if (meter.on) { meterStop(); meterStart(); } };
async function getInput() {
  const id = $('inDev').value;
  const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
  listDevices();
  return s;
}

// ---------- generator ----------
const gen = { f: 1000, lvl: -20, ch: 'both', dur: 10, osc: null, g: null, timer: null, step: null };
const segPick = (seg, attr, fn) => seg.querySelectorAll('button').forEach(b => b.onclick = () => { seg.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); fn(b.dataset[attr]); });
segPick($('freqSeg'), 'f', v => { $('customWrap').hidden = v !== 'custom'; gen.f = v === 'custom' ? +$('fCustom').value : +v; retune(); });
$('fCustom').oninput = () => { gen.f = Math.max(20, Math.min(20000, +$('fCustom').value || 1000)); retune(); };
segPick($('chSeg'), 'c', v => { gen.ch = v; });
segPick($('durSeg'), 'd', v => { gen.dur = +v; });
function setLvl(v) { gen.lvl = +v; $('lvl').value = v; $('lvlTxt').textContent = num(gen.lvl, 0) + ' dBFS'; if (gen.g && !gen.step) gen.g.gain.setTargetAtTime(10 ** (gen.lvl / 20), ctx.currentTime, 0.01); }
$('lvl').oninput = e => setLvl(e.target.value);
document.querySelectorAll('.q').forEach(b => b.onclick = () => setLvl(b.dataset.l));
function retune() { if (gen.osc) gen.osc.frequency.setTargetAtTime(gen.f, ctx.currentTime, 0.005); }

function chain() {
  const osc = ctx.createOscillator(); osc.frequency.value = gen.f;
  const g = ctx.createGain(); g.gain.value = 0;
  const m = ctx.createChannelMerger(2);
  osc.connect(g);
  if (gen.ch !== 'R') g.connect(m, 0, 0);
  if (gen.ch !== 'L') g.connect(m, 0, 1);
  m.connect(ctx.destination);
  osc.start();
  gen.osc = osc; gen.g = g; gen.m = m;
}
function genKill() {
  clearTimeout(gen.timer); cancelAnimationFrame(gen.raf);
  if (gen.osc) {
    const t = ctx.currentTime; gen.g.gain.cancelScheduledValues(t); gen.g.gain.setTargetAtTime(0, t, 0.01);
    const o = gen.osc, m = gen.m; setTimeout(() => { try { o.stop(); m.disconnect(); } catch (e) {} }, 120);
  }
  gen.osc = gen.g = gen.step = null;
  $('genPlay').disabled = $('stepPlay').disabled = false; $('genStop').disabled = $('stepStop').disabled = true;
  $('stepNow').textContent = '–'; $('stepInfo').textContent = 'Σε αναμονή'; $('stepProg').style.width = '0';
}
$('genPlay').onclick = async () => {
  await audio(); genKill(); chain();
  gen.g.gain.setTargetAtTime(10 ** (gen.lvl / 20), ctx.currentTime, 0.01);
  $('genPlay').disabled = $('stepPlay').disabled = true; $('genStop').disabled = false;
  if (gen.dur) gen.timer = setTimeout(genKill, gen.dur * 1000);
  status('Τόνος ' + gen.f + ' Hz στα ' + num(gen.lvl, 0) + ' dBFS' + (gen.dur ? ', για ' + gen.dur + ' δευτερόλεπτα.' : ', συνεχής.'));
};
$('genStop').onclick = $('stepStop').onclick = genKill;

const LEVELS = Array.from({ length: 16 }, (_, i) => -45 + 3 * i);
const STEP0 = 2, STEPD = 3, GAP = 0.5;
$('stepPlay').onclick = async () => {
  await audio(); genKill(); chain();
  const t0 = ctx.currentTime + 0.05, gg = gen.g.gain;
  LEVELS.forEach((L, i) => {
    const s = t0 + STEP0 + i * (STEPD + GAP);
    gg.setValueAtTime(0, s); gg.linearRampToValueAtTime(10 ** (L / 20), s + 0.01);
    gg.setValueAtTime(10 ** (L / 20), s + STEPD - 0.01); gg.linearRampToValueAtTime(0, s + STEPD);
  });
  const end = t0 + STEP0 + LEVELS.length * (STEPD + GAP);
  gen.step = { t0, fired: new Set() };
  $('genPlay').disabled = $('stepPlay').disabled = true; $('stepStop').disabled = false;
  const tick = () => {
    const t = ctx.currentTime - t0, total = end - t0;
    $('stepProg').style.width = Math.min(100, t / total * 100) + '%';
    if (t < STEP0) { $('stepNow').textContent = 'Σιωπή'; $('stepInfo').textContent = 'Θόρυβος βάσης'; }
    else {
      const i = Math.floor((t - STEP0) / (STEPD + GAP)), within = (t - STEP0) - i * (STEPD + GAP);
      if (i < LEVELS.length) {
        $('stepNow').textContent = num(LEVELS[i], 0) + ' dBFS';
        $('stepInfo').textContent = 'Βήμα ' + (i + 1) + ' από 16' + (within > STEPD ? ' · κενό' : '');
        if (within > 2 && within < STEPD && !gen.step.fired.has(i)) { gen.step.fired.add(i); onStep(i); }
      }
    }
    if (ctx.currentTime >= end) { genKill(); status('Η σειρά βημάτων ολοκληρώθηκε.'); return; }
    gen.raf = requestAnimationFrame(tick);
  };
  tick();
  status('Σειρά βημάτων σε εξέλιξη, ' + gen.f + ' Hz.');
};

// ---------- meter ----------
const meter = { on: false, stream: null, an: null, buf: null, last: null, hist: [], timer: null };
let calOff = store.get('calOff', null);
function showCal() { $('calInfo').textContent = calOff == null ? 'Χωρίς βαθμονόμηση: εμφανίζονται μόνο τιμές dBFS.' : 'Βαθμονομημένο: 0 dBFS ημιτόνου αντιστοιχεί σε ' + num(calOff - 3.01, 2) + ' dBV.'; }
showCal();

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const xr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, xi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - xr; im[i + k + len / 2] = im[i + k] - xi; re[i + k] += xr; im[i + k] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
function analyse() {
  const x = meter.buf, n = x.length, sr = ctx.sampleRate;
  meter.an.getFloatTimeDomainData(x);
  let s = 0, pk = 0; for (let i = 0; i < n; i++) { s += x[i] * x[i]; pk = Math.max(pk, Math.abs(x[i])); }
  const rms = Math.sqrt(s / n);
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { const p = 2 * Math.PI * i / (n - 1); re[i] = x[i] * (0.35875 - 0.48829 * Math.cos(p) + 0.14128 * Math.cos(2 * p) - 0.01168 * Math.cos(3 * p)); }
  fft(re, im);
  const lo = Math.ceil(20 * n / sr), hi = Math.min(n / 2 - 1, Math.floor(20000 * n / sr));
  const P = new Float64Array(n / 2); let k0 = lo, tot = 0;
  for (let k = lo; k <= hi; k++) { P[k] = re[k] * re[k] + im[k] * im[k]; tot += P[k]; if (P[k] > P[k0]) k0 = k; }
  let fund = 0; for (let k = Math.max(lo, k0 - 8); k <= Math.min(hi, k0 + 8); k++) fund += P[k];
  const a = Math.sqrt(P[k0 - 1] || 0), b = Math.sqrt(P[k0]), c = Math.sqrt(P[k0 + 1] || 0), d = (a - c) / (2 * (a - 2 * b + c) || 1);
  const r = { t: performance.now(), dbfs: db(rms) + 3.01, dbrms: db(rms), pk: db(pk), thd: tot > 0 ? Math.sqrt(Math.max(0, tot - fund) / tot) * 100 : null, f0: (k0 + d) * sr / n };
  r.dbv = calOff == null ? null : r.dbrms + calOff;
  if (r.dbfs < -75) { r.thd = null; r.f0 = null; }
  meter.last = r; meter.hist.push(r); while (meter.hist.length && r.t - meter.hist[0].t > 10000) meter.hist.shift();
  $('mDbfs').textContent = num(r.dbfs) + ' dBFS';
  $('mDbv').textContent = r.dbv == null ? 'dBV: χωρίς βαθμονόμηση' : num(r.dbv) + ' dBV · ' + (10 ** (r.dbv / 20)).toFixed(4).replace('.', ',') + ' V rms';
  $('mBar').style.width = Math.max(0, Math.min(100, (r.dbfs + 80) / 80 * 100)) + '%';
  $('mThd').textContent = r.thd == null ? '–' : num(r.thd, 2) + '%';
  $('mF0').textContent = r.f0 == null ? '–' : Math.round(r.f0) + ' Hz';
  $('mPk').textContent = num(r.pk) + ' dBFS';
}
async function meterStart() {
  try {
    await audio();
    meter.stream = await getInput();
    const src = ctx.createMediaStreamSource(meter.stream);
    meter.an = ctx.createAnalyser(); meter.an.fftSize = 16384; meter.an.smoothingTimeConstant = 0;
    src.connect(meter.an); meter.src = src;
    meter.buf = new Float32Array(meter.an.fftSize);
    meter.on = true; meter.timer = setInterval(analyse, 340);
    $('mStart').disabled = true; $('mStop').disabled = false;
    $('mSr').textContent = (ctx.sampleRate / 1000).toString().replace('.', ',') + ' kHz';
    const st = meter.stream.getAudioTracks()[0].getSettings(), w = [];
    if (st.echoCancellation || st.noiseSuppression || st.autoGainControl) w.push('Ο browser δεν απενεργοποίησε όλη την επεξεργασία της εισόδου. Οι τιμές δεν είναι αξιόπιστες για μέτρηση.');
    if (st.sampleRate && st.sampleRate !== ctx.sampleRate) w.push('Η είσοδος δουλεύει στα ' + st.sampleRate + ' Hz και ο browser στα ' + ctx.sampleRate + ' Hz, άρα γίνεται μετατροπή.');
    $('mWarn').hidden = !w.length; $('mWarn').textContent = w.join(' ');
    status('Ο μετρητής τρέχει.');
  } catch (e) { status('Η είσοδος δεν άνοιξε: ' + e.message); }
}
function meterStop() {
  clearInterval(meter.timer); meter.stream?.getTracks().forEach(t => t.stop()); meter.src?.disconnect();
  meter.on = false; $('mStart').disabled = false; $('mStop').disabled = true;
}
$('mStart').onclick = meterStart; $('mStop').onclick = meterStop;
$('calSet').onclick = () => {
  const v = parseFloat(String($('calV').value).replace(',', '.'));
  if (!meter.last || !(v > 0)) return status('Χρειάζεται τρέχων μετρητής με τόνο στην είσοδο και τάση μεγαλύτερη από 0.');
  calOff = db(v) - meter.last.dbrms; store.set('calOff', calOff); showCal(); status('Η βαθμονόμηση αποθηκεύτηκε.');
};
$('calClear').onclick = () => { calOff = null; store.set('calOff', null); showCal(); };

// ---------- record sheet ----------
const ITEMS = [
  ['serial', 'Σειριακός αριθμός και firmware D220T', 'text'],
  ['phone', 'Κινητό, βήμα έντασης πολυμέσων', 'text'],
  ['mid', 'Μέση θέση έντασης D220T και D220R', 'text'],
  ['a_peak', 'Α. Κορυφές φωνής ihos στο 100% (dBV)', 'max10'],
  ['a_unl', 'Α. Έξοδος dongle χωρίς φορτίο (dBV)', 'dbv'],
  ['a_load', 'Α. Έξοδος dongle με τον πομπό (dBV)', 'dbv'],
  ['b_mid', 'Β. Σημείο καθαρής λειτουργίας, πομπός στη μέση (dBFS)', 'curve'],
  ['b_max', 'Β. Σημείο καθαρής λειτουργίας, πομπός στο μέγιστο (dBFS)', 'curve'],
  ['b_agc', 'Β. Ένδειξη AGC ή περιοριστή (ναι ή όχι)', 'agc'],
  ['c_ref', 'Γ. Ξεναγός αναφοράς, μέση στάθμη (dBV)', 'avg10'],
  ['d_on', 'Δ. Sidetone ανοιχτό (dBV)', 'dbv'],
  ['d_off', 'Δ. Sidetone κλειστό (dBV)', 'dbv'],
  ['e_tone', 'Ε. Ερώτηση, τόνος 1 kHz (dBV)', 'dbv'],
  ['e_peak', 'Ε. Ερώτηση, κορυφές ομιλίας (dBV)', 'max10'],
  ['ihos_mean', 'Μέση στάθμη ihos στον δέκτη (dBV)', 'avg10'],
];
const LBL = { dbv: 'Από τον μετρητή', max10: 'Μέγιστο 10 s', avg10: 'Μέσος όρος 10 s', curve: 'Από την καμπύλη', agc: 'Από την καμπύλη' };
let sheets = store.get('sheets', [{}, {}]), curves = store.get('curves', [[], []]);
const tx = () => +$('txSel').value;
function renderSheet() {
  const s = sheets[tx()];
  $('sheet').innerHTML = ITEMS.map(([k, l, t]) => `<tr><td>${l}</td><td><input id="sh_${k}" data-k="${k}" value="${esc(s[k])}" aria-label="${l}"></td><td>${t === 'text' ? '' : `<button data-fill="${k}" data-t="${t}">${LBL[t]}</button>`}</td></tr>`).join('');
}
$('sheet').addEventListener('input', e => { if (e.target.dataset.k) { sheets[tx()][e.target.dataset.k] = e.target.value; store.set('sheets', sheets); } });
$('sheet').addEventListener('click', e => {
  const b = e.target.closest('[data-fill]'); if (!b) return;
  const k = b.dataset.fill, t = b.dataset.t; let v = null;
  const h = meter.hist.filter(r => r.dbv != null);
  if (t === 'dbv') { if (meter.last?.dbv == null) return status('Χρειάζεται μετρητής σε λειτουργία και βαθμονόμηση σε dBV.'); v = num(meter.last.dbv); }
  if (t === 'max10' || t === 'avg10') {
    if (!h.length) return status('Χρειάζονται μετρήσεις των τελευταίων 10 δευτερολέπτων με βαθμονόμηση σε dBV.');
    v = t === 'max10' ? num(Math.max(...h.map(r => r.dbv))) : num(10 * Math.log10(h.reduce((a, r) => a + 10 ** (r.dbv / 10), 0) / h.length));
  }
  if (t === 'curve' || t === 'agc') { const a = curveVerdict(); if (!a) return status('Ο πίνακας της μέτρησης Β είναι κενός.'); v = t === 'agc' ? (a.agc ? 'ναι' : 'όχι') : (a.clean == null ? '' : num(a.clean, 0)); }
  sheets[tx()][k] = v; store.set('sheets', sheets); renderSheet();
});
$('txSel').onchange = () => { renderSheet(); renderCurve(); };
$('sheetClear').onclick = () => { sheets[tx()] = {}; curves[tx()] = []; store.set('sheets', sheets); store.set('curves', curves); renderSheet(); renderCurve(); status('Νέο φύλλο για τον ' + (tx() + 1) + 'ο πομπό.'); };

function capture(i) {
  if (!meter.last) return status('Ο μετρητής δεν τρέχει.');
  const r = meter.last; curves[tx()][i] = { out: r.dbfs, dbv: r.dbv, thd: r.thd };
  store.set('curves', curves); renderCurve();
}
function onStep(i) { if ($('autoCap').checked && meter.on) capture(i); }
$('capNext').onclick = () => { const c = curves[tx()]; let i = 0; while (i < 16 && c[i]) i++; if (i < 16) capture(i); else status('Ο πίνακας είναι πλήρης.'); };
$('capClear').onclick = () => { curves[tx()] = []; store.set('curves', curves); renderCurve(); };
function rowState(c, p) {
  if (!c) return '';
  if (c.thd != null && c.thd >= 1) return 'Παραμόρφωση';
  if (!p) return 'Καθαρό';
  const d = c.out - p.out; return d < 2.5 ? 'Συμπίεση' : 'Γραμμικό';
}
function curveVerdict() {
  const c = curves[tx()]; if (!c.some(Boolean)) return null;
  let clean = null, agc = false;
  for (let i = 0; i < 16; i++) {
    const s = rowState(c[i], c[i - 1]);
    if (s === 'Παραμόρφωση') break;
    if (s === 'Συμπίεση') agc = true;
    if (c[i]) clean = LEVELS[i];
  }
  return { clean, agc };
}
function renderCurve() {
  const c = curves[tx()];
  $('curve').innerHTML = LEVELS.map((L, i) => { const r = c[i], p = c[i - 1]; return `<tr><td>${num(L, 0)}</td><td>${r ? num(r.out) : ''}</td><td>${r && r.dbv != null ? num(r.dbv) : ''}</td><td>${r && p ? num(r.out - p.out) : ''}</td><td>${r && r.thd != null ? num(r.thd, 2) : ''}</td><td>${rowState(r, p)}</td></tr>`; }).join('');
  const v = curveVerdict();
  $('curveVerdict').textContent = !v ? 'Στη γραμμική περιοχή η έξοδος ανεβαίνει 3 dB σε κάθε βήμα. Σημείο καθαρής λειτουργίας: το τελευταίο βήμα με THD+N κάτω από 1%.'
    : 'Σημείο καθαρής λειτουργίας: ' + (v.clean == null ? '–' : num(v.clean, 0) + ' dBFS') + '. ' + (v.agc ? 'Η έξοδος δείχνει συμπίεση πριν από την παραμόρφωση, πιθανό AGC ή περιοριστής.' : 'Δεν φαίνεται συμπίεση.');
}
renderSheet(); renderCurve();
$('csv').onclick = () => {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const lines = [['Πομπός', 'Στοιχείο', 'Τιμή'].map(q).join(';')];
  [0, 1].forEach(t => ITEMS.forEach(([k, l]) => lines.push([t + 1, l, sheets[t][k] ?? ''].map(q).join(';'))));
  lines.push('', ['Πομπός', 'Στάθμη (dBFS)', 'Έξοδος (dBFS)', 'Έξοδος (dBV)', 'THD+N (%)'].map(q).join(';'));
  [0, 1].forEach(t => LEVELS.forEach((L, i) => { const r = curves[t][i]; if (r) lines.push([t + 1, L, num(r.out), r.dbv == null ? '' : num(r.dbv), r.thd == null ? '' : num(r.thd, 2)].map(q).join(';')); }));
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ihos_D220_measurements_' + new Date().toLocaleDateString('sv') + '.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

// ---------- noise gate ----------
const DEF = { low: { thr: 6, hold: 600, rel: 80 }, mid: { thr: 10, hold: 450, rel: 80 }, high: { thr: 15, hold: 300, rel: 80 } };
let pre = store.get('presets', structuredClone(DEF)), cur = store.get('preset', 'mid'), gOn = true;
const gate = { node: null, src: null, mic: null, el: null, mon: null, hist: [] };
function renderPre() {
  document.querySelectorAll('#gPre button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === cur));
  $('pThr').value = pre[cur].thr; $('pHold').value = pre[cur].hold; $('pRel').value = pre[cur].rel;
  $('gA').setAttribute('aria-pressed', !gOn); $('gB').setAttribute('aria-pressed', gOn);
}
const sendPre = () => { gate.node?.port.postMessage({ ...pre[cur], on: gOn }); store.set('presets', pre); store.set('preset', cur); };
document.querySelectorAll('#gPre button').forEach(b => b.onclick = () => { cur = b.dataset.p; renderPre(); sendPre(); });
['pThr', 'pHold', 'pRel'].forEach(id => $(id).oninput = () => { pre[cur] = { thr: +$('pThr').value || 0, hold: +$('pHold').value || 0, rel: Math.max(10, +$('pRel').value || 80) }; sendPre(); });
$('pReset').onclick = () => { pre = structuredClone(DEF); renderPre(); sendPre(); };
$('pCopy').onclick = async () => { try { await navigator.clipboard.writeText(JSON.stringify(pre, null, 2)); $('pInfo').textContent = 'Οι τιμές αντιγράφηκαν.'; } catch (e) { $('pInfo').textContent = JSON.stringify(pre); } };
$('gA').onclick = () => { gOn = false; renderPre(); sendPre(); };
$('gB').onclick = () => { gOn = true; renderPre(); sendPre(); };
renderPre();

async function gateNode() {
  await audio();
  if (gate.node) return gate.node;
  await ctx.audioWorklet.addModule('gate-worklet.js');
  gate.node = new AudioWorkletNode(ctx, 'ihos-gate', { outputChannelCount: [2], processorOptions: { ...pre[cur], on: gOn } });
  gate.mon = ctx.createGain(); gate.mon.gain.value = 0;
  gate.node.connect(gate.mon).connect(ctx.destination);
  gate.node.port.onmessage = e => gMeter(e.data);
  return gate.node;
}
function setSource(node, audible) {
  gate.src?.disconnect(); gate.src = node; node.connect(gate.node);
  gate.mon.gain.value = audible ? 1 : 0; gate.node.port.postMessage({ reset: true });
}
$('gMic').onclick = async () => {
  if (gate.mic) { gate.mic.getTracks().forEach(t => t.stop()); gate.mic = null; gate.src?.disconnect(); gate.src = null; $('gMic').textContent = 'Μικρόφωνο'; return; }
  try {
    await gateNode(); gate.el?.pause(); $('gPlay').textContent = 'Αναπαραγωγή';
    gate.mic = await getInput();
    setSource(ctx.createMediaStreamSource(gate.mic), $('gMon').checked);
    $('gMic').textContent = 'Διακοπή μικροφώνου'; status('Το μικρόφωνο τροφοδοτεί το gate.');
  } catch (e) { status('Το μικρόφωνο δεν άνοιξε: ' + e.message); }
};
$('gMon').onchange = () => { if (gate.mic && gate.mon) gate.mon.gain.value = $('gMon').checked ? 1 : 0; };
let elSrc = null;
$('gFile').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  gate.el?.pause(); gate.el = new Audio(URL.createObjectURL(f)); gate.el.loop = true; elSrc = null;
  $('gPlay').disabled = false; $('gPlay').textContent = 'Αναπαραγωγή';
};
$('gPlay').onclick = async () => {
  await gateNode();
  if (!gate.el.paused) { gate.el.pause(); $('gPlay').textContent = 'Αναπαραγωγή'; return; }
  if (gate.mic) $('gMic').click();
  if (!elSrc) elSrc = ctx.createMediaElementSource(gate.el);
  setSource(elSrc, true); await gate.el.play(); $('gPlay').textContent = 'Παύση';
};

// record before and after
let recs = null;
$('gRec').onclick = async () => {
  if (recs) { recs.forEach(r => r.stop()); return; }
  if (!gate.src) return status('Ξεκίνα πρώτα μικρόφωνο ή αναπαραγωγή.');
  const pick = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(t => window.MediaRecorder?.isTypeSupported?.(t));
  if (!pick) return status('Ο browser δεν υποστηρίζει ηχογράφηση.');
  const dIn = ctx.createMediaStreamDestination(), dOut = ctx.createMediaStreamDestination();
  gate.src.connect(dIn); gate.node.connect(dOut);
  const ext = pick.includes('mp4') ? 'm4a' : 'webm', stamp = new Date().toLocaleTimeString('el').replace(/:/g, '');
  const mk = (stream, name) => { const r = new MediaRecorder(stream, { mimeType: pick }), parts = []; r.ondataavailable = e => parts.push(e.data);
    r.onstop = () => { const url = URL.createObjectURL(new Blob(parts, { type: pick })); const w = document.createElement('span'); w.className = 'row';
      w.innerHTML = `<audio controls src="${url}"></audio><a href="${url}" download="${name}_${cur}_${stamp}.${ext}">${name === 'before' ? 'Πριν' : 'Μετά'} (${cur})</a>`; $('gTakes').prepend(w); }; r.start(); return r; };
  recs = [mk(dIn.stream, 'before'), mk(dOut.stream, 'after')];
  recs[1].addEventListener('stop', () => { gate.src?.disconnect(dIn); gate.node.disconnect(dOut); recs = null; $('gRec').textContent = 'Ηχογράφηση πριν και μετά'; $('gRecInfo').textContent = 'Η ηχογράφηση ολοκληρώθηκε.'; });
  $('gRec').textContent = 'Τέλος ηχογράφησης'; $('gRecInfo').textContent = 'Ηχογραφεί…';
};

function gMeter(d) {
  gate.hist.push(d); if (gate.hist.length > 1000) gate.hist.shift();
  $('gFloor').textContent = num(d.floor) + ' dB'; $('gThr').textContent = num(d.thr) + ' dB';
  $('gOpen').textContent = Math.round(d.openPct * 100) + '%'; $('gCnt').textContent = d.opens;
}
const cv = $('gCv'), g2 = cv.getContext('2d');
const draw = () => {
  if (!$('tab-gate').hidden) {
    const w = cv.clientWidth, h = cv.clientHeight, r = devicePixelRatio || 1;
    if (cv.width !== Math.round(w * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    g2.setTransform(r, 0, 0, r, 0, 0); g2.clearRect(0, 0, w, h);
    const y = v => h - 8 - Math.max(0, Math.min(1, (v + 80) / 80)) * (h - 16), H = gate.hist, dx = w / 1000, off = 1000 - H.length;
    g2.fillStyle = '#2f6b52'; H.forEach((d, i) => { if (d.open && gOn) g2.fillRect((off + i) * dx, 0, dx + .6, h); });
    g2.strokeStyle = 'rgba(255,255,255,.08)'; g2.fillStyle = 'rgba(255,255,255,.45)'; g2.font = '12px Inter,sans-serif';
    [-20, -40, -60].forEach(v => { g2.beginPath(); g2.moveTo(0, y(v)); g2.lineTo(w, y(v)); g2.stroke(); g2.fillText(num(v, 0) + ' dB', 6, y(v) - 4); });
    const line = (k, c) => { g2.strokeStyle = c; g2.lineWidth = 1.6; g2.beginPath(); H.forEach((d, i) => { const X = (off + i) * dx, Y = y(d[k]); i ? g2.lineTo(X, Y) : g2.moveTo(X, Y); }); g2.stroke(); };
    if (H.length > 1) { line('floor', '#e0a21b'); line('thr', '#fff'); line('lvl', '#58c495'); }
    else { g2.fillStyle = 'rgba(255,255,255,.6)'; g2.font = '15px Inter,sans-serif'; g2.fillText('Ξεκίνα μικρόφωνο ή αναπαραγωγή', 16, h / 2); }
  }
  requestAnimationFrame(draw);
};
requestAnimationFrame(draw);

if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) status('Το μικρόφωνο και η είσοδος δουλεύουν μόνο όταν η εφαρμογή φιλοξενείται με https ή ανοίγει από localhost.');
}
