(function (root) {
  'use strict';

  const STORAGE_KEY = 'ytbs_settings_v1';

  const TARGET_LANGUAGES = [
    { code: 'zh-CN', label: '简体中文', msCode: 'zh-Hans', promptName: '简体中文' },
    { code: 'zh-TW', label: '繁體中文', msCode: 'zh-Hant', promptName: '繁體中文' },
    { code: 'en', label: 'English', msCode: 'en', promptName: 'English' },
    { code: 'ja', label: '日本語', msCode: 'ja', promptName: '日本語' },
    { code: 'ko', label: '한국어', msCode: 'ko', promptName: '한국어' }
  ];

  const ENGINE_OPTIONS = [
    {
      id: 'google',
      name: 'Google 免费翻译',
      badge: '免 Key · 默认',
      desc: '无需配置，速度快，失败时自动降级到微软翻译'
    },
    {
      id: 'microsoft',
      name: '微软 Edge 免费翻译',
      badge: '免 Key · 稳定',
      desc: '原生批量 JSON 接口，对齐精准，长句表现好'
    },
    {
      id: 'openai',
      name: 'OpenAI 兼容大模型',
      badge: '需 API / 本地 Ollama',
      desc: '支持 DeepSeek / OpenAI / OpenRouter / 本地 Ollama，结合上下文电影级意译'
    },
    {
      id: 'gemini',
      name: 'Google Gemini 原生 API',
      badge: '需 API Key',
      desc: '直接调用 Gemini 结构化 JSON 输出，速度极快且准确'
    }
  ];

  const LLM_PRESETS = {
    deepseek: {
      label: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat'
    },
    openai: {
      label: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini'
    },
    gemini_compat: {
      label: 'Gemini (OpenAI 兼容)',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-3.5-flash-lite'
    },
    siliconflow: {
      label: '硅基流动 SiliconFlow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'Qwen/Qwen2.5-7B-Instruct'
    },
    openrouter: {
      label: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'google/gemini-3.5-flash-lite'
    },
    ollama: {
      label: '本地 Ollama',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5:7b'
    }
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    autoEnable: true,
    enableAllSites: true,
    autoPopoutOnMinimize: false,
    pipMode: 'podcast', // 'podcast' | 'single'
    pipTheme: 'dark-glass', // 'dark-glass' | 'light-glass'
    targetLang: 'zh-CN',
    engine: 'google',
    fallbackToFree: true,

    // Display layout & behavior
    displayMode: 'bilingual-trans-top', // 'bilingual-trans-top' | 'bilingual-orig-top' | 'trans-only' | 'orig-only'
    hideNativeCaptions: true,
    hoverToPause: false,
    smartMerge: true,
    bottomOffsetPercent: 8, // 2 - 80% from bottom of player

    // Visual styling
    transFontSize: 22,
    origFontSize: 15,
    transColor: '#FFFFFF',
    origColor: '#D4DCE6',
    bgOpacity: 0.48,
    textOutline: true,
    maxWidthPercent: 84,
    fontWeight: 600,

    // OpenAI-compatible LLM config
    openai: {
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      customPrompt: ''
    },

    // Native Gemini API config
    gemini: {
      apiKey: '',
      model: 'gemini-3.5-flash-lite',
      customPrompt: ''
    }
  };

  function mergeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      ...DEFAULT_SETTINGS,
      ...src,
      openai: {
        ...DEFAULT_SETTINGS.openai,
        ...(src.openai && typeof src.openai === 'object' ? src.openai : {})
      },
      gemini: {
        ...DEFAULT_SETTINGS.gemini,
        ...(src.gemini && typeof src.gemini === 'object' ? src.gemini : {})
      }
    };
  }

  function getTargetLangMeta(code) {
    return TARGET_LANGUAGES.find((l) => l.code === code) || TARGET_LANGUAGES[0];
  }

  root.YTBS_CONFIG = {
    STORAGE_KEY,
    TARGET_LANGUAGES,
    ENGINE_OPTIONS,
    LLM_PRESETS,
    DEFAULT_SETTINGS,
    mergeSettings,
    getTargetLangMeta
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
