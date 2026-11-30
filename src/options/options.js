(function () {
  'use strict';

  const {
    STORAGE_KEY,
    ENGINE_OPTIONS,
    TARGET_LANGUAGES,
    LLM_PRESETS,
    DEFAULT_SETTINGS,
    mergeSettings
  } = globalThis.YTBS_CONFIG;

  const $ = (id) => document.getElementById(id);

  let state = mergeSettings({});
  let bannerTimer = null;
  let autoSaveTimer = null;

  function scheduleAutoSave() {
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
      saveAll(true);
    }, 350);
  }

  function showBanner(text) {
    const el = $('saveBanner');
    el.textContent = text;
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => {
      el.textContent = '';
    }, 2600);
  }

  function buildStaticUi() {
    // Engine cards
    const grid = $('engineGrid');
    grid.innerHTML = '';
    ENGINE_OPTIONS.forEach((eng) => {
      const card = document.createElement('div');
      card.className = 'engine-card';
      card.dataset.engine = eng.id;
      card.innerHTML = `
        <div class="engine-card-top">
          <strong>${eng.name}</strong>
          <span class="engine-badge">${eng.badge}</span>
        </div>
        <p>${eng.desc}</p>
      `;
      card.addEventListener('click', () => {
        state.engine = eng.id;
        syncEngineCards();
        scheduleAutoSave();
      });
      grid.appendChild(card);
    });

    // Target languages
    const langSel = $('targetLangSelect');
    langSel.innerHTML = '';
    TARGET_LANGUAGES.forEach((lang) => {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = lang.label;
      langSel.appendChild(opt);
    });

    // LLM quick presets
    const presetBar = $('presetBar');
    presetBar.innerHTML = '';
    Object.values(LLM_PRESETS).forEach((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-pill';
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        $('openaiBaseUrl').value = preset.baseUrl;
        $('openaiModel').value = preset.model;
        state.engine = 'openai';
        syncEngineCards();
        scheduleAutoSave();
        showBanner(`已填充 ${preset.label} 预设并自动保存`);
      });
      presetBar.appendChild(btn);
    });

    renderGeminiModelPills([
      { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (推荐 · 快且省)' },
      { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash (高质量)' },
      { id: 'gemini-flash-latest', label: 'gemini-flash-latest (自动最新)' }
    ]);
  }

  function renderGeminiModelPills(models) {
    const bar = $('geminiPresetBar');
    bar.innerHTML = '';
    models.forEach((m) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-pill';
      btn.textContent = m.label || m.id;
      btn.title = m.displayName || m.id;
      btn.addEventListener('click', () => {
        $('geminiModel').value = m.id;
        state.engine = 'gemini';
        syncEngineCards();
        scheduleAutoSave();
        showBanner(`已选用 Gemini 模型：${m.id}`);
      });
      bar.appendChild(btn);
    });
  }

  function syncEngineCards() {
    $('engineGrid')
      .querySelectorAll('.engine-card')
      .forEach((card) => {
        card.classList.toggle('active', card.dataset.engine === state.engine);
      });
  }

  function populateForm(settings) {
    state = mergeSettings(settings);
    syncEngineCards();

    $('targetLangSelect').value = state.targetLang;
    $('fallbackToggle').checked = Boolean(state.fallbackToFree);

    $('openaiBaseUrl').value = state.openai.baseUrl || '';
    $('openaiModel').value = state.openai.model || '';
    $('openaiApiKey').value = state.openai.apiKey || '';
    $('openaiPrompt').value = state.openai.customPrompt || '';

    $('geminiApiKey').value = state.gemini.apiKey || '';
    $('geminiModel').value = state.gemini.model || '';
    $('geminiPrompt').value = state.gemini.customPrompt || '';

    $('displayModeSelect').value = state.displayMode;
    $('transFontSize').value = String(state.transFontSize);
    $('origFontSize').value = String(state.origFontSize);
    $('bgOpacity').value = String(Math.round(Number(state.bgOpacity) * 100));
    $('maxWidthPercent').value = String(state.maxWidthPercent);
    $('bottomOffsetPercent').value = String(state.bottomOffsetPercent);
    $('transColor').value = state.transColor;
    $('origColor').value = state.origColor;
    $('textOutline').checked = Boolean(state.textOutline);
    $('smartMerge').checked = Boolean(state.smartMerge);
    $('hoverToPause').checked = Boolean(state.hoverToPause);
    $('enableAllSites').checked = Boolean(state.enableAllSites);
    $('autoPopoutOnMinimize').checked = Boolean(state.autoPopoutOnMinimize);

    updatePreview();
  }

  function collectForm() {
    return mergeSettings({
      ...state,
      targetLang: $('targetLangSelect').value,
      fallbackToFree: $('fallbackToggle').checked,
      displayMode: $('displayModeSelect').value,
      transFontSize: Number($('transFontSize').value),
      origFontSize: Number($('origFontSize').value),
      bgOpacity: Number((Number($('bgOpacity').value) / 100).toFixed(2)),
      maxWidthPercent: Number($('maxWidthPercent').value),
      bottomOffsetPercent: Number($('bottomOffsetPercent').value),
      transColor: $('transColor').value,
      origColor: $('origColor').value,
      textOutline: $('textOutline').checked,
      smartMerge: $('smartMerge').checked,
      hoverToPause: $('hoverToPause').checked,
      enableAllSites: $('enableAllSites').checked,
      autoPopoutOnMinimize: $('autoPopoutOnMinimize').checked,
      openai: {
        baseUrl: $('openaiBaseUrl').value.trim(),
        model: $('openaiModel').value.trim(),
        apiKey: $('openaiApiKey').value.trim(),
        customPrompt: $('openaiPrompt').value.trim()
      },
      gemini: {
        apiKey: $('geminiApiKey').value.trim(),
        model: $('geminiModel').value.trim(),
        customPrompt: $('geminiPrompt').value.trim()
      }
    });
  }

  function updatePreview() {
    const s = collectForm();
    $('lblTransSize').textContent = `${s.transFontSize}px`;
    $('lblOrigSize').textContent = `${s.origFontSize}px`;
    $('lblBgOpacity').textContent = `${Math.round(s.bgOpacity * 100)}%`;
    $('lblMaxWidth').textContent = `${s.maxWidthPercent}%`;
    $('lblBottom').textContent = `${s.bottomOffsetPercent}%`;

    const box = $('previewBox');
    const trans = $('previewTrans');
    const orig = $('previewOrig');

    box.style.background =
      s.bgOpacity <= 0.02 ? 'transparent' : `rgba(10, 12, 16, ${s.bgOpacity})`;
    box.style.maxWidth = `${s.maxWidthPercent}%`;
    box.classList.toggle('outlined', Boolean(s.textOutline));

    trans.style.fontSize = `${s.transFontSize}px`;
    trans.style.color = s.transColor;
    trans.style.fontWeight = String(s.fontWeight);

    orig.style.fontSize = `${s.origFontSize}px`;
    orig.style.color = s.origColor;

    if (s.displayMode === 'bilingual-orig-top') {
      box.appendChild(orig);
      box.appendChild(trans);
      trans.style.display = '';
      orig.style.display = '';
    } else if (s.displayMode === 'trans-only') {
      trans.style.display = '';
      orig.style.display = 'none';
    } else if (s.displayMode === 'orig-only') {
      trans.style.display = 'none';
      orig.style.display = '';
    } else {
      box.appendChild(trans);
      box.appendChild(orig);
      trans.style.display = '';
      orig.style.display = '';
    }
  }

  async function saveAll(silent = false) {
    const next = collectForm();
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: next });
      state = next;
      showBanner(silent ? '✓ 已自动保存' : '✓ 已保存，所有 YouTube 标签页实时生效');
    } catch (err) {
      showBanner(`保存失败：${err && err.message ? err.message : '请重试'}`);
    }
  }

  async function runConnectionTest(engineId, resultElId) {
    const resultEl = $(resultElId);
    resultEl.hidden = false;
    resultEl.className = 'test-result';
    resultEl.textContent = '正在请求测试翻译…';

    const testSettings = collectForm();
    testSettings.engine = engineId;

    const started = performance.now();
    const res = await chrome.runtime.sendMessage({
      type: 'TEST_TRANSLATION',
      settings: testSettings
    });
    const elapsed = Math.round(performance.now() - started);

    if (res && res.ok && Array.isArray(res.translations)) {
      state.engine = engineId;
      syncEngineCards();
      await saveAll(true);
      resultEl.className = 'test-result ok';
      resultEl.textContent = `连接成功（耗时 ${elapsed}ms · 已自动保存并启用此引擎）\n示例译文：\n1. ${res.translations[0]}\n2. ${res.translations[1]}`;
    } else {
      resultEl.className = 'test-result err';
      resultEl.textContent = `连接失败：${(res && res.error) || '未知错误'}`;
    }
  }

  async function clearAllCaches() {
    // Notify any open YouTube tabs to clear IndexedDB cache
    const tabs = await chrome.tabs.query({ url: ['https://www.youtube.com/*', 'https://m.youtube.com/*'] });
    await Promise.all(
      tabs.map((tab) =>
        chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_LOCAL_CACHE' }).catch(() => {})
      )
    );
    showBanner(
      tabs.length > 0
        ? `✓ 已清空 ${tabs.length} 个 YouTube 页面中的翻译缓存`
        : '请至少保持一个 YouTube 标签页打开再点击清空缓存'
    );
  }

  function bindEvents() {
    $('saveBtn').addEventListener('click', saveAll);

    $('testOpenAiBtn').addEventListener('click', () =>
      runConnectionTest('openai', 'openaiTestResult')
    );
    $('testGeminiBtn').addEventListener('click', () =>
      runConnectionTest('gemini', 'geminiTestResult')
    );
    $('fetchGeminiModelsBtn').addEventListener('click', async () => {
      const apiKey = $('geminiApiKey').value.trim();
      const resultEl = $('geminiTestResult');
      if (!apiKey) {
        resultEl.hidden = false;
        resultEl.className = 'test-result err';
        resultEl.textContent = '请先填入 Gemini API Key 再拉取可用模型列表';
        return;
      }
      resultEl.hidden = false;
      resultEl.className = 'test-result';
      resultEl.textContent = '正在向 Google 查询当前 Key 可用的模型…';

      const res = await chrome.runtime.sendMessage({
        type: 'LIST_GEMINI_MODELS',
        apiKey
      });
      if (res && res.ok && Array.isArray(res.models) && res.models.length > 0) {
        // Put flash / lite models first for subtitle translation
        const sorted = [...res.models].sort((a, b) => {
          const score = (id) =>
            (/flash-lite/i.test(id) ? 30 : /flash/i.test(id) ? 20 : 0) +
            (/3\.|4\./.test(id) ? 10 : 0);
          return score(b.id) - score(a.id);
        });
        renderGeminiModelPills(sorted.slice(0, 10));
        resultEl.className = 'test-result ok';
        resultEl.textContent = `已拉取到 ${sorted.length} 个可用模型，点击上方按钮即可一键填入（推荐优先选 Flash / Flash-Lite 系列）。`;
      } else {
        resultEl.className = 'test-result err';
        resultEl.textContent = `拉取失败：${(res && res.error) || '未返回任何可用模型'}`;
      }
    });

    document.querySelectorAll('.toggle-secret').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.target);
        if (!input) return;
        const isPwd = input.type === 'password';
        input.type = isPwd ? 'text' : 'password';
        btn.textContent = isPwd ? '隐藏' : '显示';
      });
    });

    [
      'targetLangSelect',
      'fallbackToggle',
      'openaiBaseUrl',
      'openaiModel',
      'openaiApiKey',
      'openaiPrompt',
      'geminiApiKey',
      'geminiModel',
      'geminiPrompt',
      'enableAllSites',
      'autoPopoutOnMinimize'
    ].forEach((id) => {
      $(id).addEventListener('input', scheduleAutoSave);
      $(id).addEventListener('change', scheduleAutoSave);
    });

    [
      'displayModeSelect',
      'transFontSize',
      'origFontSize',
      'bgOpacity',
      'maxWidthPercent',
      'bottomOffsetPercent',
      'transColor',
      'origColor',
      'textOutline',
      'smartMerge',
      'hoverToPause'
    ].forEach((id) => {
      $(id).addEventListener('input', () => {
        updatePreview();
        scheduleAutoSave();
      });
      $(id).addEventListener('change', () => {
        updatePreview();
        scheduleAutoSave();
      });
    });

    $('clearCacheBtn').addEventListener('click', clearAllCaches);

    $('resetBtn').addEventListener('click', async () => {
      populateForm(DEFAULT_SETTINGS);
      await saveAll();
      showBanner('✓ 已恢复全部默认设置');
    });
  }

  async function init() {
    buildStaticUi();
    bindEvents();
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    populateForm(stored[STORAGE_KEY] || DEFAULT_SETTINGS);
  }

  init();
})();
