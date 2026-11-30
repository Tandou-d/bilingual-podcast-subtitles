(function () {
  'use strict';

  const { STORAGE_KEY, ENGINE_OPTIONS, TARGET_LANGUAGES, mergeSettings } = globalThis.YTBS_CONFIG;

  const els = {
    enabledToggle: document.getElementById('enabledToggle'),
    openOptionsBtn: document.getElementById('openOptionsBtn'),
    openFullOptionsBtn: document.getElementById('openFullOptionsBtn'),
    goConfigApiBtn: document.getElementById('goConfigApiBtn'),
    statusDot: document.getElementById('statusDot'),
    statusText: document.getElementById('statusText'),
    videoControls: document.getElementById('videoControls'),
    trackSelect: document.getElementById('trackSelect'),
    openPipBtn: document.getElementById('openPipBtn'),
    toggleDrawerBtn: document.getElementById('toggleDrawerBtn'),
    exportSrtBtn: document.getElementById('exportSrtBtn'),
    reloadBtn: document.getElementById('reloadBtn'),
    engineSelect: document.getElementById('engineSelect'),
    targetLangSelect: document.getElementById('targetLangSelect'),
    apiHint: document.getElementById('apiHint'),
    displayModeGroup: document.getElementById('displayModeGroup'),
    autoPopoutToggle: document.getElementById('autoPopoutToggle'),
    enableAllSitesToggle: document.getElementById('enableAllSitesToggle'),
    smartMergeToggle: document.getElementById('smartMergeToggle'),
    hoverPauseToggle: document.getElementById('hoverPauseToggle'),
    hideNativeToggle: document.getElementById('hideNativeToggle'),
    transSizeRange: document.getElementById('transSizeRange'),
    transSizeVal: document.getElementById('transSizeVal'),
    origSizeRange: document.getElementById('origSizeRange'),
    origSizeVal: document.getElementById('origSizeVal'),
    bgOpacityRange: document.getElementById('bgOpacityRange'),
    bgOpacityVal: document.getElementById('bgOpacityVal'),
    colorSwatches: document.getElementById('colorSwatches')
  };

  let currentSettings = mergeSettings({});
  let activeTabId = null;

  function populateStaticOptions() {
    els.engineSelect.innerHTML = '';
    ENGINE_OPTIONS.forEach((eng) => {
      const opt = document.createElement('option');
      opt.value = eng.id;
      opt.textContent = `${eng.name} (${eng.badge})`;
      els.engineSelect.appendChild(opt);
    });

    els.targetLangSelect.innerHTML = '';
    TARGET_LANGUAGES.forEach((lang) => {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = lang.label;
      els.targetLangSelect.appendChild(opt);
    });
  }

  function needsApiKeyHint(settings) {
    if (settings.engine === 'openai') {
      const base = (settings.openai.baseUrl || '').trim();
      const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(base);
      return !isLocal && !(settings.openai.apiKey || '').trim();
    }
    if (settings.engine === 'gemini') {
      return !(settings.gemini.apiKey || '').trim();
    }
    return false;
  }

  function renderSettings(settings) {
    currentSettings = mergeSettings(settings);
    els.enabledToggle.checked = Boolean(currentSettings.enabled);
    els.engineSelect.value = currentSettings.engine;
    els.targetLangSelect.value = currentSettings.targetLang;
    els.apiHint.hidden = !needsApiKeyHint(currentSettings);

    els.autoPopoutToggle.checked = Boolean(currentSettings.autoPopoutOnMinimize);
    els.enableAllSitesToggle.checked = Boolean(currentSettings.enableAllSites);
    els.smartMergeToggle.checked = Boolean(currentSettings.smartMerge);
    els.hoverPauseToggle.checked = Boolean(currentSettings.hoverToPause);
    els.hideNativeToggle.checked = Boolean(currentSettings.hideNativeCaptions);

    els.transSizeRange.value = String(currentSettings.transFontSize);
    els.transSizeVal.textContent = `${currentSettings.transFontSize}px`;
    els.origSizeRange.value = String(currentSettings.origFontSize);
    els.origSizeVal.textContent = `${currentSettings.origFontSize}px`;

    const opacityPct = Math.round(Number(currentSettings.bgOpacity) * 100);
    els.bgOpacityRange.value = String(opacityPct);
    els.bgOpacityVal.textContent = `${opacityPct}%`;

    els.displayModeGroup.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === currentSettings.displayMode);
    });

    els.colorSwatches.querySelectorAll('.swatch').forEach((sw) => {
      sw.classList.toggle(
        'active',
        sw.dataset.color.toUpperCase() === (currentSettings.transColor || '').toUpperCase()
      );
    });
  }

  async function savePartial(partial) {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    const current = mergeSettings(stored[STORAGE_KEY]);
    const next = mergeSettings({
      ...current,
      ...partial,
      openai: {
        ...current.openai,
        ...(partial.openai || {})
      },
      gemini: {
        ...current.gemini,
        ...(partial.gemini || {})
      }
    });
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
    renderSettings(next);
  }

  async function sendToActiveTab(message) {
    if (!activeTabId) return null;
    try {
      return await chrome.tabs.sendMessage(activeTabId, message);
    } catch (_) {
      return null;
    }
  }

  async function refreshTabStatus() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) {
        els.statusText.textContent = '请打开 YouTube 视频页面';
        els.videoControls.hidden = true;
        return;
      }

      activeTabId = tab.id;
      const status = await sendToActiveTab({ type: 'GET_TAB_STATUS' });
      if (!status || !status.ok) {
        els.statusDot.className = 'status-dot';
        els.statusText.textContent = '打开 YouTube 或任意带字幕视频页面即可启用';
        els.videoControls.hidden = true;
        return;
      }

      if (!status.videoId && !status.hasVideo) {
        els.statusDot.className = 'status-dot';
        els.statusText.textContent = status.isYouTube
          ? '当前在 YouTube 浏览页，点开任意视频即生效'
          : '当前页面暂未检测到视频播放器';
        els.videoControls.hidden = true;
        return;
      }

      if (status.lastError) {
        els.statusDot.className = 'status-dot err';
      } else if (status.totalCues > 0 || status.domMode) {
        els.statusDot.className = 'status-dot ok';
      } else {
        els.statusDot.className = 'status-dot warn';
      }

      els.statusText.textContent = status.statusText || '已连接视频播放器';
      els.videoControls.hidden = false;

      els.trackSelect.innerHTML = '';
      if (Array.isArray(status.tracks) && status.tracks.length > 0) {
        status.tracks.forEach((t) => {
          const opt = document.createElement('option');
          opt.value = t.trackKey;
          opt.textContent = `源轨道：${t.name || t.languageCode}${t.kind === 'asr' ? ' (自动)' : ''}`;
          if (t.trackKey === status.selectedTrackKey) opt.selected = true;
          els.trackSelect.appendChild(opt);
        });
        els.trackSelect.hidden = false;
      } else {
        els.trackSelect.hidden = true;
      }
    } catch (_) {
      els.statusText.textContent = '打开任意 YouTube 视频即可自动启用';
      els.videoControls.hidden = true;
    }
  }

  function bindEvents() {
    const openOpts = () => chrome.runtime.openOptionsPage();
    els.openOptionsBtn.addEventListener('click', openOpts);
    els.openFullOptionsBtn.addEventListener('click', openOpts);
    els.goConfigApiBtn.addEventListener('click', openOpts);

    els.enabledToggle.addEventListener('change', () => {
      savePartial({ enabled: els.enabledToggle.checked });
    });

    els.engineSelect.addEventListener('change', () => {
      savePartial({ engine: els.engineSelect.value });
    });

    els.targetLangSelect.addEventListener('change', () => {
      savePartial({ targetLang: els.targetLangSelect.value });
    });

    els.displayModeGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      savePartial({ displayMode: btn.dataset.mode });
    });

    els.autoPopoutToggle.addEventListener('change', () => {
      savePartial({ autoPopoutOnMinimize: els.autoPopoutToggle.checked });
    });

    els.enableAllSitesToggle.addEventListener('change', () => {
      savePartial({ enableAllSites: els.enableAllSitesToggle.checked });
    });

    els.smartMergeToggle.addEventListener('change', () => {
      savePartial({ smartMerge: els.smartMergeToggle.checked });
    });

    els.hoverPauseToggle.addEventListener('change', () => {
      savePartial({ hoverToPause: els.hoverPauseToggle.checked });
    });

    els.hideNativeToggle.addEventListener('change', () => {
      savePartial({ hideNativeCaptions: els.hideNativeToggle.checked });
    });

    els.transSizeRange.addEventListener('input', () => {
      const v = Number(els.transSizeRange.value);
      els.transSizeVal.textContent = `${v}px`;
      savePartial({ transFontSize: v });
    });

    els.origSizeRange.addEventListener('input', () => {
      const v = Number(els.origSizeRange.value);
      els.origSizeVal.textContent = `${v}px`;
      savePartial({ origFontSize: v });
    });

    els.bgOpacityRange.addEventListener('input', () => {
      const pct = Number(els.bgOpacityRange.value);
      els.bgOpacityVal.textContent = `${pct}%`;
      savePartial({ bgOpacity: Number((pct / 100).toFixed(2)) });
    });

    els.colorSwatches.addEventListener('click', (e) => {
      const sw = e.target.closest('.swatch[data-color]');
      if (!sw) return;
      savePartial({ transColor: sw.dataset.color });
    });

    els.trackSelect.addEventListener('change', async () => {
      await sendToActiveTab({ type: 'SELECT_TRACK', trackKey: els.trackSelect.value });
      setTimeout(refreshTabStatus, 500);
    });

    els.openPipBtn.addEventListener('click', async () => {
      if (activeTabId) {
        await chrome.runtime.sendMessage({
          type: 'OPEN_STANDALONE_PIP',
          tabId: activeTabId,
          autoOpened: false
        });
      }
      window.close();
    });

    els.toggleDrawerBtn.addEventListener('click', async () => {
      await sendToActiveTab({ type: 'TOGGLE_DRAWER' });
      window.close();
    });

    els.exportSrtBtn.addEventListener('click', async () => {
      await sendToActiveTab({ type: 'EXPORT_SRT' });
    });

    els.reloadBtn.addEventListener('click', async () => {
      await sendToActiveTab({ type: 'RELOAD_SUBTITLES' });
      setTimeout(refreshTabStatus, 600);
    });
  }

  async function init() {
    populateStaticOptions();
    bindEvents();
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    renderSettings(stored[STORAGE_KEY] || {});
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes[STORAGE_KEY]) {
        renderSettings(changes[STORAGE_KEY].newValue || {});
      }
    });
    await refreshTabStatus();
  }

  init();
})();
