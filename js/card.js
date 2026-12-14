// ============================================================
// ДОТОЧИ - card.js
// Renders the 1080x1920 result card used for VK Stories / sharing.
// Pure canvas, no external images, no fonts to load.
// ============================================================
(function (root) {
  'use strict';
  const SEG_COL = { g: '#27e08a', y: '#ffd93d', o: '#ff9f43', r: '#ff4d6d' };

  function render(data) {
    const W = 1080, H = 1920;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0a1024'); bg.addColorStop(1, '#190a2b');
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(30,230,255,.07)'; c.lineWidth = 2;
    for (let x = 0; x <= W; x += 90) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    for (let y = 0; y <= H; y += 90) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
    const F = '"Segoe UI",system-ui,-apple-system,Roboto,sans-serif';
    const T = (s, x, y, size, col, w, al) => { c.font = (w || 700) + ' ' + size + 'px ' + F; c.fillStyle = col; c.textAlign = al || 'center'; c.fillText(s, x, y); };

    c.shadowColor = '#1ee6ff'; c.shadowBlur = 40; T('ДОТОЧИ', W / 2, 250, 150, '#1ee6ff', 800); c.shadowBlur = 0;
    T(data.daily ? 'Задание дня · ' + data.label : 'Тренировка', W / 2, 330, 46, '#8fb4c8', 600);
    T(data.targetLabel || ('размер ' + data.target.toFixed(2).replace('.', ',') + ' мм'), W / 2, 400, 44, '#ff2bd6', 700);
    if (data.kindLine) T(data.kindLine, W / 2, 462, 38, '#8fb4c8', 600);

    // workpiece
    const rx = 120, rw = 840, ry = 560, rh = 230;
    const g = c.createLinearGradient(0, ry, 0, ry + rh);
    g.addColorStop(0, '#2a3347'); g.addColorStop(0.28, '#dff2ff'); g.addColorStop(0.55, '#8fa6bd'); g.addColorStop(1, '#262f42');
    c.fillStyle = g; c.fillRect(rx, ry, rw, rh);
    c.fillStyle = '#1a2236'; c.fillRect(rx - 70, ry - 70, 70, rh + 140);
    const sw = rw / data.segs.length;
    data.segs.forEach((s, i) => {
      c.fillStyle = SEG_COL[s] || SEG_COL.r;
      c.fillRect(rx + i * sw + 5, ry + rh + 40, sw - 10, 56);
    });

    const dev = data.mean.toFixed(3).replace('.', ',');
    c.shadowColor = data.grade.color; c.shadowBlur = 36;
    T(dev, W / 2, 1090, 210, '#ffffff', 800); c.shadowBlur = 0;
    T('мм отклонение', W / 2, 1190, 52, '#8fb4c8', 600);
    T(data.grade.name, W / 2, 1290, 78, data.grade.color, 800);
    T(data.points + ' очков', W / 2, 1380, 56, '#dff', 700);
    if (data.streak > 1) T('Серия: ' + data.streak + ' дн.', W / 2, 1470, 56, '#ffb347', 700);

    T('Сможешь точнее?', W / 2, 1640, 92, '#ffffff', 800);
    T(data.where || '', W / 2, 1730, 44, '#1ee6ff', 600);
    return cv;
  }
  root.Card = { render };
})(typeof window !== 'undefined' ? window : globalThis);
