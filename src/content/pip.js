(function (root) {
  'use strict';

  function formatTime(sec) {
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  const PIP_STYLES = `
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif;
      -webkit-font-smoothing: antialiased;
      overflow: hidden;
      user-select: text;
    }
    .pip-root {
      position: relative;
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      color: #f5f5f7;
      background:
        radial-gradient(ellipse at 18% 12%, rgba(120, 175, 255, 0.22), transparent 52%),
        radial-gradient(ellipse at 86% 88%, rgba(168, 130, 255, 0.18), transparent 54%),
        linear-gradient(160deg, #252932 0%, #1b1f27 52%, #161920 100%);
      transition: background 0.25s ease, color 0.25s ease;
    }
    .pip-root.theme-light-glass {
      color: #1d1d1f;
      background:
        radial-gradient(ellipse at 16% 10%, rgba(147, 197, 253, 0.34), transparent 54%),
        radial-gradient(ellipse at 86% 90%, rgba(196, 181, 253, 0.28), transparent 56%),
        linear-gradient(160deg, #f5f7fb 0%, #eaedf4 54%, #e4e8f0 100%);
    }
    .pip-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 11px;
      background: rgba(255, 255, 255, 0.08);
      backdrop-filter: blur(24px) saturate(185%);
      -webkit-backdrop-filter: blur(24px) saturate(185%);
      border-bottom: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
      flex-shrink: 0;
    }
    .theme-light-glass .pip-bar {
      background: rgba(255, 255, 255, 0.56);
      border-bottom: 1px solid rgba(0, 0, 0, 0.08);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85);
    }
    .pip-meta {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      flex: 1;
    }
    .pip-badge {
      padding: 2px 7px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.15);
      border: 1px solid rgba(255, 255, 255, 0.22);
      color: #f5f5f7;
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.02em;
      flex-shrink: 0;
    }
    .theme-light-glass .pip-badge {
      background: rgba(0, 0, 0, 0.06);
      border-color: rgba(0, 0, 0, 0.09);
      color: #1d1d1f;
    }
    .pip-title {
      font-size: 11.5px;
      font-weight: 500;
      color: rgba(245, 245, 247, 0.82);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .theme-light-glass .pip-title {
      color: rgba(29, 29, 31, 0.78);
    }
    .pip-time {
      font-size: 11px;
      color: rgba(245, 245, 247, 0.5);
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }
    .theme-light-glass .pip-time {
      color: rgba(29, 29, 31, 0.48);
    }
    .pip-controls {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .pip-btn {
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.09);
      color: rgba(245, 245, 247, 0.92);
      border-radius: 7px;
      height: 23px;
      padding: 0 7px;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12);
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
    }
    .pip-btn:hover {
      background: rgba(255, 255, 255, 0.2);
      border-color: rgba(255, 255, 255, 0.34);
      color: #ffffff;
    }
    .pip-btn:active {
      transform: scale(0.96);
    }
    .theme-light-glass .pip-btn {
      border-color: rgba(0, 0, 0, 0.1);
      background: rgba(255, 255, 255, 0.65);
      color: #1d1d1f;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 1px 2px rgba(0, 0, 0, 0.05);
    }
    .theme-light-glass .pip-btn:hover {
      background: rgba(255, 255, 255, 0.92);
      border-color: rgba(0, 0, 0, 0.18);
      color: #000000;
    }
    .pip-body {
      flex: 1;
      overflow-y: auto;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .pip-body::-webkit-scrollbar { width: 5px; }
    .pip-body::-webkit-scrollbar-thumb {
      background: rgba(255, 255, 255, 0.2);
      border-radius: 999px;
    }
    .theme-light-glass .pip-body::-webkit-scrollbar-thumb {
      background: rgba(0, 0, 0, 0.16);
    }
    .pip-body.mode-single {
      justify-content: center;
      align-items: center;
      text-align: center;
      overflow: hidden;
      padding: 10px 14px;
    }
    .pip-single-card {
      width: 100%;
      padding: 10px 16px;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.07);
      backdrop-filter: blur(22px) saturate(180%);
      -webkit-backdrop-filter: blur(22px) saturate(180%);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 6px 20px rgba(0, 0, 0, 0.16);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .theme-light-glass .pip-single-card {
      background: rgba(255, 255, 255, 0.62);
      border-color: rgba(255, 255, 255, 0.85);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 6px 20px rgba(15, 23, 42, 0.07);
    }
    .pip-single-trans {
      font-size: var(--pip-trans-size, 20px);
      font-weight: 600;
      color: var(--pip-trans-color, #ffffff);
      line-height: 1.42;
      word-break: break-word;
    }
    .theme-light-glass .pip-single-trans,
    .theme-light-glass .pip-feed-trans {
      color: #111827;
    }
    .pip-single-orig {
      font-size: var(--pip-orig-size, 14px);
      color: var(--pip-orig-color, rgba(235, 240, 248, 0.78));
      line-height: 1.38;
      word-break: break-word;
    }
    .theme-light-glass .pip-single-orig,
    .theme-light-glass .pip-feed-orig {
      color: rgba(29, 29, 31, 0.64);
    }
    .pip-empty {
      margin: auto;
      text-align: center;
      color: rgba(245, 245, 247, 0.55);
      font-size: 13px;
    }
    .theme-light-glass .pip-empty {
      color: rgba(29, 29, 31, 0.52);
    }
    .pip-feed-item {
      padding: 8px 12px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.05);
      backdrop-filter: blur(18px) saturate(170%);
      -webkit-backdrop-filter: blur(18px) saturate(170%);
      border: 1px solid rgba(255, 255, 255, 0.08);
      cursor: pointer;
      transition: background 0.16s ease, border-color 0.16s ease, opacity 0.16s ease;
    }
    .theme-light-glass .pip-feed-item {
      background: rgba(255, 255, 255, 0.45);
      border-color: rgba(255, 255, 255, 0.65);
    }
    .pip-feed-item:hover {
      background: rgba(255, 255, 255, 0.11);
    }
    .theme-light-glass .pip-feed-item:hover {
      background: rgba(255, 255, 255, 0.75);
    }
    .pip-feed-item.past {
      opacity: 0.62;
    }
    .pip-feed-item.current {
      opacity: 1;
      background: rgba(255, 255, 255, 0.13);
      border-color: rgba(255, 255, 255, 0.28);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 4px 14px rgba(0, 0, 0, 0.14);
    }
    .theme-light-glass .pip-feed-item.current {
      background: rgba(255, 255, 255, 0.82);
      border-color: rgba(10, 132, 255, 0.35);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 4px 14px rgba(15, 23, 42, 0.08);
    }
    .pip-feed-head {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 3px;
    }
    .pip-feed-ts {
      font-size: 10.5px;
      color: #64d2ff;
      font-variant-numeric: tabular-nums;
      font-weight: 600;
    }
    .theme-light-glass .pip-feed-ts {
      color: #007aff;
    }
    .pip-feed-trans {
      font-size: var(--pip-trans-size, 18px);
      font-weight: 600;
      color: var(--pip-trans-color, #ffffff);
      line-height: 1.42;
    }
    .pip-feed-orig {
      font-size: var(--pip-orig-size, 13px);
      color: var(--pip-orig-color, rgba(235, 240, 248, 0.74));
      line-height: 1.38;
      margin-top: 2px;
    }
  `;

  class DocumentPipController {
    constructor(callbacks = {}) {
      this.callbacks = callbacks;
      this.pipWin = null;
      this.tickTimer = null;
      this.mode = 'podcast';
      this.theme = 'dark-glass';
      this.fontScale = 0;
      this.lastRenderSig = '';
      this.els = null;
    }

    isSupported() {
      return Boolean(
        typeof window !== 'undefined' &&
          window.documentPictureInPicture &&
          typeof window.documentPictureInPicture.requestWindow === 'function'
      );
    }

    isOpen() {
      return Boolean(this.pipWin && !this.pipWin.closed);
    }

    close() {
      if (this.tickTimer && this.pipWin) {
        try {
          this.pipWin.clearInterval(this.tickTimer);
        } catch (_) {
          // ignore
        }
      }
      this.tickTimer = null;
      if (this.pipWin && !this.pipWin.closed) {
        try {
          this.pipWin.close();
        } catch (_) {
          // ignore
        }
      }
      this.pipWin = null;
      this.els = null;
      this.lastRenderSig = '';
    }

    async open(initialState = {}) {
      if (!this.isSupported()) {
        return { ok: false, reason: 'UNSUPPORTED' };
      }
      if (this.isOpen()) {
        try {
          this.pipWin.focus();
        } catch (_) {
          // ignore
        }
        return { ok: true };
      }

      this.mode = initialState.pipMode || 'podcast';
      this.theme = (initialState.settings && initialState.settings.pipTheme) || 'dark-glass';
      const height = this.mode === 'single' ? 148 : 276;

      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 590,
          height
        });
        this.pipWin = pipWin;
        this.buildDom(pipWin);
        this.lastRenderSig = '';
        this.update(initialState);

        this.tickTimer = pipWin.setInterval(() => {
          if (typeof this.callbacks.onTick === 'function') {
            this.callbacks.onTick();
          }
        }, 150);

        pipWin.addEventListener('pagehide', () => {
          this.tickTimer = null;
          this.pipWin = null;
          this.els = null;
          this.lastRenderSig = '';
          if (typeof this.callbacks.onClose === 'function') {
            this.callbacks.onClose();
          }
        });

        return { ok: true };
      } catch (err) {
        return { ok: false, reason: err && err.message ? err.message : String(err) };
      }
    }

    buildDom(win) {
      const doc = win.document;
      doc.title = '双语播客字幕 · 始终置顶';

      const style = doc.createElement('style');
      style.textContent = PIP_STYLES;
      doc.head.appendChild(style);

      const rootEl = doc.createElement('div');
      rootEl.className = `pip-root theme-${this.theme}`;

      const bar = doc.createElement('div');
      bar.className = 'pip-bar';

      const meta = doc.createElement('div');
      meta.className = 'pip-meta';

      const badge = doc.createElement('span');
      badge.className = 'pip-badge';
      badge.textContent = '播客字幕';

      const titleEl = doc.createElement('span');
      titleEl.className = 'pip-title';
      titleEl.textContent = '等待视频播放…';

      const timeEl = doc.createElement('span');
      timeEl.className = 'pip-time';
      timeEl.textContent = '00:00';

      meta.appendChild(badge);
      meta.appendChild(titleEl);
      meta.appendChild(timeEl);

      const controls = doc.createElement('div');
      controls.className = 'pip-controls';

      const mkBtn = (label, title, onClick) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'pip-btn';
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', onClick);
        return b;
      };

      const rewindBtn = mkBtn('-5s', '后退 5 秒', () => this.callbacks.onSeekDelta?.(-5));
      const playBtn = mkBtn('⏯', '播放 / 暂停', () => this.callbacks.onTogglePlay?.());
      const fwdBtn = mkBtn('+5s', '前进 5 秒', () => this.callbacks.onSeekDelta?.(5));
      const smallerBtn = mkBtn('A-', '减小字号', () => {
        this.fontScale = Math.max(-6, this.fontScale - 2);
        this.lastRenderSig = '';
        this.callbacks.onTick?.();
      });
      const largerBtn = mkBtn('A+', '增大字号', () => {
        this.fontScale = Math.min(10, this.fontScale + 2);
        this.lastRenderSig = '';
        this.callbacks.onTick?.();
      });
      const themeBtn = mkBtn(
        this.theme === 'light-glass' ? '深色' : '浅色',
        '切换 Apple 浅色 / 深色毛玻璃',
        () => {
          this.theme = this.theme === 'light-glass' ? 'dark-glass' : 'light-glass';
          rootEl.className = `pip-root theme-${this.theme}`;
          themeBtn.textContent = this.theme === 'light-glass' ? '深色' : '浅色';
          this.callbacks.onThemeChange?.(this.theme);
        }
      );
      const modeBtn = mkBtn(
        this.mode === 'podcast' ? '极简条' : '播客流',
        '切换单句极简模式 / 播客多句滚动模式',
        () => {
          this.mode = this.mode === 'podcast' ? 'single' : 'podcast';
          modeBtn.textContent = this.mode === 'podcast' ? '极简条' : '播客流';
          this.lastRenderSig = '';
          this.callbacks.onModeChange?.(this.mode);
          this.callbacks.onTick?.();
        }
      );

      controls.appendChild(rewindBtn);
      controls.appendChild(playBtn);
      controls.appendChild(fwdBtn);
      controls.appendChild(smallerBtn);
      controls.appendChild(largerBtn);
      controls.appendChild(themeBtn);
      controls.appendChild(modeBtn);

      bar.appendChild(meta);
      bar.appendChild(controls);

      const body = doc.createElement('div');
      body.className = 'pip-body';

      rootEl.appendChild(bar);
      rootEl.appendChild(body);
      doc.body.replaceChildren(rootEl);

      this.els = {
        rootEl,
        titleEl,
        timeEl,
        playBtn,
        themeBtn,
        modeBtn,
        body
      };
    }

    update(state) {
      if (!this.isOpen() || !this.els) return;
      const doc = this.pipWin.document;
      const {
        videoTitle = '',
        currentTime = 0,
        duration = 0,
        paused = false,
        statusText = '',
        activeCue = null,
        recentCues = [],
        settings = {}
      } = state || {};

      this.els.titleEl.textContent = videoTitle || '双语播客字幕';
      this.els.timeEl.textContent =
        duration > 0 ? `${formatTime(currentTime)} / ${formatTime(duration)}` : formatTime(currentTime);
      this.els.playBtn.textContent = paused ? '▶' : '⏸';

      const baseTrans = Math.max(13, (Number(settings.transFontSize) || 20) - 2 + this.fontScale);
      const baseOrig = Math.max(11, (Number(settings.origFontSize) || 14) - 1 + Math.round(this.fontScale * 0.7));
      this.els.rootEl.style.setProperty('--pip-trans-size', `${baseTrans}px`);
      this.els.rootEl.style.setProperty('--pip-orig-size', `${baseOrig}px`);
      this.els.rootEl.style.setProperty('--pip-trans-color', settings.transColor || '#ffffff');
      this.els.rootEl.style.setProperty('--pip-orig-color', settings.origColor || 'rgba(235, 240, 248, 0.78)');

      const displayMode = settings.displayMode || 'bilingual-trans-top';
      const showTrans = displayMode !== 'orig-only';
      const showOrig = displayMode !== 'trans-only';

      const sig = JSON.stringify({
        m: this.mode,
        th: this.theme,
        dm: displayMode,
        fs: this.fontScale,
        a: activeCue ? `${activeCue.id}:${activeCue.translation}:${activeCue.text}` : '',
        r:
          this.mode === 'podcast'
            ? recentCues.map((c) => `${c.id}:${c.isCurrent ? 1 : 0}:${c.translation}:${c.text}`)
            : [],
        st: !activeCue && recentCues.length === 0 ? statusText : ''
      });
      if (sig === this.lastRenderSig) return;
      this.lastRenderSig = sig;

      const body = this.els.body;
      body.className = `pip-body mode-${this.mode}`;
      body.replaceChildren();

      if (this.mode === 'single') {
        if (!activeCue || !activeCue.text) {
          const empty = doc.createElement('div');
          empty.className = 'pip-empty';
          empty.textContent = statusText || '等待下一句字幕…';
          body.appendChild(empty);
          return;
        }

        const card = doc.createElement('div');
        card.className = 'pip-single-card';

        const transEl = doc.createElement('div');
        transEl.className = 'pip-single-trans';
        transEl.textContent = activeCue.translation || '翻译中…';

        const origEl = doc.createElement('div');
        origEl.className = 'pip-single-orig';
        origEl.textContent = activeCue.text;

        if (displayMode === 'bilingual-orig-top') {
          if (showOrig) card.appendChild(origEl);
          if (showTrans) card.appendChild(transEl);
        } else {
          if (showTrans) card.appendChild(transEl);
          if (showOrig) card.appendChild(origEl);
        }
        body.appendChild(card);
        return;
      }

      const items = recentCues.length > 0 ? recentCues : activeCue ? [{ ...activeCue, isCurrent: true }] : [];
      if (items.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'pip-empty';
        empty.textContent = statusText || '等待字幕同步…';
        body.appendChild(empty);
        return;
      }

      let currentNode = null;
      for (const item of items) {
        const card = doc.createElement('div');
        card.className = `pip-feed-item ${item.isCurrent ? 'current' : 'past'}`;
        card.title = '点击跳转到此句';
        card.addEventListener('click', () => {
          if (typeof item.start === 'number') {
            this.callbacks.onSeekTo?.(item.start);
          }
        });

        const head = doc.createElement('div');
        head.className = 'pip-feed-head';
        const ts = doc.createElement('span');
        ts.className = 'pip-feed-ts';
        ts.textContent = formatTime(item.start);
        head.appendChild(ts);
        card.appendChild(head);

        const transEl = doc.createElement('div');
        transEl.className = 'pip-feed-trans';
        transEl.textContent = item.translation || '翻译中…';

        const origEl = doc.createElement('div');
        origEl.className = 'pip-feed-orig';
        origEl.textContent = item.text;

        if (displayMode === 'bilingual-orig-top') {
          if (showOrig) card.appendChild(origEl);
          if (showTrans) card.appendChild(transEl);
        } else {
          if (showTrans) card.appendChild(transEl);
          if (showOrig) card.appendChild(origEl);
        }

        if (item.isCurrent) currentNode = card;
        body.appendChild(card);
      }

      if (currentNode) {
        currentNode.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  root.YTBS_PIP = {
    DocumentPipController
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
