// ihos audio lab v1.1.0: tone generator, level/THD+N meter with record sheet, noise gate tests
{
const APP_VERSION = '1.1.0';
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
const tabs = ['gate', 'gen', 'meter'];
function showTab(t) {
  if (!tabs.includes(t)) t = 'gate';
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
  const d = ctx.destination;
  if (d.maxChannelCount >= 2) { d.channelCount = 2; d.channelCountMode = 'explicit'; d.channelInterpretation = 'discrete'; }
  $('monoWarn').hidden = d.maxChannelCount >= 2;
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
  if (typeof mirrorDevices === 'function') mirrorDevices();
}
listDevices(); navigator.mediaDevices?.addEventListener?.('devicechange', listDevices);
$('devAllow').onclick = async () => {
  try { const st = await navigator.mediaDevices.getUserMedia({ audio: true }); st.getTracks().forEach(t => t.stop()); await listDevices();
    const n = $('inDev').options.length - 1, m = $('outDev').options.length - 1;
    status('Βρέθηκαν ' + n + ' είσοδοι και ' + m + ' έξοδοι. Αν λείπει μια συσκευή USB, έλεγξε ότι είναι συνδεδεμένη και πάτα ξανά.');
  } catch (e) { status('Δεν δόθηκε άδεια πρόσβασης: ' + e.message); }
};
$('outDev').onchange = async () => { if (ctx?.setSinkId) { try { await ctx.setSinkId($('outDev').value); await audio(); status('Η έξοδος άλλαξε.'); } catch (e) { status('Η έξοδος δεν άλλαξε: ' + e.message); } } };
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
segPick($('chSeg'), 'c', v => { gen.ch = v; route(); });
function route() {
  if (!gen.gL) return;
  const t = ctx.currentTime;
  gen.gL.gain.setTargetAtTime(gen.ch === 'R' ? 0 : 1, t, 0.005);
  gen.gR.gain.setTargetAtTime(gen.ch === 'L' ? 0 : 1, t, 0.005);
}
segPick($('durSeg'), 'd', v => { gen.dur = +v; });
function setLvl(v) { gen.lvl = +v; $('lvl').value = v; $('lvlTxt').textContent = num(gen.lvl, 0) + ' dBFS'; if (gen.g && !gen.step) gen.g.gain.setTargetAtTime(10 ** (gen.lvl / 20), ctx.currentTime, 0.01); }
$('lvl').oninput = e => setLvl(e.target.value);
document.querySelectorAll('.q').forEach(b => b.onclick = () => setLvl(b.dataset.l));
function retune() { if (gen.osc) gen.osc.frequency.setTargetAtTime(gen.f, ctx.currentTime, 0.005); }

function chain() {
  const osc = ctx.createOscillator(); osc.frequency.value = gen.f;
  const g = ctx.createGain(); g.gain.value = 0;
  const m = ctx.createChannelMerger(2), gL = ctx.createGain(), gR = ctx.createGain();
  osc.connect(g); g.connect(gL); g.connect(gR);
  gL.connect(m, 0, 0); gR.connect(m, 0, 1);
  m.connect(ctx.destination);
  osc.start();
  gen.osc = osc; gen.g = g; gen.m = m; gen.gL = gL; gen.gR = gR;
  route();
}
function genKill() {
  clearTimeout(gen.timer); cancelAnimationFrame(gen.raf);
  if (gen.osc) {
    const t = ctx.currentTime; gen.g.gain.cancelScheduledValues(t); gen.g.gain.setTargetAtTime(0, t, 0.01);
    const o = gen.osc, m = gen.m; setTimeout(() => { try { o.stop(); m.disconnect(); } catch (e) {} }, 120);
  }
  gen.osc = gen.g = gen.gL = gen.gR = gen.step = null;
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
  if (r.dbfs < -75) { r.thd = null; r.f0 = null; }
  meter.last = r; meter.hist.push(r); while (meter.hist.length && r.t - meter.hist[0].t > 10000) meter.hist.shift();
  $('mDbfs').textContent = num(r.dbfs) + ' dBFS';
  $('mDbv').textContent = 'RMS ' + num(r.dbrms) + ' dBFS';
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

// ---------- spectrum analyser ----------
const sp = { frozen: false, hold: null, smooth: null, peakF: null };
const spc = $('spec'), sx = spc.getContext('2d');
$('spFreeze').onclick = () => { sp.frozen = !sp.frozen; $('spFreeze').textContent = sp.frozen ? 'Συνέχεια' : 'Πάγωμα'; };
$('spReset').onclick = () => { sp.hold = null; };
function spDraw() {
  requestAnimationFrame(spDraw);
  if ($('tab-meter').hidden) return;
  const w = spc.clientWidth, h = spc.clientHeight, r = devicePixelRatio || 1;
  if (spc.width !== Math.round(w * r)) { spc.width = Math.round(w * r); spc.height = Math.round(h * r); }
  sx.setTransform(r, 0, 0, r, 0, 0); sx.clearRect(0, 0, w, h);
  const L = 34, B = 22, pw = w - L - 6, ph = h - B - 8, fmin = 20, fmax = 20000, dmin = -130, dmax = 0;
  const X = f => L + Math.log(f / fmin) / Math.log(fmax / fmin) * pw, Y = d => 8 + (1 - (Math.max(dmin, Math.min(dmax, d)) - dmin) / (dmax - dmin)) * ph;
  sx.fillStyle = 'rgba(88,196,149,.10)'; sx.fillRect(X(300), 8, X(3400) - X(300), ph);
  sx.font = '11px Inter,sans-serif'; sx.strokeStyle = 'rgba(255,255,255,.08)'; sx.fillStyle = 'rgba(255,255,255,.5)';
  [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].forEach(f => { sx.beginPath(); sx.moveTo(X(f), 8); sx.lineTo(X(f), 8 + ph); sx.stroke(); const t = f >= 1000 ? f / 1000 + 'k' : String(f); const tw = sx.measureText(t).width; sx.fillText(t, Math.min(w - tw - 2, X(f) - tw / 2), h - 6); });
  [-20, -40, -60, -80, -100, -120].forEach(d => { sx.beginPath(); sx.moveTo(L, Y(d)); sx.lineTo(L + pw, Y(d)); sx.stroke(); sx.fillText(num(d, 0), 2, Y(d) + 4); });
  if (!meter.on) { sx.fillStyle = 'rgba(255,255,255,.6)'; sx.font = '15px Inter,sans-serif'; sx.fillText('Ξεκίνα τον μετρητή για να δεις το φάσμα', L + 12, h / 2); return; }
  const n = meter.an.frequencyBinCount, bin = ctx.sampleRate / meter.an.fftSize;
  if (!sp.frozen) {
    const fd = new Float32Array(n); meter.an.getFloatFrequencyData(fd);
    if (!sp.smooth || sp.smooth.length !== n) sp.smooth = Float32Array.from(fd);
    let pk = Math.ceil(fmin / bin);
    for (let k = 1; k < n; k++) { const v = isFinite(fd[k]) ? fd[k] : dmin; sp.smooth[k] = v > sp.smooth[k] ? v : sp.smooth[k] * 0.8 + v * 0.2; if (k * bin > fmin && sp.smooth[k] > sp.smooth[pk]) pk = k; }
    if ($('spHold').checked) { if (!sp.hold || sp.hold.length !== n) sp.hold = Float32Array.from(sp.smooth); for (let k = 0; k < n; k++) if (sp.smooth[k] > sp.hold[k]) sp.hold[k] = sp.smooth[k]; }
    sp.peakF = pk * bin; sp.peakD = sp.smooth[pk];
  }
  const curve = (arr, col, fill) => {
    sx.beginPath(); let started = false, lastX = -1;
    for (let k = 1; k < n; k++) { const f = k * bin; if (f < fmin || f > fmax) continue; const x = X(f);
      if (x - lastX < 0.7 && k < n - 1) { continue; } lastX = x;
      const y = Y(arr[k]); started ? sx.lineTo(x, y) : (sx.moveTo(x, y), started = true); }
    if (fill) { sx.lineTo(L + pw, 8 + ph); sx.lineTo(L, 8 + ph); sx.closePath(); sx.fillStyle = fill; sx.fill(); }
    else { sx.strokeStyle = col; sx.lineWidth = 1.3; sx.stroke(); }
  };
  if ($('spHold').checked && sp.hold) curve(sp.hold, '#e0a21b');
  curve(sp.smooth, null, 'rgba(88,196,149,.25)'); curve(sp.smooth, '#58c495');
  if (sp.peakF) $('spInfo').textContent = 'Μέγιστο: ' + Math.round(sp.peakF) + ' Hz, ' + num(sp.peakD) + ' dB' + (sp.frozen ? ' (παγωμένο)' : '');
}
requestAnimationFrame(spDraw);

// ---------- record sheet ----------
const ITEMS = [
  ['serial', 'Σειριακός αριθμός και firmware D220T', 'text'],
  ['phone', 'Κινητό, βήμα έντασης πολυμέσων', 'text'],
  ['mid', 'Μέση θέση έντασης D220T και D220R', 'text'],
  ['gain', 'Κάρτα ήχου, θέση κέρδους εισόδου', 'text'],
  ['a_peak', 'Α. Κορυφές φωνής ihos στο 100% (dB)', 'max10'],
  ['a_unl', 'Α. Έξοδος dongle χωρίς φορτίο (dB)', 'cur'],
  ['a_load', 'Α. Έξοδος dongle με τον πομπό (dB)', 'cur'],
  ['b_mid', 'Β. Σημείο καθαρής λειτουργίας, πομπός στη μέση (dBFS)', 'curve'],
  ['b_max', 'Β. Σημείο καθαρής λειτουργίας, πομπός στο μέγιστο (dBFS)', 'curve'],
  ['b_agc', 'Β. Ένδειξη AGC ή περιοριστή (ναι ή όχι)', 'agc'],
  ['target', 'Στόχος: μέση στάθμη φωνής (dBFS)', 'target'],
  ['c_side', 'Γ. Sidetone κλειστό, επιστροφή (dB)', 'cur'],
  ['d_tone', 'Δ. Ερώτηση, τόνος 1 kHz (dB)', 'cur'],
  ['d_peak', 'Δ. Ερώτηση, κορυφές ομιλίας (dB)', 'max10'],
  ['ihos_mean', 'Μέση στάθμη ihos στον δέκτη (dB)', 'avg10'],
];
const LBL = { cur: 'Από τον μετρητή', max10: 'Μέγιστο 10 s', avg10: 'Μέσος όρος 10 s', curve: 'Από την καμπύλη', target: 'Από την καμπύλη', agc: 'Από την καμπύλη' };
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
  const h = meter.hist;
  if (t === 'cur') { if (!meter.last) return status('Ο μετρητής δεν τρέχει.'); v = num(meter.last.dbfs); }
  if (t === 'max10' || t === 'avg10') {
    if (!h.length) return status('Χρειάζονται μετρήσεις των τελευταίων 10 δευτερολέπτων.');
    v = t === 'max10' ? num(Math.max(...h.map(r => r.dbfs))) : num(10 * Math.log10(h.reduce((a, r) => a + 10 ** (r.dbfs / 10), 0) / h.length));
  }
  if (t === 'curve' || t === 'agc' || t === 'target') { const a = curveVerdict(); if (!a) return status('Ο πίνακας της μέτρησης Β είναι κενός.'); v = t === 'agc' ? (a.agc ? 'ναι' : 'όχι') : (a.clean == null ? '' : num(t === 'target' ? a.clean - 18 : a.clean, 0)); }
  sheets[tx()][k] = v; store.set('sheets', sheets); renderSheet();
});
$('txSel').onchange = () => { renderSheet(); renderCurve(); };
$('sheetClear').onclick = () => { sheets[tx()] = {}; curves[tx()] = []; store.set('sheets', sheets); store.set('curves', curves); renderSheet(); renderCurve(); status('Νέο φύλλο για τον ' + (tx() + 1) + 'ο πομπό.'); };

function capture(i) {
  if (!meter.last) return status('Ο μετρητής δεν τρέχει.');
  const r = meter.last; curves[tx()][i] = { out: r.dbfs, thd: r.thd };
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
  $('curve').innerHTML = LEVELS.map((L, i) => { const r = c[i], p = c[i - 1]; return `<tr><td>${num(L, 0)}</td><td>${r ? num(r.out) : ''}</td><td>${r && p ? num(r.out - p.out) : ''}</td><td>${r && r.thd != null ? num(r.thd, 2) : ''}</td><td>${rowState(r, p)}</td></tr>`; }).join('');
  const v = curveVerdict();
  $('curveVerdict').textContent = !v ? 'Στη γραμμική περιοχή η έξοδος ανεβαίνει 3 dB σε κάθε βήμα. Σημείο καθαρής λειτουργίας: το τελευταίο βήμα με THD+N κάτω από 1%.'
    : 'Σημείο καθαρής λειτουργίας: ' + (v.clean == null ? '–' : num(v.clean, 0) + ' dBFS. Στόχος φωνής ihos: μέση στάθμη ' + num(v.clean - 18, 0) + ' dBFS, κορυφές ' + num(v.clean - 6, 0) + ' dBFS') + '. ' + (v.agc ? 'Η έξοδος δείχνει συμπίεση πριν από την παραμόρφωση, πιθανό AGC ή περιοριστής.' : 'Δεν φαίνεται συμπίεση.');
}
renderSheet(); renderCurve();
$('csv').onclick = () => {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const lines = [['Πομπός', 'Στοιχείο', 'Τιμή'].map(q).join(';')];
  [0, 1].forEach(t => ITEMS.forEach(([k, l]) => lines.push([t + 1, l, sheets[t][k] ?? ''].map(q).join(';'))));
  lines.push('', ['Πομπός', 'Στάθμη (dBFS)', 'Έξοδος (dBFS κάρτας)', 'THD+N (%)'].map(q).join(';'));
  [0, 1].forEach(t => LEVELS.forEach((L, i) => { const r = curves[t][i]; if (r) lines.push([t + 1, L, num(r.out), r.thd == null ? '' : num(r.thd, 2)].map(q).join(';')); }));
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ihos_D220_measurements_' + new Date().toLocaleDateString('sv') + '.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

// ---------- noise gate test page ----------
const numE = (v, d = 1) => (v == null || !isFinite(v)) ? '–' : v.toFixed(d).replace('-', '−');
const DEF = { low: { thr: 6, hold: 600, att: 2, rel: 80, range: 60 }, mid: { thr: 10, hold: 450, att: 2, rel: 80, range: 60 }, high: { thr: 15, hold: 300, att: 2, rel: 80, range: 60 } };
const PK = ['thr', 'hold', 'att', 'rel', 'range'];
let pre = store.get('presets', {}); for (const k in DEF) pre[k] = { ...DEF[k], ...(pre[k] || {}) };
let cur = store.get('preset', 'mid'), gOn = true, trim = store.get('trim', 0);
const gate = { node: null, src: null, mic: null, el: null, elSrc: null, mon: null, hist: [], last: null };
const PNAME = { low: 'Low', mid: 'Mid', high: 'High' };
$('verTag').textContent = 'v' + APP_VERSION; $('verHead').textContent = 'v' + APP_VERSION;

function renderPre() {
  document.querySelectorAll('#gPre button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === cur));
  $('pThr').value = pre[cur].thr; $('pHold').value = pre[cur].hold; $('pAtt').value = pre[cur].att; $('pRel').value = pre[cur].rel; $('pRange').value = pre[cur].range; $('pTrim').value = trim;
  document.querySelectorAll('#gMode button').forEach(b => b.setAttribute('aria-pressed', (b.dataset.m === 'on') === gOn));
  $('gPreTag').textContent = PNAME[cur]; renderRes();
}
const sendPre = () => { gate.node?.port.postMessage({ ...pre[cur], trim, on: gOn }); store.set('presets', pre); store.set('preset', cur); store.set('trim', trim); };
document.querySelectorAll('#gPre button').forEach(b => b.onclick = () => { cur = b.dataset.p; renderPre(); sendPre(); });
['pThr', 'pHold', 'pAtt', 'pRel', 'pRange'].forEach(id => $(id).oninput = () => {
  pre[cur] = { thr: +$('pThr').value || 0, hold: +$('pHold').value || 0, att: Math.max(0.5, +$('pAtt').value || 2), rel: Math.max(10, +$('pRel').value || 80), range: Math.max(6, +$('pRange').value || 60) }; sendPre(); });
$('pTrim').oninput = () => { trim = Math.max(-24, Math.min(12, +$('pTrim').value || 0)); sendPre(); };
$('pReset').onclick = () => { pre = structuredClone(DEF); renderPre(); sendPre(); $('pInfo').textContent = 'Presets reset to defaults. Output trim kept.'; };
$('pCopy').onclick = async () => { const t = JSON.stringify({ version: APP_VERSION, outputTrimDb: trim, presets: pre }, null, 2);
  try { await navigator.clipboard.writeText(t); $('pInfo').textContent = 'Values copied to the clipboard.'; } catch (e) { $('pInfo').textContent = t; } };
document.querySelectorAll('#gMode button').forEach(b => b.onclick = () => { gOn = b.dataset.m === 'on'; renderPre(); sendPre(); });

async function gateNode() {
  await audio();
  if (gate.node) return gate.node;
  await ctx.audioWorklet.addModule('gate-worklet.js?v=' + APP_VERSION);
  gate.node = new AudioWorkletNode(ctx, 'ihos-gate', { outputChannelCount: [2], processorOptions: { ...pre[cur], trim, on: gOn } });
  gate.mon = ctx.createGain(); gate.mon.gain.value = 0;
  gate.node.connect(gate.mon).connect(ctx.destination);
  gate.node.port.onmessage = e => gMeter(e.data);
  return gate.node;
}
const applySend = () => { if (gate.mon) gate.mon.gain.value = $('gSend').checked && gate.src ? 1 : 0; };
$('gSend').onchange = applySend;
function setSource(node) {
  gate.src?.disconnect(); gate.src = node; if (node) node.connect(gate.node);
  gate.node.port.postMessage({ reset: true }); applySend();
}
function stopLive() { if (gate.mic) { gate.mic.getTracks().forEach(t => t.stop()); gate.mic = null; } }
function stopAll() {
  stopLive(); gate.el?.pause(); if (gate.node) setSource(null);
  $('gStart').textContent = 'Start input'; $('gPlay').textContent = 'Play'; $('gState').textContent = 'IDLE'; $('gState').className = 'state';
}
async function startLive() {
  await gateNode(); gate.el?.pause(); $('gPlay').textContent = 'Play';
  stopLive(); gate.mic = await getInput();
  setSource(ctx.createMediaStreamSource(gate.mic));
  $('gStart').textContent = 'Stop input';
  const lbl = gate.mic.getAudioTracks()[0]?.label || 'default input';
  status('Live input running: ' + lbl + '.');
}
$('gStart').onclick = async () => {
  if (gate.src) return stopAll();
  try { await startLive(); } catch (e) { status('The input did not open: ' + e.message); }
};
document.querySelectorAll('#gSrc button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#gSrc button').forEach(x => x.setAttribute('aria-pressed', x === b));
  const f = b.dataset.s === 'file'; $('gFileWrap').hidden = !f; $('gStart').hidden = f; stopAll();
});
$('gFile').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  gate.el?.pause(); gate.el = new Audio(URL.createObjectURL(f)); gate.el.loop = true; gate.elSrc = null;
  $('gPlay').disabled = false; $('gPlay').textContent = 'Play';
};
$('gPlay').onclick = async () => {
  await gateNode();
  if (!gate.el.paused) return stopAll();
  stopLive();
  if (!gate.elSrc) gate.elSrc = ctx.createMediaElementSource(gate.el);
  setSource(gate.elSrc); await gate.el.play(); $('gPlay').textContent = 'Stop';
};

// device selectors in the chain mirror the header ones
function mirrorDevices() {
  [['gIn', 'inDev'], ['gOut', 'outDev']].forEach(([g, h]) => {
    $(g).innerHTML = $(h).innerHTML.replace('Προεπιλογή συστήματος', 'System default'); $(g).value = $(h).value; $(g).disabled = $(h).disabled;
  });
}
$('gIn').onchange = async () => { $('inDev').value = $('gIn').value; $('inDev').onchange(); if (gate.mic) { try { await startLive(); } catch (e) { status('The input did not open: ' + e.message); } } };
$('gOut').onchange = () => { $('outDev').value = $('gOut').value; $('outDev').onchange(); };

function gMeter(d) {
  gate.last = d; gate.hist.push(d); if (gate.hist.length > 1000) gate.hist.shift();
  $('gFloor').textContent = numE(d.floor) + ' dB'; $('gThr').textContent = numE(d.thr) + ' dB';
  $('gLvl').textContent = numE(d.lvl) + ' dB'; $('gOpen').textContent = Math.round(d.openPct * 100) + '%'; $('gCnt').textContent = d.opens;
  const bar = (el, v) => { $(el).style.width = Math.max(0, Math.min(100, (v + 60) / 60 * 100)) + '%'; };
  bar('gInBar', d.inPk); bar('gOutBar', d.outPk + 0);
  const now = performance.now(), hold = (k, v) => { const h = gate[k]; if (!h || v >= h.v || now - h.t > 1000) gate[k] = { v, t: now }; return gate[k].v; };
  const ip = hold('ipk', d.inPk), op = hold('opk', d.outPk);
  $('gInPk').textContent = ip < -100 ? '–' : numE(ip) + ' dBFS'; $('gOutPk').textContent = op < -100 ? '–' : numE(op) + ' dBFS';
  const gr = Math.round(Math.min(0, d.gr)); $('gGr').textContent = gOn && gr < 0 ? numE(gr, 0) + ' dB' : '0 dB';
  const st = $('gState'); if (!gate.src) { st.textContent = 'IDLE'; st.className = 'state'; }
  else if (!gOn) { st.textContent = 'BYPASS'; st.className = 'state byp'; }
  else { st.textContent = d.open ? 'OPEN' : 'CLOSED'; st.className = 'state' + (d.open ? ' open' : ''); }
  if (test) test.feed(d);
}

// ---------- results sheet and timed tests ----------
const ENVS = ['Quiet room', 'City square', 'Coach', 'Museum', 'Next to another group'];
ENVS.forEach((e, i) => { const o = document.createElement('option'); o.value = i; o.textContent = e; $('gEnv').append(o); });
$('gEnv').value = store.get('env', 0); $('gEnv').onchange = () => { store.set('env', +$('gEnv').value); renderRes(); };
let res = store.get('gateRes', {});
const rkey = (e, p) => e + ':' + p;
const COLS = [['floor', 'auto'], ['fopen', 'auto'], ['inpk', 'auto'], ['openp', 'auto'], ['clip', 'num'], ['close', 'num'], ['pass', 'sel'], ['notes', 'txt']];
function renderRes() {
  const sel = rkey(+$('gEnv').value, cur);
  $('gRes').innerHTML = ENVS.map((e, i) => ['low', 'mid', 'high'].map(p => {
    const k = rkey(i, p), r = res[k] || {};
    return `<tr data-k="${k}" class="${k === sel ? 'sel' : ''}"><td>${p === 'low' ? esc(e) : ''}</td><td>${PNAME[p]}</td>` + COLS.map(([c, t]) =>
      t === 'sel' ? `<td><select data-c="${c}"><option value=""></option>${['Pass', 'Fail'].map(v => `<option${r[c] === v ? ' selected' : ''}>${v}</option>`).join('')}</select></td>`
      : `<td><input data-c="${c}" ${t === 'num' ? 'type="number" min="0" style="width:70px"' : t === 'txt' ? 'style="min-width:140px"' : 'style="width:80px"'} value="${esc(r[c])}"></td>`).join('') + '</tr>';
  }).join('')).join('');
}
$('gRes').oninput = $('gRes').onchange = e => { const c = e.target.dataset.c, k = e.target.closest('tr')?.dataset.k; if (!c || !k) return; (res[k] ||= {})[c] = e.target.value; store.set('gateRes', res); };
$('resClear').onclick = () => { if (!confirmClear()) return; res = {}; store.set('gateRes', res); renderRes(); };
let clearArm = 0; function confirmClear() { if (Date.now() - clearArm < 4000) return true; clearArm = Date.now(); $('tInfo').textContent = 'Press New sheet again within 4 s to clear all results.'; return false; }
$('resCsv').onclick = () => {
  const head = ['Environment', 'Preset', 'Noise floor (dB)', 'False opens/min', 'Input peak (dBFS)', 'Open time speech (%)', 'Clipped word starts', 'Mid-sentence closes', 'Result', 'Notes'];
  const rows = [['ihos audio lab v' + APP_VERSION, new Date().toISOString()], ['Output trim (dB)', trim], ...['low', 'mid', 'high'].map(p => ['Preset ' + PNAME[p], ...PK.map(k => k + '=' + pre[p][k])]), [], head];
  ENVS.forEach((e, i) => ['low', 'mid', 'high'].forEach(p => { const r = res[rkey(i, p)] || {}; rows.push([e, PNAME[p], ...COLS.map(([c]) => r[c] ?? '')]); }));
  const csv = '\ufeff' + rows.map(r => r.map(v => '"' + String(v).replace(/−/g, '-').replace(/"/g, '""') + '"').join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'ihos_gate_results_v' + APP_VERSION + '.csv'; a.click();
};

let test = null;
function runTest(kind) {
  if (test) { test.stop(true); return; }
  if (!gate.src) { $('tInfo').textContent = 'Start the input first.'; return; }
  if (!gOn) { $('tInfo').textContent = 'Switch the gate ON before a test.'; return; }
  const btn = $(kind === 'noise' ? 'tNoise' : 'tSpeech'), other = $(kind === 'noise' ? 'tSpeech' : 'tNoise'), label = btn.textContent;
  const env = +$('gEnv').value, p = cur, T = (+new URLSearchParams(location.search).get('t') || 60) * 1000, t0 = performance.now();
  gate.node.port.postMessage({ reset: true });
  let inpk = -120, floors = [], last = null;
  btn.textContent = 'Stop test'; other.disabled = true;
  $('tInfo').textContent = kind === 'noise' ? 'Noise test: play the ambience, nobody speaks near the mic.' : 'Speech test: read the text at normal voice.';
  const iv = setInterval(() => { const f = Math.min(1, (performance.now() - t0) / T); $('tProg').style.width = f * 100 + '%'; if (f >= 1) test.stop(false); }, 200);
  test = {
    feed(d) { last = d; if (d.inPk > inpk) inpk = d.inPk; floors.push(d.floor); },
    stop(aborted) {
      clearInterval(iv); test = null; btn.textContent = label; other.disabled = false; $('tProg').style.width = '0';
      if (aborted || !last) { $('tInfo').textContent = 'Test stopped, nothing saved.'; return; }
      const k = rkey(env, p), r = (res[k] ||= {});
      const mins = (performance.now() - t0) / 60000, fl = floors.slice(Math.floor(floors.length / 2));
      r.floor = numE(fl.reduce((a, b) => a + b, 0) / fl.length);
      if (kind === 'noise') r.fopen = numE(last.opens / mins);
      else { r.openp = Math.round(last.openPct * 100) + '%'; r.inpk = numE(inpk); }
      store.set('gateRes', res); renderRes();
      $('tInfo').textContent = (kind === 'noise' ? 'Noise test saved: ' + r.fopen + ' false opens per minute' : 'Speech test saved: open ' + r.openp) + ' (' + ENVS[env] + ', ' + PNAME[p] + ').';
    }
  };
}
$('tNoise').onclick = () => runTest('noise');
$('tSpeech').onclick = () => runTest('speech');

// ---------- procedure ----------
const PROC = [
  ['Σύνδεση', [
    'Σύνδεσε το headset του ξεναγού (ihos) στην είσοδο της κάρτας ήχου. Ρύθμισε το gain της κάρτας μία φορά και μην το αλλάξεις σε όλη τη δοκιμή.',
    'Σύνδεσε την έξοδο της κάρτας ήχου στην είσοδο μικροφώνου του D220T, με το ίδιο καλώδιο που χρησιμοποιεί το ihos. Πομπός νέος, με sidetone και εσωτερικό μικρόφωνο κλειστά, ένταση στη μέση.',
    'Βάλε τον δέκτη D220R στο ίδιο κανάλι, με ένταση στη μέση. Άκουγε με κλειστά ακουστικά ή από άλλο χώρο, για να μη γυρίσει ο ήχος στο μικρόφωνο.',
    'Στη σελίδα διάλεξε Sound card in και Sound card out την κάρτα ήχου. Αν δεν εμφανίζεται, πάτα «Εμφάνιση όλων των συσκευών» πάνω δεξιά.',
    'Πάτα Start input, άφησε ενεργό το Send to output και έλεγξε ότι ακούγεσαι στον δέκτη.'
  ]],
  ['Στάθμες', [
    'Μίλησε σε κανονική φωνή, στην απόσταση που φοράει το headset ο ξεναγός. Οι κορυφές στο Sound card in πρέπει να είναι μεταξύ −18 και −6 dBFS. Αν όχι, διόρθωσε το gain της κάρτας και σημείωσέ το στις Notes.',
    'Με Bypass, ρύθμισε το Output trim ώστε η στάθμη στον πομπό να αντιστοιχεί στον στόχο του οδηγού D220 (κορυφές φωνής 6 dB κάτω από το σημείο καθαρής λειτουργίας). Το trim μένει ίδιο για όλα τα presets.',
    'Σύγκρινε Bypass και Gate ON στον δέκτη: όταν μιλάς η ένταση πρέπει να είναι ίδια. Η διαφορά ακούγεται μόνο στις παύσεις.'
  ]],
  ['Gate', [
    'Διάλεξε περιβάλλον στο Results και preset Mid. Μείνε σιωπηλός 5 δευτερόλεπτα: το Noise floor σταθεροποιείται και το gate δείχνει CLOSED.',
    'Παίξε την ηχογράφηση του περιβάλλοντος από ηχείο σε απόσταση ενός μέτρου από το μικρόφωνο, χωρίς ομιλία. Πάτα Run 60 s noise test. Η σελίδα γράφει τα false opens ανά λεπτό.',
    'Με τον θόρυβο να παίζει, πάτα Run 60 s speech test και διάβασε το κείμενο δοκιμής σε κανονική φωνή, με φυσικές παύσεις. Ο δεύτερος της ομάδας ακούει στον δέκτη.',
    'Ο ακροατής μετρά τις κομμένες αρχές λέξεων και τα κλεισίματα μέσα σε πρόταση και τα γράφει στη γραμμή. Δοκίμασε και χαμηλόφωνη ομιλία για 10 δευτερόλεπτα.',
    'Επανάλαβε τα βήματα 10 έως 12 με Low και με High.',
    'Για κάθε preset πάτα Record before / after για 30 δευτερόλεπτα ομιλίας πάνω στον θόρυβο και κατέβασε τα δύο αρχεία.',
    'Επανάλαβε για κάθε περιβάλλον. Συμπλήρωσε Result (Pass ή Fail) με βάση τα κριτήρια κάτω από τον πίνακα.'
  ]],
  ['Παράδοση', [
    'Αν άλλαξες τιμές, πάτα Copy values και επικόλλησέ τες στις σημειώσεις της δοκιμής, μαζί με την έκδοση της σελίδας.',
    'Πάτα Export CSV και στείλε το αρχείο μαζί με τις ηχογραφήσεις στην ομάδα ανάπτυξης.'
  ]]
];
let ticks = store.get('procTicks', {});
function renderProc() {
  let n = 0;
  $('procList').innerHTML = PROC.map(([ph, steps]) => `<div class="phase">${ph}</div><ol class="proc" start="${n + 1}" style="counter-reset:s ${n}">` +
    steps.map(t => { const i = n++; return `<li class="${ticks[i] ? 'done' : ''}"><input type="checkbox" data-i="${i}" ${ticks[i] ? 'checked' : ''} aria-label="Βήμα ${i + 1}"><span>${esc(t)}</span></li>`; }).join('') + '</ol>').join('');
}
$('procList').onchange = e => { const i = e.target.dataset.i; if (i == null) return; ticks[i] = e.target.checked; store.set('procTicks', ticks); e.target.closest('li').classList.toggle('done', e.target.checked); };
$('procReset').onclick = () => { ticks = {}; store.set('procTicks', ticks); renderProc(); };
renderProc(); renderPre();

// ---------- recordings ----------
let recs = null;
$('gRec').onclick = async () => {
  if (recs) { recs.forEach(r => r.stop()); return; }
  if (!gate.src) return ($('gRecInfo').textContent = 'Start the input first.');
  const pick = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(t => window.MediaRecorder?.isTypeSupported?.(t));
  if (!pick) return ($('gRecInfo').textContent = 'This browser cannot record.');
  const dIn = ctx.createMediaStreamDestination(), dOut = ctx.createMediaStreamDestination();
  gate.src.connect(dIn); gate.node.connect(dOut);
  const ext = pick.includes('mp4') ? 'm4a' : 'webm', now = new Date(), stamp = now.toTimeString().slice(0, 8).replace(/:/g, '');
  const envName = ENVS[+$('gEnv').value], slug = envName.toLowerCase().replace(/\s+/g, '-'), pn = cur, mode = gOn ? 'on' : 'bypass';
  const take = document.createElement('div'); take.className = 'take'; take.urls = [];
  take.innerHTML = `<div class="row"><b>${esc(envName)} · ${PNAME[pn]} · ${now.toTimeString().slice(0, 8)}</b><button class="del">Delete</button></div><div class="row files"></div>`;
  take.querySelector('.del').onclick = () => delTake(take);
  $('gTakes').prepend(take); $('gDelAll').hidden = false;
  const mk = (stream, name) => { const r = new MediaRecorder(stream, { mimeType: pick }), parts = []; r.ondataavailable = e => parts.push(e.data);
    r.onstop = () => { const url = URL.createObjectURL(new Blob(parts, { type: pick })); take.urls.push(url); const w = document.createElement('span'); w.className = 'row';
      w.innerHTML = `<span style="min-width:50px">${name === 'before' ? 'Before' : 'After'}</span><audio controls src="${url}"></audio><a href="${url}" download="ihos_gate_${slug}_${pn}_${name}_${stamp}.${ext}">Download</a>`;
      take.querySelector('.files').append(w); }; r.start(); return r; };
  recs = [mk(dIn.stream, 'before'), mk(dOut.stream, 'after')];
  recs[1].addEventListener('stop', () => { try { gate.src?.disconnect(dIn); } catch (e) {} try { gate.node.disconnect(dOut); } catch (e) {} recs = null; $('gRec').textContent = 'Record before / after'; $('gRecInfo').textContent = 'Recording saved below, in Results.'; });
  $('gRec').textContent = 'Stop recording'; $('gRecInfo').textContent = 'Recording ' + (mode === 'bypass' ? '(gate bypassed)' : '') + '…';
};
function delTake(t) {
  t.querySelectorAll('audio').forEach(a => a.pause());
  t.urls.forEach(u => URL.revokeObjectURL(u)); t.remove();
  if (!$('gTakes').children.length) $('gDelAll').hidden = true;
}
$('gDelAll').onclick = () => { [...$('gTakes').children].forEach(t => { if (!(recs && t === $('gTakes').firstElementChild)) delTake(t); }); };

// ---------- gate scope: time view and response curve ----------
const cv = $('gCv'), g2 = cv.getContext('2d'), tf = $('gTf'), g3 = tf.getContext('2d');
const LO = -90;
function fit(c, x) { const w = c.clientWidth, h = c.clientHeight, r = devicePixelRatio || 1; if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); } x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, w, h); return [w, h]; }
const outOf = d => d.lvl + (gOn ? d.gr : 0) + trim;
function drawScope() {
  const [w, h] = fit(cv, g2), H = gate.hist, N = 1000, dx = (w - 44) / N, off = N - H.length, x0 = 44;
  const y = v => 10 + (1 - Math.max(0, Math.min(1, (v - LO) / -LO))) * (h - 20);
  g2.fillStyle = '#0a120e'; g2.fillRect(0, 0, w, h);
  g2.fillStyle = '#1f4a38'; H.forEach((d, i) => { if (d.open && gOn) g2.fillRect(x0 + (off + i) * dx, 0, dx + .6, h); });
  g2.strokeStyle = 'rgba(255,255,255,.09)'; g2.fillStyle = 'rgba(255,255,255,.5)'; g2.font = '12px Inter,sans-serif'; g2.textAlign = 'right';
  for (let v = 0; v >= LO; v -= 15) { g2.beginPath(); g2.moveTo(x0, y(v)); g2.lineTo(w, y(v)); g2.stroke(); g2.fillText(v === 0 ? '0 dB' : '−' + -v, x0 - 6, y(v) + 4); }
  g2.textAlign = 'left';
  if (H.length < 2) { g2.fillStyle = 'rgba(255,255,255,.65)'; g2.font = '15px Inter,sans-serif'; g2.fillText('Press Start input', x0 + 16, h / 2); return; }
  const line = (f, c, lw, dash) => { g2.strokeStyle = c; g2.lineWidth = lw; g2.setLineDash(dash || []); g2.beginPath(); H.forEach((d, i) => { const X = x0 + (off + i) * dx, Y = y(f(d)); i ? g2.lineTo(X, Y) : g2.moveTo(X, Y); }); g2.stroke(); g2.setLineDash([]); };
  line(d => d.floor, '#e0a21b', 1.4); line(d => d.thr, '#ffffff', 1.4, [6, 4]);
  line(d => d.lvl, '#7c8a83', 1.6); line(outOf, '#58c495', 2);
  if (!gOn) { g2.fillStyle = '#e0a21b'; g2.font = '600 14px Inter,sans-serif'; g2.fillText('BYPASS', x0 + 10, 24); }
}
function drawTf() {
  const [w, h] = fit(tf, g3), p = 34, S = Math.min(w, h) - p - 10, X0 = p, Y0 = 10;
  const X = v => X0 + (Math.max(LO, Math.min(0, v)) - LO) / -LO * S, Y = v => Y0 + (1 - (Math.max(LO, Math.min(0, v)) - LO) / -LO) * S;
  g3.fillStyle = '#0a120e'; g3.fillRect(0, 0, w, h);
  g3.strokeStyle = 'rgba(255,255,255,.09)'; g3.fillStyle = 'rgba(255,255,255,.5)'; g3.font = '11px Inter,sans-serif';
  for (let v = 0; v >= LO; v -= 30) { g3.beginPath(); g3.moveTo(X(v), Y0); g3.lineTo(X(v), Y0 + S); g3.moveTo(X0, Y(v)); g3.lineTo(X0 + S, Y(v)); g3.stroke();
    g3.textAlign = 'right'; g3.fillText(v ? '−' + -v : '0', X0 - 4, Y(v) + 4); g3.textAlign = 'center'; g3.fillText(v ? '−' + -v : '0', X(v), Y0 + S + 14); }
  g3.textAlign = 'left'; g3.fillText('in (dB) →', X0 + S - 52, Y0 + S - 6); g3.save(); g3.translate(X0 + 12, Y0 + 54); g3.rotate(-Math.PI / 2); g3.fillText('out (dB) →', 0, 0); g3.restore();
  const d = gate.last, T = d ? d.thr : -60 + pre[cur].thr, R = pre[cur].range, seg = (pts, c, lw, dash) => { g3.strokeStyle = c; g3.lineWidth = lw; g3.setLineDash(dash || []); g3.beginPath(); pts.forEach(([a, b], i) => i ? g3.lineTo(X(a), Y(b)) : g3.moveTo(X(a), Y(b))); g3.stroke(); g3.setLineDash([]); };
  if (gOn) {
    seg([[LO, LO + trim - R], [T, T + trim - R], [T, T + trim], [0, trim]], '#58c495', 2);
    seg([[T - 4, T - 4 + trim], [T - 4, T - 4 + trim - R]], '#58c495', 1.4, [4, 4]);
    seg([[T - 4, T - 4 + trim], [T, T + trim]], '#58c495', 1.4, [4, 4]);
    g3.fillStyle = '#fff'; g3.fillText('open ' + numE(T, 0), X(T) + 4, Y(LO) - 6);
  } else seg([[LO, LO + trim], [0, trim]], '#e0a21b', 2);
  if (d) { const H = gate.hist.slice(-60); H.forEach((q, i) => { g3.fillStyle = `rgba(255,255,255,${0.04 + i / 60 * 0.25})`; g3.beginPath(); g3.arc(X(q.lvl), Y(outOf(q)), 2.5, 0, 7); g3.fill(); });
    g3.fillStyle = !gOn ? '#e0a21b' : d.open ? '#58c495' : '#d4483b'; g3.beginPath(); g3.arc(X(d.lvl), Y(outOf(d)), 6, 0, 7); g3.fill(); g3.strokeStyle = '#fff'; g3.lineWidth = 1.5; g3.stroke(); }
}
const draw = () => { if (!$('tab-gate').hidden) { drawScope(); drawTf(); } requestAnimationFrame(draw); };
requestAnimationFrame(draw);

if (navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent))) $('mobileWarn').hidden = false;
if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) status('Το μικρόφωνο και η είσοδος δουλεύουν μόνο όταν η εφαρμογή φιλοξενείται με https ή ανοίγει από localhost.');
}
