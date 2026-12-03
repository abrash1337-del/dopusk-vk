// ============================================================
// ДОПУСК - audio.js  (tiny WebAudio synth, no files)
// ============================================================
(function (root) {
  'use strict';
  const Sfx = {
    ctx: null, muted: false, _noise: null, _filter: null, _gain: null, _cutting: false,
    init() {
      if (this.ctx) { try { if (this.ctx.state === 'suspended') this.ctx.resume(); } catch (e) {} return; }
      try {
        const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return;
        this.ctx = new AC();
        const len = this.ctx.sampleRate * 1.5, buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2200; f.Q.value = 0.9;
        const g = this.ctx.createGain(); g.gain.value = 0;
        src.connect(f); f.connect(g); g.connect(this.ctx.destination); src.start();
        this._noise = src; this._filter = f; this._gain = g;
      } catch (e) { this.ctx = null; }
    },
    setMuted(m) { this.muted = !!m; if (m) this.cut(0); },
    // level 0..1 - how hard the tool is cutting right now
    cut(level, feedNorm) {
      if (!this.ctx || !this._gain) return;
      try {
        const t = this.ctx.currentTime, v = this.muted ? 0 : Math.min(0.16, level * 0.16);
        this._gain.gain.setTargetAtTime(v, t, 0.03);
        this._filter.frequency.setTargetAtTime(1800 + (feedNorm || 0) * 2600, t, 0.05);
      } catch (e) {}
    },
    _tone(freq, dur, type, vol, delay) {
      if (!this.ctx || this.muted) return;
      try {
        const t = this.ctx.currentTime + (delay || 0), o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.12, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
      } catch (e) {}
    },
    passDone() { this._tone(520, 0.12, 'triangle', 0.1); },
    result(gradeId) {
      const seq = { it6: [523, 659, 784, 1046], it7: [523, 659, 784], it9: [440, 523, 659], it11: [330, 392], scrap: [220, 165] }[gradeId] || [330];
      seq.forEach((f, i) => this._tone(f, 0.22, gradeId === 'scrap' ? 'sawtooth' : 'triangle', 0.12, i * 0.12));
    },
    click() { this._tone(700, 0.05, 'square', 0.05); }
  };
  root.Sfx = Sfx;
})(typeof window !== 'undefined' ? window : globalThis);
