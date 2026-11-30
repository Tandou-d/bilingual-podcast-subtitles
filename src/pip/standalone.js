(function () {
  'use strict';

  const { STORAGE_KEY, mergeSettings } = globalThis.YTBS_CONFIG;

  const params = new URLSearchParams(location.search);
  let sourceTabId = Number(params.get('tabId')) || null;

  const els = {
    root: document.getElementById('pipRoot'),
    title: document.getElementById('pipTitle'),
    time: document.getElementById('pipTime'),
    body: document.getElementById('pipBody'),
    rewindBtn: document.getElementById('rewindBtn'),
    playBtn: document.getElementById('playBtn'),
    fwdBtn: document.getElementById('fwdBtn'),
    smallerBtn: document.getElementById('smallerBtn'),
    largerBtn: document.getElementById('largerBtn'),
    themeBtn: document.getElementById('themeBtn'),
    modeBtn: document.getElementById('modeBtn')
  };

  let mode = 'podcast';
  let theme = 'dark-glass';
  let fontScale = 0;
  let lastRenderSig = '';
  let lastState = null;

  function formatTime(sec) {
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function sendControl(action, value) {
    if (!sourceTabId) return;
    chrome.tabs
      .sendMessage(sourceTabId, {
        type: 'PIP_CONTROL',
        action,
        value
      })
      .catch(() => {});
  }

  function render(state) {
    if (!state) return;
    lastState = state;

    const {
      videoTitle = '',
      currentTime = 0,
      duration = 0,
      paused = false,
      statusText = '',
      activeCue = null,
      recentCues = [],
      settings = {}
    } = state;

    els.title.textContent = videoTitle || '双语播客字幕';
    els.time.textContent =
      duration > 0 ? `${formatTime(currentTime)} / ${formatTime(duration)}` : formatTime(currentTime);
    els.playBtn.textContent = paused ? '▶' : '⏸';
    els.modeBtn.textContent = mode === 'podcast' ? '极简条' : '播客流';
    els.themeBtn.textContent = theme === 'light-glass' ? '深色' : '浅色';
    els.root.className = `pip-root theme-${theme}`;

    const baseTrans = Math.max(13, (Number(settings.transFontSize) || 20) - 2 + fontScale);
    const baseOrig = Math.max(11, (Number(settings.origFontSize) || 14) - 1 + Math.round(fontScale * 0.7));
    els.root.style.setProperty('--pip-trans-size', `${baseTrans}px`);
    els.root.style.setProperty('--pip-orig-size', `${baseOrig}px`);
    els.root.style.setProperty('--pip-trans-color', settings.transColor || '#ffffff');
    els.root.style.setProperty('--pip-orig-color', settings.origColor || '#94a3b8');

    const displayMode = settings.displayMode || 'bilingual-trans-top';
    const showTrans = displayMode !== 'orig-only';
    const showOrig = displayMode !== 'trans-only';

    const sig = JSON.stringify({
      m: mode,
      dm: displayMode,
      fs: fontScale,
      a: activeCue ? `${activeCue.id}:${activeCue.translation}:${activeCue.text}` : '',
      r:
        mode === 'podcast'
          ? recentCues.map((c) => `${c.id}:${c.isCurrent ? 1 : 0}:${c.translation}:${c.text}`)
          : [],
      st: !activeCue && recentCues.length === 0 ? statusText : ''
    });
    if (sig === lastRenderSig) return;
    lastRenderSig = sig;

    els.body.className = `pip-body mode-${mode}`;
    els.body.replaceChildren();

    if (mode === 'single') {
      if (!activeCue || !activeCue.text) {
        const empty = document.createElement('div');
        empty.className = 'pip-empty';
        empty.textContent = statusText || '等待下一句字幕…';
        els.body.appendChild(empty);
        return;
      }

      const card = document.createElement('div');
      card.className = 'pip-single-card';

      const transEl = document.createElement('div');
      transEl.className = 'pip-single-trans';
      transEl.textContent = activeCue.translation || '翻译中…';

      const origEl = document.createElement('div');
      origEl.className = 'pip-single-orig';
      origEl.textContent = activeCue.text;

      if (displayMode === 'bilingual-orig-top') {
        if (showOrig) card.appendChild(origEl);
        if (showTrans) card.appendChild(transEl);
      } else {
        if (showTrans) card.appendChild(transEl);
        if (showOrig) card.appendChild(origEl);
      }
      els.body.appendChild(card);
      return;
    }

    const items = recentCues.length > 0 ? recentCues : activeCue ? [{ ...activeCue, isCurrent: true }] : [];
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'pip-empty';
      empty.textContent = statusText || '等待字幕同步…';
      els.body.appendChild(empty);
      return;
    }

    let currentNode = null;
    for (const item of items) {
      const card = document.createElement('div');
      card.className = `pip-feed-item ${item.isCurrent ? 'current' : 'past'}`;
      card.title = '点击跳转到此句';
      card.addEventListener('click', () => {
        if (typeof item.start === 'number') {
          sendControl('SEEK_TO', item.start);
        }
      });

      const head = document.createElement('div');
      head.className = 'pip-feed-head';
      const ts = document.createElement('span');
      ts.className = 'pip-feed-ts';
      ts.textContent = formatTime(item.start);
      head.appendChild(ts);
      card.appendChild(head);

      const transEl = document.createElement('div');
      transEl.className = 'pip-feed-trans';
      transEl.textContent = item.translation || '翻译中…';

      const origEl = document.createElement('div');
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
      els.body.appendChild(card);
    }

    if (currentNode) {
      currentNode.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  async function pollSourceTab() {
    if (!sourceTabId) return;
    try {
      const res = await chrome.tabs.sendMessage(sourceTabId, { type: 'GET_PIP_STATE' });
      if (res && res.ok && res.state) {
        render(res.state);
      }
    } catch (_) {
      els.title.textContent = '源视频标签页已关闭或未响应';
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'PIP_STATE_PUSH') {
      if (!sourceTabId || msg.tabId === sourceTabId) {
        sourceTabId = msg.tabId || sourceTabId;
        render(msg.state);
      }
    } else if (msg.type === 'CLOSE_STANDALONE_PIP') {
      if (!msg.tabId || msg.tabId === sourceTabId) {
        window.close();
      }
    }
  });

  els.rewindBtn.addEventListener('click', () => sendControl('SEEK_DELTA', -5));
  els.playBtn.addEventListener('click', () => sendControl('TOGGLE_PLAY'));
  els.fwdBtn.addEventListener('click', () => sendControl('SEEK_DELTA', 5));
  els.smallerBtn.addEventListener('click', () => {
    fontScale = Math.max(-6, fontScale - 2);
    lastRenderSig = '';
    if (lastState) render(lastState);
  });
  els.largerBtn.addEventListener('click', () => {
    fontScale = Math.min(10, fontScale + 2);
    lastRenderSig = '';
    if (lastState) render(lastState);
  });
  els.themeBtn.addEventListener('click', async () => {
    theme = theme === 'light-glass' ? 'dark-glass' : 'light-glass';
    els.root.className = `pip-root theme-${theme}`;
    els.themeBtn.textContent = theme === 'light-glass' ? '深色' : '浅色';
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    const next = mergeSettings({ ...(stored[STORAGE_KEY] || {}), pipTheme: theme });
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
  });
  els.modeBtn.addEventListener('click', async () => {
    mode = mode === 'podcast' ? 'single' : 'podcast';
    lastRenderSig = '';
    if (lastState) render(lastState);
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    const next = mergeSettings({ ...(stored[STORAGE_KEY] || {}), pipMode: mode });
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
  });

  async function init() {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    const settings = mergeSettings(stored[STORAGE_KEY]);
    mode = settings.pipMode || 'podcast';
    theme = settings.pipTheme || 'dark-glass';
    els.root.className = `pip-root theme-${theme}`;
    await pollSourceTab();
    setInterval(pollSourceTab, 250);
  }

  init();
})();
