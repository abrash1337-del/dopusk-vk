// ============================================================
// ДОПУСК - game.js  (rendering, input, screens, sharing)
// All rules live in core.js; this file only draws and wires things up.
// ============================================================
(function () {
  'use strict';
  const C = Core.C;
  const W = 360, H = 640, ROD_X0 = 40, CY = 235, S = 7;
  const PASS_NAMES = ['Проход 1 · черновой', 'Проход 2 · получистовой', 'Проход 3 · чистовой'];
  const PASS_HINTS = ['держи долго — снимаем лишнее', 'ближе к цели, не спеши', 'короткие касания — точная доводка'];

  const $ = id => document.getElementById(id);
  const stage = $('stage'), cv = $('c'), ctx = cv.getContext('2d');
  const cfg = window.DOPUSK_CONFIG || {};

  let mode = 'boot';              // boot | menu | play | ending | result
  let sim = null, official = false, held = false, endT = 0, lastPass = 0, tAnim = 0;
  let chips = [], sparks = [], marks = [];
  let lastResult = null, todayKey = Core.dayKey(Date.now()), cdTimer = null, toastTimer = null, scale = 1;

  // ---------------- layout ----------------
  function resize() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const h = Math.min(vh, vw * H / W), w = h * W / H;
    stage.style.width = w + 'px'; stage.style.height = h + 'px';
    stage.style.setProperty('--u', (w / W) + 'px');
    const k = Math.min(window.devicePixelRatio || 1, 3) * (w / W);
    cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(H * k));
    scale = k;
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 150));

  // ---------------- helpers ----------------
  const show = (id, on) => $(id).classList.toggle('hidden', !on);
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 2600);
  }
  function fmtClock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0');
  }
  const todayTask = () => Core.taskForDay(todayKey);
  const hist = () => Store.data.history;
  function resultFromHistory(e) {
    const segs = e.g.split('');
    return { mean: e.m, max: e.m, points: e.p, grade: Core.gradeFor(e.m), segs, grid: segs.map(c => Core.SEG_EMOJI[c]).join('') };
  }

  // ---------------- screens ----------------
  function showMenu() {
    mode = 'menu'; held = false;
    todayKey = Core.dayKey(Date.now());
    const task = todayTask();
    sim = new Core.Sim(task); marks = makeMarks(task.seed);
    show('result', false); show('menu', true);
    const played = hist()[todayKey];
    const box = $('dailyBox');
    if (played) {
      const r = resultFromHistory(played);
      box.innerHTML = '<p>Сегодня: <b>' + Core.fmtMm(r.mean) + ' мм</b> · ' + r.grade.name + '</p><div class="grid">' + r.grid + '</div>' +
        '<p>Новое задание через <span class="cd" id="cd">' + fmtClock(Core.msUntilNextDay(Date.now())) + '</span></p>';
      $('bPlay').textContent = 'Показать результат';
    } else {
      box.innerHTML = '<p>Задание дня: размер <b>' + task.target.toFixed(2).replace('.', ',') + ' мм</b></p>';
      $('bPlay').textContent = 'ИГРАТЬ';
    }
    // streak + last 7 days
    const st = Core.streak(hist(), todayKey);
    let dots = '';
    for (let k = todayKey - 6; k <= todayKey; k++) {
      const e = hist()[k];
      const col = e ? Core.gradeFor(e.m).color : '';
      dots += '<span class="dot' + (k === todayKey ? ' today' : '') + '"' + (col ? ' style="background:' + col + ';border-color:' + col + '"' : '') + '></span>';
    }
    $('streakRow').innerHTML = '<span>🔥 ' + st + '</span>' + dots;
    show('help', !Store.data.seenHelp || !played);
    clearInterval(cdTimer);
    cdTimer = setInterval(() => {
      if (mode !== 'menu') return;
      const el = $('cd');
      const left = Core.msUntilNextDay(Date.now());
      if (Core.dayKey(Date.now()) !== todayKey) { showMenu(); return; }
      if (el) el.textContent = fmtClock(left);
    }, 1000);
  }

  function startRun(task, isOfficial) {
    Sfx.init();
    official = isOfficial; sim = new Core.Sim(task); marks = makeMarks(task.seed);
    chips = []; sparks = []; held = false; lastPass = 0; endT = 0;
    show('menu', false); show('result', false);
    mode = 'play';
    if (!Store.data.seenHelp) { Store.data.seenHelp = true; Store.save(VKX); }
  }

  function finishRun() {
    const res = sim.result(), task = sim.task;
    let streak = 0;
    if (official) {
      Store.data.history = Core.pruneHistory(Core.recordDaily(hist(), task.dayKey, res), todayKey, 60);
      Store.save(VKX, true);   // flush to VK Storage right away - the player may close the game on the result screen
    }
    streak = Core.streak(hist(), Core.dayKey(Date.now()));
    lastResult = { res, task, official, streak };
    Sfx.cut(0); Sfx.result(res.grade.id);
    VKX.notify(res.grade.id === 'scrap' ? 'warning' : 'success');
    showResult();
  }

  function showResult() {
    mode = 'result';
    const { res, task, official: off, streak } = lastResult;
    show('menu', false); show('result', true);
    $('rTitle').textContent = (off ? 'ЗАДАНИЕ ДНЯ · ' + Core.dayLabel(task.dayKey) : 'ТРЕНИРОВКА') + ' · размер ' + task.target.toFixed(2).replace('.', ',') + ' мм';
    $('rDev').textContent = 'Отклонение ' + Core.fmtMm(res.mean) + ' мм';
    const g = $('rGrade'); g.textContent = res.grade.name + ' · ' + res.points + ' очк.'; g.style.color = res.grade.color;
    $('rGrid').textContent = res.grid;
    $('rNote').textContent = (res.mean <= 0.05 ? 'Отличная работа, мастер!' : res.mean <= 0.30 ? 'Неплохо — можно точнее.' : 'Мастер, не горячись. Перебор не вернуть.') +
      (off ? (streak > 1 ? ' Серия: ' + streak + ' дн.' : '') : ' Тренировка в зачёт не идёт.');
    $('bShare').textContent = VKX.ready ? 'В историю' : 'Поделиться';
    $('rText').classList.add('hidden');
  }

  // ---------------- sharing ----------------
  function cardData() {
    const { res, task, official: off, streak } = lastResult;
    return { daily: off, label: Core.dayLabel(task.dayKey || todayKey), target: task.target, mean: res.mean, grade: res.grade,
      points: res.points, segs: res.segs, streak, where: cfg.GAME_NAME_ON_CARD };
  }
  function textData() {
    const { res, task, official: off, streak } = lastResult;
    return { result: res, daily: off, label: Core.dayLabel(task.dayKey || todayKey), streak, link: VKX.appLink() };
  }
  async function doShare() {
    if (!lastResult) return;
    Sfx.click();
    const canvas = Card.render(cardData());
    if (VKX.ready) {
      const r = await VKX.shareStory(canvas.toDataURL('image/png'));
      if (!r.ok) { toast('История не открылась (' + r.reason + '). Пробуем стену…'); const w = await VKX.shareWall(Core.shareText(textData())); if (!w.ok) fallbackShare(canvas); }
      return;
    }
    fallbackShare(canvas);
  }
  async function fallbackShare(canvas) {
    const text = Core.shareText(textData());
    try {
      if (navigator.share) {
        let files;
        try {
          const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
          const f = new File([blob], 'dopusk.png', { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [f] })) files = [f];
        } catch (e) {}
        await navigator.share(files ? { text, files } : { text });
        return;
      }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('Результат скопирован'); return; } catch (e) {}
    const t = $('rText'); t.value = text; t.classList.remove('hidden'); t.focus(); t.select();
  }
  async function doWall() {
    if (!lastResult) return; Sfx.click();
    const r = await VKX.shareWall(Core.shareText(textData()));
    if (!r.ok) toast('Не удалось открыть запись (' + r.reason + ')');
  }
  async function doBoard() {
    Sfx.click();
    const best = Math.max(Core.bestPoints(hist()), lastResult ? lastResult.res.points : 0);
    const r = await VKX.leaderboard(best);
    if (!r.ok) toast('Рейтинг друзей недоступен (' + r.reason + ')');
  }
  async function doInvite() { Sfx.click(); const r = await VKX.invite(); if (!r.ok) toast('Приглашение не открылось (' + r.reason + ')'); }
  async function doFav() {
    Sfx.click(); const r = await VKX.addToFavorites();
    if (r.ok) { toast('Игра в избранном'); Store.data.favAsked = true; Store.save(VKX); }
    else toast('Не удалось добавить в избранное (' + r.reason + ')');
  }

  // ---------------- input ----------------
  function press() { if (mode === 'play') { held = true; Sfx.init(); } }
  function release() { held = false; }
  stage.addEventListener('pointerdown', e => { if (mode === 'play') { e.preventDefault(); press(); } });
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  window.addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) press(); } });
  window.addEventListener('keyup', e => { if (e.code === 'Space') release(); });

  $('bPlay').onclick = () => {
    Sfx.init(); Sfx.click();
    const played = hist()[Core.dayKey(Date.now())];
    if (played) {
      const k = Core.dayKey(Date.now());
      lastResult = { res: resultFromHistory(played), task: Core.taskForDay(k), official: true, streak: Core.streak(hist(), k) };
      showResult();
    } else { todayKey = Core.dayKey(Date.now()); startRun(todayTask(), true); }
  };
  $('bTrain').onclick = () => { Sfx.init(); Sfx.click(); startRun(Core.taskRandom(), false); };
  $('bAgain').onclick = () => { Sfx.click(); startRun(Core.taskRandom(), false); };
  $('bMenu').onclick = () => { Sfx.click(); showMenu(); };
  $('bShare').onclick = doShare;
  $('bWall').onclick = doWall;
  $('bBoard').onclick = doBoard; $('bBoard2').onclick = doBoard;
  $('bInvite').onclick = doInvite; $('bFav').onclick = doFav;
  $('bSound').onclick = () => {
    Sfx.init(); Store.data.muted = !Store.data.muted; Sfx.setMuted(Store.data.muted);
    $('bSound').textContent = Store.data.muted ? '🔇' : '🔊'; Store.save(VKX); Sfx.click();
  };
  $('bSound').addEventListener('pointerdown', e => e.stopPropagation());

  // ---------------- update ----------------
  function makeMarks(seed) {
    const r = Core.rng(Core.hashStr('m' + seed)), a = [];
    for (let i = 0; i < 46; i++) a.push({ x: r() * C.ROD_LEN, ph: r() * 6.28, a: .2 + r() * .5 });
    return a;
  }
  function update(dt) {
    tAnim += dt;
    if (mode === 'play') {
      sim.step(dt, held);
      for (const f of sim.fx) {
        if (Math.random() < Math.min(1, 0.25 + f.removed * 1.5))
          chips.push({ x: ROD_X0 + f.i, y: CY - sim.toolD * S / 2, vx: (Math.random() - .3) * 30 * -sim.dir(), vy: -20 - Math.random() * 50, life: .5 + Math.random() * .4 });
      }
      if (held && sim.cuttingNow && Math.random() < 0.5)
        sparks.push({ x: ROD_X0 + sim.toolX, y: CY - sim.toolD * S / 2, vx: (Math.random() - .5) * 60, vy: -30 - Math.random() * 40, life: .25 });
      Sfx.cut(sim.cuttingNow ? 1 : 0, Core.feedRate(sim.holdT) / C.FEED_MAX);
      if (sim.passIdx !== lastPass && !sim.done) { lastPass = sim.passIdx; Sfx.passDone(); VKX.tap('light'); }
      if (sim.done) { mode = 'ending'; endT = 0.9; held = false; Sfx.cut(0); }
    } else if (mode === 'ending') {
      endT -= dt; if (endT <= 0) finishRun();
    }
    for (const a of [chips, sparks]) for (let i = a.length - 1; i >= 0; i--) {
      const p = a[i]; p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 160 * dt; if (p.life <= 0) a.splice(i, 1);
    }
  }

  // ---------------- drawing ----------------
  function shade(t, base) {
    const k = 0.28 + 0.72 * Math.pow(Math.cos(t * 1.35 - 0.35), 2);
    return 'rgb(' + Math.round(base[0] * k) + ',' + Math.round(base[1] * k) + ',' + Math.round(base[2] * k) + ')';
  }
  const RAW = [120, 130, 150], CUT = [205, 225, 245], BANDS = 28;
  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function txt(s, x, y, size, color, align, weight) { ctx.font = (weight || '600') + ' ' + size + 'px system-ui,Segoe UI,Roboto,sans-serif'; ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.fillText(s, x, y); }

  function drawRod() {
    const prof = sim.prof, cut = sim.cut;
    for (let i = 0; i < C.ROD_LEN; i++) {
      const d = prof[i] * S, top = CY - d / 2, bh = d / BANDS, base = cut[i] ? CUT : RAW;
      for (let b = 0; b < BANDS; b++) {
        ctx.fillStyle = shade(((b + 0.5) / BANDS) * 2 - 1, base);
        ctx.fillRect(ROD_X0 + i, top + b * bh, 1.2, bh + 0.6);
      }
    }
    ctx.lineWidth = 1;
    for (const m of marks) {
      const i = Math.min(C.ROD_LEN - 1, Math.floor(m.x)), r = prof[i] * S / 2;
      const ph = m.ph + tAnim * (mode === 'play' ? 9 : 2.5), y = CY + r * Math.sin(ph), vis = Math.cos(ph);
      if (vis < 0) continue;
      ctx.strokeStyle = 'rgba(255,255,255,' + (m.a * vis * 0.35) + ')';
      ctx.beginPath(); ctx.moveTo(ROD_X0 + m.x, y - 2); ctx.lineTo(ROD_X0 + m.x + 8, y - 2); ctx.stroke();
    }
  }
  function drawChuck() {
    const g = ctx.createLinearGradient(0, CY - 120, 0, CY + 120);
    g.addColorStop(0, '#1d2638'); g.addColorStop(.5, '#46526b'); g.addColorStop(1, '#1d2638');
    ctx.fillStyle = g; ctx.fillRect(ROD_X0 - 34, CY - 110, 34, 220);
    ctx.fillStyle = '#0d1424'; ctx.fillRect(ROD_X0 - 34, CY - 110, 4, 220);
    ctx.fillStyle = g; ctx.fillRect(ROD_X0 - 8, CY - sim.task.d0 * S / 2 - 6, 8, sim.task.d0 * S + 12);
  }
  function drawTarget() {
    const t = sim.task.target, y0 = CY - t * S / 2, y1 = CY + t * S / 2;
    ctx.fillStyle = 'rgba(255,43,214,0.10)';
    ctx.fillRect(ROD_X0 - 12, y0 - 0.05 * S, C.ROD_LEN + 24, 0.1 * S); ctx.fillRect(ROD_X0 - 12, y1 - 0.05 * S, C.ROD_LEN + 24, 0.1 * S);
    ctx.strokeStyle = '#ff2bd6'; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
    for (const y of [y0, y1]) { ctx.beginPath(); ctx.moveTo(ROD_X0 - 12, y); ctx.lineTo(ROD_X0 + C.ROD_LEN + 12, y); ctx.stroke(); }
    ctx.setLineDash([]);
  }
  function drawTool() {
    if (mode !== 'play' && mode !== 'ending') return;
    const x = ROD_X0 + sim.toolX, y = CY - sim.toolD * S / 2;
    ctx.fillStyle = held ? '#ff7a2b' : '#ffb347';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 9, y - 34); ctx.lineTo(x + 14, y - 34); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2a3347'; ctx.fillRect(x - 14, y - 70, 28, 38);
  }
  function drawFx() {
    for (const p of chips) { ctx.fillStyle = 'rgba(210,225,245,' + Math.min(1, p.life * 2) + ')'; ctx.fillRect(p.x, p.y, 2.2, 1.6); }
    for (const p of sparks) { ctx.fillStyle = 'rgba(255,190,90,' + Math.min(1, p.life * 4) + ')'; ctx.fillRect(p.x, p.y, 2, 2); }
  }
  function drawHud() {
    const task = sim.task;
    txt('ДОПУСК', 18, 34, 18, '#1ee6ff', 'left', '800');
    txt(task.daily ? 'День · ' + Core.dayLabel(task.dayKey) : 'Тренировка', W - 18, 34, 12, '#7fa6b8', 'right');
    txt('Цель: ' + task.target.toFixed(2) + ' мм', W / 2, 70, 22, '#ff2bd6', 'center', '800');
    if (mode !== 'play' && mode !== 'ending') return;
    const pi = Math.min(sim.passIdx, C.PASSES - 1);
    txt(PASS_NAMES[pi], W / 2, 92, 13, '#9fb8c8', 'center');
    for (let i = 0; i < C.PASSES; i++) { ctx.fillStyle = i < sim.passIdx ? '#1ee6ff' : i === sim.passIdx ? '#ff7a2b' : '#243044'; ctx.beginPath(); ctx.arc(W / 2 - 16 + i * 16, 106, 4, 0, 6.3); ctx.fill(); }
    const k = Math.max(0, Math.min(1, (sim.passT - C.LEAD) / C.TRAV));
    ctx.fillStyle = '#16203a'; ctx.fillRect(W / 2 - 60, 118, 120, 3); ctx.fillStyle = '#ff7a2b'; ctx.fillRect(W / 2 - 60, 118, 120 * k, 3);
    txt(sim.passT < C.LEAD && sim.passIdx < C.PASSES ? 'Подготовь глубину…' : PASS_HINTS[pi], W / 2, 142, 12, '#ffb347', 'center');
    const dlt = sim.toolD - task.target, ok = Math.abs(dlt) <= 0.05;
    const bx = 30, by = 392, bw = W - 60, bh = 112;
    ctx.fillStyle = '#060a14'; ctx.strokeStyle = held ? '#ff7a2b' : '#243044'; ctx.lineWidth = 2;
    rr(bx, by, bw, bh, 14); ctx.fill(); ctx.stroke();
    txt('РАЗМЕР НА РЕЗЦЕ', W / 2, by + 24, 11, '#6f8aa0', 'center');
    txt(sim.toolD.toFixed(2), W / 2, by + 72, 48, ok ? '#7dffb0' : '#e8f6ff', 'center', '800');
    txt((dlt >= 0 ? '+' : '') + dlt.toFixed(2) + ' до цели', W / 2, by + 98, 14, ok ? '#7dffb0' : (dlt < 0 ? '#ff4d6d' : '#9fb8c8'), 'center');
    txt('удерживай — подача глубже · отпусти — стоп', W / 2, 540, 12, '#566a80', 'center');
    txt('заготовка ' + task.d0.toFixed(1) + ' мм', ROD_X0 + C.ROD_LEN, CY + task.d0 * S / 2 + 22, 11, '#566a80', 'right');
    ctx.fillStyle = held ? 'rgba(255,122,43,.9)' : 'rgba(30,230,255,.14)';
    rr(30, 556, W - 60, 56, 14); ctx.fill();
    ctx.strokeStyle = held ? '#ffb347' : '#1ee6ff'; ctx.lineWidth = 1.5; ctx.stroke();
    txt(held ? 'ТОЧИМ…' : 'ДЕРЖИ', W / 2, 592, 20, held ? '#fff' : '#1ee6ff', 'center', '800');
  }
  function draw() {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#0b0f1a'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(30,230,255,.05)'; ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 30) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 30) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    if (!sim) return;
    drawChuck(); drawRod(); drawTarget(); drawFx(); drawTool(); drawHud();
  }

  let last = performance.now();
  function loop(now) { const dt = Math.min(0.05, (now - last) / 1000); last = now; update(dt); draw(); requestAnimationFrame(loop); }

  // ---------------- boot ----------------
  async function boot() {
    resize();
    sim = new Core.Sim(todayTask()); marks = makeMarks(sim.task.seed);
    show('menu', false);
    requestAnimationFrame(loop);
    await VKX.init();
    document.body.classList.toggle('vk', VKX.ready);
    await Store.load(VKX);
    Sfx.setMuted(Store.data.muted);
    $('bSound').textContent = Store.data.muted ? '🔇' : '🔊';
    showMenu();
  }
  boot();

  // test hooks (used by tests/smoke.js; harmless in production)
  window.__dopusk = {
    get state() { return { mode, sim, official, lastResult, todayKey }; },
    press, release, startRun, showMenu
  };
})();
