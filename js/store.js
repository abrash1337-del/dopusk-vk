// ============================================================
// ДОТОЧИ - store.js
// Save data: localStorage (if usable) + VK Storage (if inside VK). The
// newest copy wins, the history of days is merged. Everything is wrapped in
// try/catch - the game must run with no storage at all.
// ============================================================
(function (root) {
  'use strict';
  const KEY = 'dopusk_save_v1';
  const defaults = () => ({ v: 1, ts: 0, history: {}, muted: false, seenHelp: false, favAsked: false });

  function sanitize(d) {
    const out = defaults();
    if (!d || typeof d !== 'object') return out;
    out.ts = Number.isFinite(d.ts) ? d.ts : 0;
    out.muted = !!d.muted; out.seenHelp = !!d.seenHelp; out.favAsked = !!d.favAsked;
    if (d.history && typeof d.history === 'object') {
      for (const k of Object.keys(d.history)) {
        const e = d.history[k];
        if (!/^\d{4,6}$/.test(k) || !e || typeof e !== 'object') continue;
        const m = +e.m, p = +e.p;
        if (!(m >= 0 && m < 100) || !(p >= 0 && p <= 1000)) continue;
        out.history[k] = { m, p, g: typeof e.g === 'string' && /^[gyor]{10}$/.test(e.g) ? e.g : 'rrrrrrrrrr' };
      }
    }
    return out;
  }
  function merge(a, b) {
    a = sanitize(a); b = sanitize(b);
    const newer = a.ts >= b.ts ? a : b;
    const out = Object.assign({}, newer);
    out.history = Object.assign({}, b.history, a.history);
    out.seenHelp = a.seenHelp || b.seenHelp;
    out.favAsked = a.favAsked || b.favAsked;
    return out;
  }

  const Store = {
    data: defaults(),
    _timer: null,
    sanitize, merge,
    _readLocal() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } },
    _writeLocal(s) { try { localStorage.setItem(KEY, s); } catch (e) {} },
    async load(vkx) {
      let d = this._readLocal();
      if (vkx && vkx.ready) {
        try { const v = await vkx.storageGet(KEY); if (v) d = merge(d, JSON.parse(v)); } catch (e) {}
      }
      this.data = sanitize(d);
      return this.data;
    },
    save(vkx, immediate) {
      this.data.ts = Date.now();
      const s = JSON.stringify(this.data);
      this._writeLocal(s);
      if (vkx && vkx.ready) {
        clearTimeout(this._timer);
        if (immediate) { try { vkx.storageSet(KEY, s); } catch (e) {} }
        else this._timer = setTimeout(() => { try { vkx.storageSet(KEY, s); } catch (e) {} }, 400);
      }
    }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = { Store };
  else root.Store = Store;
})(typeof window !== 'undefined' ? window : globalThis);
