// ============================================================
// ДОПУСК - core.js
// Pure game logic (no DOM, no VK): daily task, simulation, scoring, streaks,
// share text. Loaded by the browser as a plain script and by the Node tests
// via require().
// ============================================================
(function (root) {
  'use strict';

  const C = {
    ROD_LEN: 290,       // columns along the workpiece (1 column = 1 px on screen)
    LEAD: 1.0,          // s the tool waits before each traverse (set the depth)
    TRAV: 5.0,          // s a traverse takes
    GAP: 34,            // px the tool travels outside the rod on each side
    PASSES: 3,
    MIN_D: 8,           // mm - tool can never go below this
    FEED_MIN: 0.25,     // mm/s at the very start of a hold (fine control)
    FEED_MAX: 5.75,     // mm/s after FEED_RAMP seconds of holding (coarse)
    FEED_RAMP: 1.6,
    TOOL_HALF: 2,       // columns cut on each side of the tool tip
    MSK_OFFSET_MS: 3 * 3600 * 1000,
    SEGMENTS: 10
  };

  // ---------- seeded RNG ----------
  function hashStr(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // ---------- days (fixed to Moscow time so everybody gets the same task) ----------
  function dayKey(ts) { return Math.floor((ts + C.MSK_OFFSET_MS) / 86400000); }
  function dayLabel(key) { return new Date(key * 86400000).toISOString().slice(0, 10); }
  function msUntilNextDay(ts) { return 86400000 - ((ts + C.MSK_OFFSET_MS) % 86400000); }

  // ---------- tasks ----------
  function makeTask(seedStr, meta) {
    const r = rng(hashStr(seedStr));
    const target = Math.round((18 + r() * 8) * 10) / 10;            // 18.0 .. 26.0 mm
    const d0 = Math.round((target + 4 + r() * 3) * 10) / 10;        // blank is 4..7 mm bigger
    return Object.assign({ seed: seedStr, target, d0 }, meta || {});
  }
  function taskForDay(key) { return makeTask('dopusk-v1-' + dayLabel(key), { daily: true, dayKey: key }); }
  function taskRandom(randFn) {
    const f = randFn || Math.random;
    return makeTask('train-' + f().toString(36).slice(2) + f().toString(36).slice(2), { daily: false });
  }

  // ---------- feed ----------
  function feedRate(holdT) {
    return C.FEED_MIN + Math.min(holdT, C.FEED_RAMP) / C.FEED_RAMP * (C.FEED_MAX - C.FEED_MIN);
  }

  // ---------- simulation ----------
  class Sim {
    constructor(task) {
      this.task = task;
      this.prof = new Float32Array(C.ROD_LEN).fill(task.d0);
      this.cut = new Uint8Array(C.ROD_LEN);
      this.toolD = task.d0 + 1.5;
      this.toolX = -C.GAP;
      this.passIdx = 0;
      this.passT = 0;
      this.holdT = 0;
      this.time = 0;
      this.done = false;
      this.fx = [];            // cut events of the last step (rendering only)
      this.cuttingNow = false;
    }
    dir() { return this.passIdx % 2 === 0 ? 1 : -1; }
    xFor(passIdx, passT) {
      const dir = passIdx % 2 === 0 ? 1 : -1;
      const a = dir > 0 ? -C.GAP : C.ROD_LEN + C.GAP;
      const b = dir > 0 ? C.ROD_LEN + C.GAP : -C.GAP;
      const k = Math.max(0, Math.min(1, (passT - C.LEAD) / C.TRAV));
      return a + (b - a) * k;
    }
    step(dt, held) {
      if (this.done) return;
      this.fx.length = 0;
      this.cuttingNow = false;
      this.time += dt;
      if (held) {
        this.holdT += dt;
        this.toolD = Math.max(C.MIN_D, this.toolD - feedRate(this.holdT) * dt);
      } else {
        this.holdT = 0;
      }
      this.passT += dt;
      this.toolX = this.xFor(this.passIdx, this.passT);
      const c0 = Math.floor(this.toolX - C.TOOL_HALF), c1 = Math.ceil(this.toolX + C.TOOL_HALF);
      for (let i = c0; i <= c1; i++) {
        if (i < 0 || i >= C.ROD_LEN) continue;
        if (this.toolD < this.prof[i]) {
          const removed = this.prof[i] - this.toolD;
          this.prof[i] = this.toolD;
          this.cut[i] = 1;
          this.cuttingNow = true;
          this.fx.push({ i, removed });
        }
      }
      if (this.passT >= C.LEAD + C.TRAV + 0.15) {
        this.passIdx++; this.passT = 0;
        if (this.passIdx >= C.PASSES) this.done = true;
      }
    }
    result() { return scoreProfile(this.prof, this.task.target); }
  }

  // ---------- scoring ----------
  function gradeFor(mean) {
    if (mean <= 0.02) return { id: 'it6', name: 'IT6 · Мастер цеха', color: '#7dffb0' };
    if (mean <= 0.05) return { id: 'it7', name: 'IT7 · Точно', color: '#b6ff6a' };
    if (mean <= 0.10) return { id: 'it9', name: 'IT9 · Годится', color: '#ffe45c' };
    if (mean <= 0.30) return { id: 'it11', name: 'IT11 · Грубовато', color: '#ffa14a' };
    return { id: 'scrap', name: 'Брак', color: '#ff4d6d' };
  }
  function segmentClass(m) { return m <= 0.03 ? 'g' : m <= 0.10 ? 'y' : m <= 0.30 ? 'o' : 'r'; }
  const SEG_EMOJI = { g: '🟩', y: '🟨', o: '🟧', r: '🟥' };

  function scoreProfile(prof, target) {
    const n = prof.length;
    let sum = 0, mx = 0;
    for (let i = 0; i < n; i++) { const d = Math.abs(prof[i] - target); sum += d; if (d > mx) mx = d; }
    const mean = sum / n;
    const per = n / C.SEGMENTS;
    const segs = [];
    for (let s = 0; s < C.SEGMENTS; s++) {
      let m = 0; const a = Math.floor(s * per), b = Math.floor((s + 1) * per);
      for (let i = a; i < b; i++) m += Math.abs(prof[i] - target);
      segs.push(segmentClass(m / (b - a)));
    }
    const points = Math.max(0, Math.min(1000, Math.round(1000 - mean * 3000)));
    return { mean, max: mx, grade: gradeFor(mean), segs, grid: segs.map(c => SEG_EMOJI[c]).join(''), points };
  }

  // ---------- formatting ----------
  function fmtMm(v, digits) { return v.toFixed(digits == null ? 3 : digits).replace('.', ','); }
  function shareText(opts) {
    const r = opts.result;
    const head = 'ДОПУСК · ' + (opts.daily ? opts.label : 'тренировка');
    const lines = [head, 'Отклонение ' + fmtMm(r.mean) + ' мм · ' + r.grade.name, r.grid];
    if (opts.streak > 1) lines.push('🔥 Серия: ' + opts.streak + ' дн.');
    lines.push('Сможешь точнее?');
    if (opts.link) lines.push(opts.link);
    return lines.join('\n');
  }

  // ---------- history / streak ----------
  // history: { [dayKey]: { m: meanMm, p: points, g: segs-string } }
  function recordDaily(history, key, result) {
    const h = Object.assign({}, history);
    if (!h[key]) h[key] = { m: Math.round(result.mean * 1000) / 1000, p: result.points, g: result.segs.join('') };
    return h;
  }
  function streak(history, todayKey) {
    let k = history[todayKey] ? todayKey : todayKey - 1;
    let n = 0;
    while (history[k]) { n++; k--; }
    return n;
  }
  function bestPoints(history) {
    let b = 0; for (const k in history) if (history[k].p > b) b = history[k].p; return b;
  }
  function pruneHistory(history, todayKey, keepDays) {
    const out = {}; const min = todayKey - (keepDays || 60);
    for (const k in history) if (+k >= min) out[k] = history[k];
    return out;
  }

  const api = { C, hashStr, rng, dayKey, dayLabel, msUntilNextDay, makeTask, taskForDay, taskRandom, feedRate,
    Sim, gradeFor, scoreProfile, segmentClass, SEG_EMOJI, fmtMm, shareText, recordDaily, streak, bestPoints, pruneHistory };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
