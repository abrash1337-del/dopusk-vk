// ============================================================
// ДОТОЧИ - vk.js
// Thin, fully guarded adapter around VK Bridge. Outside VK (local test, any
// browser) "ready" stays false and every method resolves { ok:false } -
// the game then uses its non-VK fallbacks (Web Share / clipboard).
//
// Methods used (all official VK Bridge): VKWebAppInit, VKWebAppGetLaunchParams,
// VKWebAppStorageGet/Set, VKWebAppShowStoryBox, VKWebAppShowWallPostBox,
// VKWebAppShowInviteBox, VKWebAppAddToFavorites, VKWebAppShowLeaderBoardBox,
// VKWebAppCopyText, VKWebAppTapticImpactOccurred/NotificationOccurred,
// VKWebAppCheckNativeAds / VKWebAppShowNativeAds (rewarded + interstitial ads), VKWebAppShowOrderBox (votes).
// None of them sends analytics; nothing leaves the device except what the
// user explicitly shares.
// ============================================================
(function (root) {
  'use strict';
  const cfg = () => (root.DOPUSK_CONFIG || {});
  const log = (...a) => { if (cfg().DEBUG) try { console.log('[vk]', ...a); } catch (e) {} };

  const VKX = {
    ready: false,
    bridge: null,
    launch: null,

    async init() {
      const b = root.vkBridge;
      if (!b || typeof b.send !== 'function') return false;
      // Not inside VK (no launch params, not in an iframe/webview): skip the 2.5 s wait.
      const hasParams = /[?&]vk_/.test((root.location && root.location.search) || '');
      const embedded = !!(root.parent && root.parent !== root) || !!root.AndroidBridge || !!(root.webkit && root.webkit.messageHandlers && root.webkit.messageHandlers.VKWebAppClose);
      if (!hasParams && !embedded) return false;
      try {
        // Outside a VK iframe the promise never settles - race it.
        await Promise.race([
          b.send('VKWebAppInit', {}),
          new Promise((_, rej) => setTimeout(() => rej(new Error('vk init timeout')), 2500))
        ]);
        this.bridge = b; this.ready = true;
        try { this.launch = await b.send('VKWebAppGetLaunchParams', {}); } catch (e) { this.launch = null; }
        return true;
      } catch (e) { log('init failed', e && e.message); this.ready = false; return false; }
    },

    async _call(method, params, timeoutMs) {
      if (!this.ready) return { ok: false, reason: 'no-vk' };
      try {
        const p = this.bridge.send(method, params || {});
        const res = await (timeoutMs ? Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), timeoutMs))]) : p);
        log(method, 'ok', res);
        return { ok: true, res };
      } catch (e) {
        const code = e && e.error_data && (e.error_data.error_code || e.error_data.error_reason);
        log(method, 'fail', e);
        return { ok: false, reason: e && e.error_data ? String(code || 'error') : String((e && e.message) || e) };
      }
    },

    async storageGet(key) {
      const r = await this._call('VKWebAppStorageGet', { keys: [key] }, 4000);
      if (!r.ok || !r.res || !Array.isArray(r.res.keys)) return null;
      const e = r.res.keys.find(k => k.key === key);
      return e && e.value ? e.value : null;
    },
    storageSet(key, value) { return this._call('VKWebAppStorageSet', { key, value }, 4000); },

    appLink() { const id = cfg().VK_APP_ID; return id ? 'https://vk.com/app' + id : null; },

    async shareStory(dataUrl) {
      const params = { background_type: 'image', blob: dataUrl };
      const link = this.appLink();
      if (link) params.attachment = { text: 'play', type: 'url', url: link };
      return this._call('VKWebAppShowStoryBox', params);
    },
    shareWall(message) {
      const link = this.appLink();
      const params = { message };
      if (link) params.attachments = link;
      return this._call('VKWebAppShowWallPostBox', params);
    },
    invite() { return this._call('VKWebAppShowInviteBox', {}); },
    addToFavorites() { return this._call('VKWebAppAddToFavorites', {}); },
    leaderboard(points) { return this._call('VKWebAppShowLeaderBoardBox', { user_result: Math.max(0, Math.round(points || 0)) }); },
    copy(text) { return this._call('VKWebAppCopyText', { text }); },

    // ---- Paid items (VK votes). The server (see /vkpay-server) confirms the order; the client only
    // collects an order the server has marked chargeable, exactly once.
    payUrl() { return String(cfg().PAY_BACKEND_URL || '').replace(/\/+$/, ''); },
    payEnabled() { return this.ready && !!this.payUrl(); },
    async _api(pathAndQuery, method) {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const to = setTimeout(() => { try { ctl && ctl.abort(); } catch (e) {} }, 20000);   // free hosting may need a cold start
      try {
        const r = await fetch(this.payUrl() + pathAndQuery, { method: method || 'GET', headers: { 'X-VK-Params': String((root.location && root.location.search) || '').replace(/^\?/, '') }, signal: ctl ? ctl.signal : undefined });
        return r.ok ? await r.json() : null;
      } catch (e) { return null; } finally { clearTimeout(to); }
    },
    async pending(item) { const j = await this._api('/api/orders/pending' + (item ? '?item=' + encodeURIComponent(item) : '')); return j && j.order ? j.order : null; },
    async consume(orderId) { const j = await this._api('/api/orders/' + encodeURIComponent(orderId) + '/consume', 'POST'); return !!(j && j.order); },
    async buy(item) {
      if (!this.payEnabled()) return { ok: false, reason: 'no-pay' };
      const r = await this._call('VKWebAppShowOrderBox', { type: 'item', item }, 300000);
      if (!r.ok) return { ok: false, reason: r.reason };
      for (let i = 0; i < 6; i++) {   // VK already told the server; give it a moment to be readable
        const o = await this.pending(item); if (o) return { ok: true, order: o };
        await new Promise(res => setTimeout(res, 1500));
      }
      return { ok: false, reason: 'not-confirmed' };
    },

    // Native ads. fmt: 'reward' (player watches for a bonus) | 'interstitial'.
    // Resolves true only if the ad was really shown (for 'reward' - watched to the end).
    async adCheck(fmt) {
      const r = await this._call('VKWebAppCheckNativeAds', { ad_format: fmt }, 5000);
      return !!(r.ok && r.res && r.res.result);
    },
    async adShow(fmt) {
      if (!(await this.adCheck(fmt))) return false;
      const r = await this._call('VKWebAppShowNativeAds', { ad_format: fmt }, 120000);
      return !!(r.ok && r.res && r.res.result);
    },
    tap(style) { return this._call('VKWebAppTapticImpactOccurred', { style: style || 'light' }); },
    notify(type) { return this._call('VKWebAppTapticNotificationOccurred', { type: type || 'success' }); }
  };
  root.VKX = VKX;
})(typeof window !== 'undefined' ? window : globalThis);
