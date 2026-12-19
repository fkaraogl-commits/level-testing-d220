// ihos audio lab v1.1.0 · ihos noise gate, stage 1: level gate with adaptive threshold (minimum statistics)
class Gate extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const p = o.processorOptions || {};
    this.thr = p.thr ?? 10; this.hold = p.hold ?? 450; this.on = p.on ?? true; this.relMs = p.rel ?? 80; this.trim = Math.pow(10, (p.trim ?? 0) / 20);
    const fs = sampleRate; this.fs = fs;
    this.la = Math.round(0.005 * fs); this.buf = [new Float32Array(this.la + 1), new Float32Array(this.la + 1)]; this.w = 0;
    this.env = 1e-9; this.ea = 1 - Math.exp(-1 / (0.010 * fs));
    this.floor = -60; this.bmin = 0; this.mins = new Float32Array(Math.round(1.5 * fs / 128)).fill(-60); this.mi = 0; this.open = false; this.holdLeft = 0; this.g = 1;
    this.att = 1 - Math.exp(-1 / ((p.att ?? 2) / 1000 * fs)); this.rel = 1 - Math.exp(-1 / (this.relMs / 1000 * fs));
    this.range = Math.pow(10, -(p.range ?? 60) / 20); this.inPk = 0; this.outPk = 0;
    this.hp = this.bq('hp', 150); this.lp = this.bq('lp', 4000);
    this.n = 0; this.openSamples = 0; this.total = 0; this.opens = 0; this.peak = -120; this.minG = 1;
    this.port.onmessage = e => { const d = e.data; if (d.thr != null) this.thr = d.thr; if (d.hold != null) this.hold = d.hold; if (d.on != null) this.on = d.on; if (d.rel != null) { this.relMs = d.rel; this.rel = 1 - Math.exp(-1 / (d.rel / 1000 * this.fs)); } if (d.att != null) this.att = 1 - Math.exp(-1 / (Math.max(0.1, d.att) / 1000 * this.fs)); if (d.range != null) this.range = Math.pow(10, -d.range / 20); if (d.trim != null) this.trim = Math.pow(10, d.trim / 20); if (d.reset) { this.openSamples = 0; this.total = 0; this.opens = 0; } };
  }
  bq(t, f) {
    const w = 2 * Math.PI * f / this.fs, c = Math.cos(w), s = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + s;
    const b = t === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
    return { b0: b[0] / a0, b1: b[1] / a0, b2: b[2] / a0, a1: -2 * c / a0, a2: (1 - s) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
  }
  run(q, x) { const y = q.b0 * x + q.b1 * q.x1 + q.b2 * q.x2 - q.a1 * q.y1 - q.a2 * q.y2; q.x2 = q.x1; q.x1 = x; q.y2 = q.y1; q.y1 = y; return y; }
  process(ins, outs) {
    const inp = ins[0], out = outs[0];
    if (!inp || !inp.length) return true;
    const N = inp[0].length, ch = Math.min(inp.length, 2), L = this.la + 1;
    const holdS = this.hold * this.fs / 1000, hyst = 4;
    let lvl = -120;
    for (let i = 0; i < N; i++) {
      let m = 0; for (let c = 0; c < ch; c++) m += inp[c][i]; m /= ch;
      const sc = this.run(this.lp, this.run(this.hp, m));
      this.env += this.ea * (sc * sc - this.env);
      lvl = 10 * Math.log10(this.env + 1e-12);
      const thrDb = this.floor + this.thr;
      if (!this.open && lvl > thrDb) { this.open = true; this.opens++; this.holdLeft = holdS; }
      else if (this.open) {
        if (lvl > thrDb - hyst) this.holdLeft = holdS;
        else if (--this.holdLeft <= 0) this.open = false;
      }
      if (lvl < this.bmin) this.bmin = lvl;
      const tgt = (!this.on || this.open) ? 1 : this.range;
      this.g += (tgt > this.g ? this.att : this.rel) * (tgt - this.g);
      if (this.g < this.minG) this.minG = this.g;
      const r = (this.w + 1) % L;
      for (let c = 0; c < out.length; c++) {
        const src = inp[Math.min(c, inp.length - 1)];
        const bf = this.buf[Math.min(c, 1)];
        if (c < 2) bf[this.w] = src[i];
        const y = bf[r] * this.g * this.trim; out[c][i] = y;
        if (c === 0) { const a = Math.abs(src[i]), b = Math.abs(y); if (a > this.inPk) this.inPk = a; if (b > this.outPk) this.outPk = b; }
      }
      this.w = r;
      if (this.open) this.openSamples++;
      this.total++;
      if (lvl > this.peak) this.peak = lvl;
    }
    this.mins[this.mi] = this.bmin; this.mi = (this.mi + 1) % this.mins.length; this.bmin = 0;
    let mn = 0; for (let k = 0; k < this.mins.length; k++) if (this.mins[k] < mn) mn = this.mins[k];
    this.floor += (Math.max(-90, Math.min(-25, mn + 3)) - this.floor) * 0.05;
    if (++this.n >= 3) {
      this.n = 0;
      this.port.postMessage({ lvl: this.peak, floor: this.floor, thr: this.floor + this.thr, open: this.open, g: 20 * Math.log10(this.minG + 1e-9), openPct: this.total ? this.openSamples / this.total : 0, opens: this.opens, inPk: 20 * Math.log10(this.inPk + 1e-9), outPk: 20 * Math.log10(this.outPk + 1e-9), gr: 20 * Math.log10(this.g + 1e-9) });
      this.peak = -120; this.minG = 1; this.inPk = 0; this.outPk = 0;
    }
    return true;
  }
}
registerProcessor('ihos-gate', Gate);
