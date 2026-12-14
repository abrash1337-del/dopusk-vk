// ============================================================
// ДОТОЧИ - core.js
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
    TOOL_HALF: 2,       // (default tool) columns cut on each side of the tool tip
    SWAP_TIME: 1.5,     // s of tool change before the groove stage
    GROOVE_TIME: 6.0,   // s the groove tool has
    GROOVE_UP: 9.0,     // mm/s the groove tool lifts out by itself when you let go
    RETRACT: 14.0,      // mm/s the tool backs out while ОТВОД is held (steps / groove tasks only)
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

  // ---------- tools (cutting inserts) ----------
  // half = columns cut on each side of the tip; fmin/fmax = feed (mm/s) at the start / after "ramp" s of holding
  const TOOLS = {
    pass:   { id: 'pass',   name: 'Проходной',  half: 2, fmin: 0.25, fmax: 5.75, ramp: 1.6, info: 'универсальный' },
    finish: { id: 'finish', name: 'Чистовой',   half: 2, fmin: 0.12, fmax: 3.4,  ramp: 1.6, info: 'подача медленнее — легче попасть в размер' },
    rough:  { id: 'rough',  name: 'Черновой',   half: 4, fmin: 0.6,  fmax: 9.5,  ramp: 1.2, info: 'быстрый и широкий, но грубый' }
  };
  // The groove is cut in a second stage by a separate flat groove tool: it stands still over the groove,
  // holding plunges it, letting go lifts it out by itself.
  const GROOVE_TOOL = { id: 'groove', name: 'Канавочный', half: 7, fmin: 0.5, fmax: 6.0, ramp: 1.2, info: 'для канавок — включается сам после точения' };
  const TOOL_ORDER = ['pass', 'finish', 'rough'];
  // task kinds: what profile has to be turned
  const KINDS = {
    plain:  { id: 'plain',  name: 'Гладкий вал',      retract: false },
    runout: { id: 'runout', name: 'Кривая заготовка', retract: false },
    steps:  { id: 'steps',  name: 'Ступенчатый вал',  retract: true },
    groove: { id: 'groove', name: 'Вал с канавкой',   retract: false }
  };
  const KIND_ORDER = ['plain', 'runout', 'steps', 'groove'];
  const TOOLS_FOR = { plain: ['pass', 'finish', 'rough'], runout: ['pass', 'rough', 'finish'], steps: ['pass', 'rough'], groove: ['pass', 'finish'] };
  const GROOVE_W = 3;   // weight of a groove column in the score
  const EDGE = 6;   // columns around a step / groove wall that are not scored (a tool has width, and the depth takes time to change)

  const r1 = v => Math.round(v * 10) / 10;
  function buildProfiles(kind, r, target, d0) {
    const N = C.ROD_LEN, tgt = new Float32Array(N).fill(target), d0p = new Float32Array(N).fill(d0), w = new Float32Array(N).fill(1);
    let sizes = [target], extra = {};
    const mute = (edge) => { for (let i = Math.max(0, edge - EDGE); i < Math.min(N, edge + EDGE); i++) w[i] = 0; };
    if (kind === 'runout') {
      const f1 = 0.018 + r() * 0.02, f2 = 0.045 + r() * 0.03, p1 = r() * 6.28, p2 = r() * 6.28;
      let mx = 0;
      for (let i = 0; i < N; i++) {
        const bump = 0.6 + 3.0 * (0.5 + 0.5 * Math.sin(i * f1 + p1)) + 2.4 * (0.5 + 0.5 * Math.sin(i * f2 + p2));
        d0p[i] = Math.round((target + bump) * 100) / 100; if (d0p[i] > mx) mx = d0p[i];
      }
      d0 = mx;
    } else if (kind === 'steps') {
      const n = r() < 0.5 ? 2 : 3, cuts = [0];
      if (n === 2) cuts.push(80 + Math.floor(r() * (N - 160)));
      else { const b1 = 70 + Math.floor(r() * (N - 210)); cuts.push(b1, b1 + 70 + Math.floor(r() * (N - 70 - (b1 + 70) - 70 + 1))); }
      cuts.push(N);
      sizes = [];
      let prev = null;
      for (let k = 0; k < n; k++) {
        let v;
        if (prev === null) v = 16 + r() * 10;
        else { let sgn = r() < 0.5 ? -1 : 1; v = prev + sgn * (1.5 + r() * 2); if (v < 12 || v > 26) { sgn = -sgn; v = prev + sgn * (1.5 + r() * 2); } }
        v = r1(Math.max(12, Math.min(26, v))); sizes.push(v); prev = v;
        for (let i = cuts[k]; i < cuts[k + 1]; i++) tgt[i] = v;
        if (k > 0) mute(cuts[k]);
      }
      d0 = r1(Math.max.apply(null, sizes) + 4 + r() * 3); d0p.fill(d0);
      target = sizes[0]; extra = { cuts: cuts.slice(1, -1) };
    } else if (kind === 'groove') {
      const depth = r1(2.5 + r() * 1.5), half = GROOVE_TOOL.half, c = 90 + Math.floor(r() * 110), a = c - half, b = c + half;
      for (let i = a; i <= b; i++) { tgt[i] = r1(target - depth); w[i] = GROOVE_W; }   // the groove counts more than a plain stretch of shaft
      extra = { groove: { a, b, c, depth, bottom: r1(target - depth) } };
    }
    return Object.assign({ target, d0, tgt, d0p, w, sizes }, extra);
  }
  function kindForSeed(seedStr) { const r = rng(hashStr(seedStr + '|kind')); return KIND_ORDER[Math.floor(r() * KIND_ORDER.length)]; }
  function toolForSeed(seedStr, kind) { const r = rng(hashStr(seedStr + '|tool')), l = TOOLS_FOR[kind]; return l[Math.floor(r() * l.length)]; }

  // meta.kind / meta.tool optional (default: plain shaft, standard tool). Same seed -> same task on every device.
  function makeTask(seedStr, meta) {
    const r = rng(hashStr(seedStr));
    const target = Math.round((18 + r() * 8) * 10) / 10;            // 18.0 .. 26.0 mm
    const d0 = Math.round((target + 4 + r() * 3) * 10) / 10;        // blank is 4..7 mm bigger
    const m = meta || {}, kind = KINDS[m.kind] ? m.kind : 'plain';
    const tool = TOOLS[m.tool] ? m.tool : 'pass';
    return Object.assign({ seed: seedStr, kind, tool }, buildProfiles(kind, r, target, d0), m, { kind, tool });
  }
  function taskForDay(key) {
    const seed = 'dopusk-v1-' + dayLabel(key), kind = kindForSeed(seed);
    return makeTask(seed, { daily: true, dayKey: key, kind, tool: toolForSeed(seed, kind) });
  }
  // training: random profile; the tool is the player's choice
  function taskRandom(randFn, toolId) {
    const f = randFn || Math.random;
    const seed = 'train-' + f().toString(36).slice(2) + f().toString(36).slice(2);
    const kind = KIND_ORDER[Math.floor(f() * KIND_ORDER.length)];
    return makeTask(seed, { daily: false, kind, tool: TOOLS[toolId] ? toolId : toolForSeed(seed, kind) });
  }
  function targetAt(task, x) { const i = Math.max(0, Math.min(C.ROD_LEN - 1, Math.round(x))); return task.tgt ? task.tgt[i] : task.target; }
  function targetLabel(task) {
    const f = v => v.toFixed(2).replace('.', ',');
    if (task.kind === 'steps') return 'Ступени: ' + task.sizes.map(v => v.toFixed(1).replace('.', ',')).join(' · ') + ' мм';
    if (task.kind === 'groove') return 'Вал ' + task.target.toFixed(1).replace('.', ',') + ' · канавка ' + task.groove.bottom.toFixed(1).replace('.', ',') + ' мм';
    return 'Цель: ' + f(task.target) + ' мм';
  }

  // ---------- feed ----------
  function feedRate(holdT, tool) {
    const t = tool || TOOLS.pass;
    return t.fmin + Math.min(holdT, t.ramp) / t.ramp * (t.fmax - t.fmin);
  }

  // ---------- simulation ----------
  class Sim {
    constructor(task) {
      this.task = task;
      this.prof = task.d0p ? Float32Array.from(task.d0p) : new Float32Array(C.ROD_LEN).fill(task.d0);
      this.tool = TOOLS[task.tool] || TOOLS.pass;
      this.phase = 'turn';      // turn -> (groove tasks only) swap -> groove
      this.swapT = 0; this.gT = 0; this.gStart = 0;
      this.hasRetract = !!(KINDS[task.kind] && KINDS[task.kind].retract);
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
    feed() { return feedRate(this.holdT, this.tool); }
    targetHere() { return this.phase === 'turn' && this.task.kind === 'groove' ? this.task.target : targetAt(this.task, this.toolX); }
    step(dt, held, retract) {
      if (this.done) return;
      this.fx.length = 0;
      this.cuttingNow = false;
      this.time += dt;
      if (this.phase === 'swap') {
        this.swapT -= dt;
        if (this.swapT <= 0) this.phase = 'groove';
        return;
      }
      if (this.phase === 'groove') { this.stepGroove(dt, held); return; }
      if (held) {
        this.holdT += dt;
        this.toolD = Math.max(C.MIN_D, this.toolD - this.feed() * dt);
      } else {
        this.holdT = 0;
        if (retract && this.hasRetract) this.toolD = Math.min(this.task.d0 + 1.5, this.toolD + C.RETRACT * dt);
      }
      this.passT += dt;
      this.toolX = this.xFor(this.passIdx, this.passT);
      const c0 = Math.floor(this.toolX - this.tool.half), c1 = Math.ceil(this.toolX + this.tool.half);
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
        if (this.passIdx >= C.PASSES) { if (this.task.kind === 'groove') this.startGroove(); else this.done = true; }
      }
    }
    startGroove() {
      const g = this.task.groove; let mx = 0;
      for (let i = g.a; i <= g.b; i++) mx = Math.max(mx, this.prof[i]);
      this.phase = 'swap'; this.swapT = C.SWAP_TIME; this.gT = 0; this.holdT = 0;
      this.tool = GROOVE_TOOL; this.toolX = g.c; this.gStart = mx + 1.0; this.toolD = this.gStart;
    }
    stepGroove(dt, held) {
      this.gT += dt;
      if (held) { this.holdT += dt; this.toolD = Math.max(C.MIN_D, this.toolD - this.feed() * dt); }
      else { this.holdT = 0; this.toolD = Math.min(this.gStart, this.toolD + C.GROOVE_UP * dt); }   // lifts out by itself
      const g = this.task.groove;
      for (let i = g.a; i <= g.b; i++) {
        if (this.toolD < this.prof[i]) { const removed = this.prof[i] - this.toolD; this.prof[i] = this.toolD; this.cut[i] = 1; this.cuttingNow = true; this.fx.push({ i, removed }); }
      }
      if (this.gT >= C.GROOVE_TIME) this.done = true;
    }
    result() { return scoreProfile(this.prof, this.task.tgt || this.task.target, this.task.w); }
  }

  // Reference player used by the tests (and for balancing): looks ~16 columns ahead so it can start raising the tool
  // before a step / groove wall. off = how far above the target it lets the tool stay (per pass).
  function botControl(sim, off) {
    const tg = sim.targetHere(), d = sim.dir();
    let want = tg;
    if (sim.hasRetract) for (let k = 0; k <= 16; k++) want = Math.max(want, targetAt(sim.task, sim.toolX + d * k));
    if (sim.hasRetract && sim.toolD < want + off - 0.1) return { dive: false, retract: true };
    return { dive: want <= tg + 1e-6 && sim.toolD > tg + off, retract: false };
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

  // target: number or per-column array; w: optional per-column weight (0 = not scored)
  function scoreProfile(prof, target, w) {
    const n = prof.length, isArr = typeof target !== 'number';
    const dev = i => Math.abs(prof[i] - (isArr ? target[i] : target));
    const wt = i => (w ? w[i] : 1);
    let sum = 0, sw = 0, mx = 0;
    for (let i = 0; i < n; i++) { const k = wt(i); if (!k) continue; const d = dev(i); sum += d * k; sw += k; if (d > mx) mx = d; }
    const mean = sw ? sum / sw : 0;
    const per = n / C.SEGMENTS;
    const segs = [];
    for (let s = 0; s < C.SEGMENTS; s++) {
      let m = 0, ws = 0; const a = Math.floor(s * per), b = Math.floor((s + 1) * per);
      for (let i = a; i < b; i++) { const k = wt(i); if (!k) continue; m += dev(i) * k; ws += k; }
      segs.push(segmentClass(ws ? m / ws : 0));
    }
    const points = Math.max(0, Math.min(1000, Math.round(1000 - mean * 3000)));
    return { mean, max: mx, grade: gradeFor(mean), segs, grid: segs.map(c => SEG_EMOJI[c]).join(''), points };
  }

  // ---------- formatting ----------
  function fmtMm(v, digits) { return v.toFixed(digits == null ? 3 : digits).replace('.', ','); }
  function shareText(opts) {
    const r = opts.result;
    const head = 'ДОТОЧИ · ' + (opts.daily ? opts.label : 'тренировка') + (opts.kindName ? ' · ' + opts.kindName : '') + (opts.toolName ? ' · ' + opts.toolName : '');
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
  // Bonus attempt (rewarded ad): the better of the two results counts.
  function recordDailyBetter(history, key, result) {
    const h = Object.assign({}, history), m = Math.round(result.mean * 1000) / 1000;
    if (!h[key] || m < h[key].m) h[key] = { m, p: result.points, g: result.segs.join('') };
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

  const api = { C, hashStr, rng, dayKey, dayLabel, msUntilNextDay, makeTask, taskForDay, taskRandom, feedRate, TOOLS, TOOL_ORDER, KINDS, KIND_ORDER, targetAt, targetLabel, botControl, GROOVE_TOOL,
    Sim, gradeFor, scoreProfile, segmentClass, SEG_EMOJI, fmtMm, shareText, recordDaily, recordDailyBetter, streak, bestPoints, pruneHistory };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
