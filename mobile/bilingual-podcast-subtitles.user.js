// ==UserScript==
// @name         YouTube 双语字幕 Pro (iPhone / Safari 播客毛玻璃版)
// @name:en      Bilingual Podcast Subtitles for Mobile & Safari
// @namespace    https://github.com/Tandou-d/bilingual-podcast-subtitles
// @version      1.2.0
// @description  专为 iPhone / iPad / Mac Safari 优化的 YouTube 毛玻璃双语字幕：支持画内悬浮与竖屏画下播客流、智能整句合并、免 Key 免费翻译 + Gemini / DeepSeek / OpenAI 大模型自由切换
// @author       Tandou-d
// @license      MIT
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        unsafeWindow
// @connect      translate.googleapis.com
// @connect      edge.microsoft.com
// @connect      api-edge.cognitive.microsofttranslator.com
// @connect      generativelanguage.googleapis.com
// @connect      api.deepseek.com
// @connect      api.openai.com
// @connect      api.siliconflow.cn
// @connect      openrouter.ai
// @connect      *
// @homepageURL  https://github.com/Tandou-d/bilingual-podcast-subtitles
// @downloadURL  https://raw.githubusercontent.com/Tandou-d/bilingual-podcast-subtitles/main/mobile/bilingual-podcast-subtitles.user.js
// @updateURL    https://raw.githubusercontent.com/Tandou-d/bilingual-podcast-subtitles/main/mobile/bilingual-podcast-subtitles.user.js
// ==/UserScript==

(function () {
  'use strict';

  const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (pageWin.__YTBS_MOBILE_LOADED__) return;
  pageWin.__YTBS_MOBILE_LOADED__ = true;

  // ==================== 1. Cross-Manager Storage & HTTP Helpers ====================
  const STORAGE_KEY = 'ytbs_mobile_settings_v1';

  const DEFAULT_SETTINGS = {
    enabled: true,
    engine: 'google', // 'google' | 'microsoft' | 'gemini' | 'openai'
    targetLang: 'zh-CN',
    fallbackToFree: true,
    layoutMode: 'below', // 'below' (portrait docked podcast bar) | 'overlay' (inside video)
    displayMode: 'bilingual-trans-top', // 'bilingual-trans-top' | 'bilingual-orig-top' | 'trans-only'
    glassTheme: 'dark', // 'dark' | 'light'
    smartMerge: true,
    hideNativeCaptions: true,
    transFontSize: 16,
    origFontSize: 12,
    bgOpacity: 0.52,
    gemini: {
      apiKey: '',
      model: 'gemini-3.5-flash-lite',
      customPrompt: ''
    },
    openai: {
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      customPrompt: ''
    }
  };

  function mergeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      ...DEFAULT_SETTINGS,
      ...src,
      gemini: { ...DEFAULT_SETTINGS.gemini, ...(src.gemini || {}) },
      openai: { ...DEFAULT_SETTINGS.openai, ...(src.openai || {}) }
    };
  }

  async function loadSettings() {
    try {
      if (typeof GM !== 'undefined' && typeof GM.getValue === 'function') {
        const val = await GM.getValue(STORAGE_KEY, '');
        if (val) return mergeSettings(typeof val === 'string' ? JSON.parse(val) : val);
      } else if (typeof GM_getValue === 'function') {
        const val = GM_getValue(STORAGE_KEY, '');
        if (val) return mergeSettings(typeof val === 'string' ? JSON.parse(val) : val);
      }
    } catch (_) {
      // fallback to localStorage
    }
    try {
      const ls = localStorage.getItem(STORAGE_KEY);
      if (ls) return mergeSettings(JSON.parse(ls));
    } catch (_) {
      // ignore
    }
    return mergeSettings({});
  }

  async function saveSettings(next) {
    const serialized = JSON.stringify(next);
    try {
      if (typeof GM !== 'undefined' && typeof GM.setValue === 'function') {
        await GM.setValue(STORAGE_KEY, serialized);
      } else if (typeof GM_setValue === 'function') {
        GM_setValue(STORAGE_KEY, serialized);
      }
    } catch (_) {
      // ignore
    }
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch (_) {
      // ignore
    }
  }

  function gmRequest(url, options = {}) {
    const method = options.method || 'GET';
    const headers = options.headers || {};
    const body = options.body || undefined;
    const timeout = options.timeout || 15000;

    const xhrFn =
      typeof GM_xmlhttpRequest === 'function'
        ? GM_xmlhttpRequest
        : typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function'
          ? GM.xmlHttpRequest
          : null;

    if (xhrFn) {
      return new Promise((resolve, reject) => {
        try {
          xhrFn({
            method,
            url,
            headers,
            data: body,
            timeout,
            onload: (res) => {
              const text = res.responseText || '';
              resolve({
                ok: res.status >= 200 && res.status < 300,
                status: res.status,
                text: async () => text,
                json: async () => JSON.parse(text)
              });
            },
            onerror: () => reject(new Error('网络请求失败，请检查网络连接或扩展权限')),
            ontimeout: () => reject(new Error('翻译请求超时'))
          });
        } catch (err) {
          reject(err);
        }
      });
    }

    return fetch(url, { method, headers, body });
  }

  async function gmRequestWithRetry(url, options = {}, retries = 2) {
    let lastErr = null;
    for (let i = 0; i <= retries; i++) {
      try {
        const res = await gmRequest(url, options);
        if (res.ok || ![429, 500, 502, 503, 504].includes(res.status) || i === retries) {
          return res;
        }
      } catch (err) {
        lastErr = err;
        if (i === retries) throw err;
      }
      await new Promise((r) => setTimeout(r, 700 * (i + 1)));
    }
    throw lastErr || new Error('请求失败');
  }

  // ==================== 2. Early Network Interception (document-start) ====================
  const capturedByVideo = new Map();
  let onCapturedCallback = null;

  function getUrlVideoId() {
    try {
      const u = new URL(location.href);
      if (u.pathname === '/watch') return u.searchParams.get('v') || '';
      const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,})/);
      return m ? m[1] : '';
    } catch (_) {
      return '';
    }
  }

  function parseTimedTextUrl(rawUrl) {
    try {
      const u = new URL(rawUrl, location.origin);
      if (!u.pathname.includes('/api/timedtext')) return null;
      return {
        url: u.href,
        videoId: u.searchParams.get('v') || getUrlVideoId(),
        lang: u.searchParams.get('lang') || '',
        tlang: u.searchParams.get('tlang') || '',
        kind: u.searchParams.get('kind') || '',
        name: u.searchParams.get('name') || ''
      };
    } catch (_) {
      return null;
    }
  }

  function recordCapture(meta, body) {
    if (!body || !body.trim()) return;
    const item = { ...meta, body, capturedAt: Date.now() };
    const vid = item.videoId || getUrlVideoId();
    if (vid) {
      item.videoId = vid;
      if (!capturedByVideo.has(vid)) capturedByVideo.set(vid, []);
      const arr = capturedByVideo.get(vid);
      const key = `${item.lang}|${item.tlang}|${item.kind}|${item.name}`;
      const idx = arr.findIndex((x) => `${x.lang}|${x.tlang}|${x.kind}|${x.name}` === key);
      if (idx >= 0) arr[idx] = item;
      else arr.push(item);
    }
    if (typeof onCapturedCallback === 'function') {
      onCapturedCallback(item);
    }
  }

  const nativeFetch = pageWin.fetch ? pageWin.fetch.bind(pageWin) : window.fetch.bind(window);
  try {
    pageWin.fetch = function (...args) {
      const req = args[0];
      const reqUrl = typeof req === 'string' ? req : req && req.url ? req.url : '';
      const meta = parseTimedTextUrl(reqUrl);
      const p = nativeFetch(...args);
      if (meta) {
        p.then((res) => {
          if (!res || !res.ok) return;
          return res.clone().text().then((text) => recordCapture(meta, text));
        }).catch(() => {});
      }
      return p;
    };
  } catch (_) {
    // ignore if pageWin.fetch is non-writable
  }

  try {
    const XHRProto = pageWin.XMLHttpRequest ? pageWin.XMLHttpRequest.prototype : XMLHttpRequest.prototype;
    const origOpen = XHRProto.open;
    const origSend = XHRProto.send;
    XHRProto.open = function (method, url, ...rest) {
      this.__ytbsMeta = typeof url === 'string' ? parseTimedTextUrl(url) : null;
      return origOpen.call(this, method, url, ...rest);
    };
    XHRProto.send = function (...args) {
      if (this.__ytbsMeta) {
        const meta = this.__ytbsMeta;
        this.addEventListener(
          'load',
          function () {
            try {
              if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
                recordCapture(meta, this.responseText);
              }
            } catch (_) {
              // ignore
            }
          },
          { once: true }
        );
      }
      return origSend.apply(this, args);
    };
  } catch (_) {
    // ignore
  }

  // ==================== 3. Subtitle Parser & Smart Segmenter ====================
  const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g;
  const SENTENCE_END_RE = /([.!?。？！…]["'”’)\]]*)$/;
  const ABBREV_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|No|U\.S|U\.K)\.$/i;
  const CLAUSE_END_RE = /([,;，；:：—]["'”’)\]]*)$/;
  const CLAUSE_START_RE = /^(?:and|but|so|because|however|actually|basically|meanwhile|although|while|when|if|then|now|well)\b/i;

  function decodeEntities(str) {
    return String(str || '')
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
  }

  function normText(t) {
    return String(t || '').replace(/\u200B/g, '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function hashText(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function parseTimedText(body) {
    if (!body || typeof body !== 'string') return [];
    const trimmed = body.replace(/^\uFEFF/, '').trim();
    const raw = [];

    if (trimmed.startsWith('{')) {
      try {
        const data = JSON.parse(trimmed);
        if (Array.isArray(data.events)) {
          for (const ev of data.events) {
            if (!ev || typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue;
            const text = normText(ev.segs.map((s) => (s && s.utf8) || '').join(''));
            if (!text) continue;
            const start = Math.max(0, ev.tStartMs / 1000);
            const dur = typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0 ? ev.dDurationMs / 1000 : 0;
            if (ev.aAppend && raw.length > 0 && start - raw[raw.length - 1].start < 0.15) {
              const prev = raw[raw.length - 1];
              prev.text = normText(`${prev.text} ${text}`);
              if (dur > 0) prev.end = Math.max(prev.end, start + dur);
              continue;
            }
            raw.push({ start, end: dur > 0 ? start + dur : start, text });
          }
        }
      } catch (_) {
        // ignore
      }
    } else if (trimmed.startsWith('<')) {
      let m;
      const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
      while ((m = pRe.exec(trimmed)) !== null) {
        const tM = m[1].match(/\bt="(\d+(?:\.\d+)?)"/i);
        if (!tM) continue;
        const dM = m[1].match(/\bd="(\d+(?:\.\d+)?)"/i);
        const start = parseFloat(tM[1]) / 1000;
        const dur = dM ? parseFloat(dM[1]) / 1000 : 0;
        const text = normText(decodeEntities(m[2].replace(/<[^>]+>/g, '')));
        if (text) raw.push({ start, end: dur > 0 ? start + dur : start, text });
      }
      if (raw.length === 0) {
        const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
        while ((m = textRe.exec(trimmed)) !== null) {
          const sM = m[1].match(/\bstart="(\d+(?:\.\d+)?)"/i);
          if (!sM) continue;
          const dM = m[1].match(/\bdur="(\d+(?:\.\d+)?)"/i);
          const start = parseFloat(sM[1]);
          const dur = dM ? parseFloat(dM[1]) : 0;
          const text = normText(decodeEntities(m[2].replace(/<[^>]+>/g, '')));
          if (text) raw.push({ start, end: dur > 0 ? start + dur : start, text });
        }
      }
    }

    raw.sort((a, b) => a.start - b.start);
    const cleaned = [];
    for (let i = 0; i < raw.length; i++) {
      const cur = { ...raw[i] };
      const next = raw[i + 1];
      if (cur.end <= cur.start) {
        cur.end = next ? Math.min(cur.start + 4.5, Math.max(cur.start + 0.8, next.start)) : cur.start + 3.5;
      }
      if (cleaned.length > 0) {
        const prev = cleaned[cleaned.length - 1];
        if (prev.text === cur.text && cur.start - prev.start < 2.0) {
          prev.end = Math.max(prev.end, cur.end);
          continue;
        }
        if (
          cur.start - prev.start < 4.5 &&
          cur.text.length > prev.text.length + 2 &&
          cur.text.toLowerCase().startsWith(prev.text.toLowerCase() + ' ')
        ) {
          const rem = cur.text.slice(prev.text.length).trim();
          if (rem) cur.text = rem;
        }
      }
      cleaned.push(cur);
    }
    return cleaned;
  }

  function segmentCues(rawCues, smartMerge) {
    if (!rawCues.length) return [];
    const smooth = (arr) => {
      const out = arr.map((c, idx) => ({
        id: idx,
        start: c.start,
        end: Math.max(c.end, c.start + 0.4),
        text: c.text,
        hash: hashText(c.text),
        translation: ''
      }));
      for (let i = 0; i < out.length - 1; i++) {
        if (out[i].end > out[i + 1].start) {
          out[i].end = Math.max(out[i].start + 0.25, out[i + 1].start);
        } else if (out[i + 1].start - out[i].end < 0.28) {
          out[i].end = out[i + 1].start;
        }
      }
      return out;
    };

    if (!smartMerge) return smooth(rawCues);

    const sample = rawCues.slice(0, 15).map((c) => c.text).join(' ');
    const cjkMatches = sample.match(CJK_RE);
    const cjk = Boolean(cjkMatches && cjkMatches.length / Math.max(1, sample.length) > 0.3);
    const maxChars = cjk ? 40 : 105;
    const softChars = cjk ? 20 : 58;
    const minChars = cjk ? 10 : 22;

    const merged = [];
    let buf = { ...rawCues[0] };
    for (let i = 1; i < rawCues.length; i++) {
      const next = rawCues[i];
      const gap = next.start - buf.end;
      const combined = cjk ? buf.text + next.text : normText(`${buf.text} ${next.text}`);
      const dur = Math.max(next.end, buf.end) - buf.start;
      const isEnd = SENTENCE_END_RE.test(buf.text) && !ABBREV_RE.test(buf.text);
      const shouldFlush =
        isEnd ||
        gap >= 0.85 ||
        dur > 7.0 ||
        (combined.length > maxChars && buf.text.length >= minChars) ||
        (CLAUSE_END_RE.test(buf.text) && buf.text.length >= softChars) ||
        (!cjk && buf.text.length >= softChars && CLAUSE_START_RE.test(next.text));

      if (shouldFlush) {
        merged.push(buf);
        buf = { ...next };
      } else {
        buf.text = combined;
        buf.end = Math.max(buf.end, next.end);
      }
    }
    if (buf.text) merged.push(buf);
    return smooth(merged);
  }

  function findCueIndex(cues, t) {
    let lo = 0;
    let hi = cues.length - 1;
    let cand = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) {
        cand = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return cand >= 0 && t <= cues[cand].end ? cand : -1;
  }

  function formatTime(sec) {
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // ==================== 4. Multi-Engine Translators ====================
  let msToken = { value: '', exp: 0 };

  function extractErr(text) {
    try {
      const j = JSON.parse(text);
      if (j && j.error && j.error.message) return j.error.message;
    } catch (_) {
      // ignore
    }
    return String(text || '').slice(0, 220);
  }

  function parseLlmJson(raw) {
    const trimmed = String(raw || '').trim();
    const m = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const cand = m ? m[1].trim() : trimmed;
    try {
      return JSON.parse(cand);
    } catch (_) {
      const s = cand.indexOf('{');
      const e = cand.lastIndexOf('}');
      if (s >= 0 && e > s) return JSON.parse(cand.slice(s, e + 1));
      throw new Error('模型返回格式解析失败');
    }
  }

  function buildPrompts(texts, targetLang, context, customPrompt) {
    const langName = targetLang === 'zh-TW' ? '繁體中文' : targetLang === 'en' ? 'English' : '简体中文';
    const sys = [
      `你是资深视频字幕翻译专家，请将字幕自然口语化地翻译为${langName}。`,
      '严格按输入的 JSON 键名("0","1",...)输出合法 JSON 对象，键名与条数完全一致，不要输出额外解释。'
    ];
    if (customPrompt) sys.push(`补充要求：${customPrompt}`);

    const map = {};
    texts.forEach((t, i) => {
      map[String(i)] = normText(t);
    });
    const parts = [];
    if (context && context.videoTitle) parts.push(`视频标题：${context.videoTitle}`);
    if (context && context.prevContext && context.prevContext.length) {
      parts.push(`前文参考（勿输出）：\n${context.prevContext.join('\n')}`);
    }
    parts.push(`请翻译以下 JSON：\n${JSON.stringify(map)}`);
    return { sys: sys.join('\n'), user: parts.join('\n\n') };
  }

  async function translateGoogle(texts, targetLang) {
    const cleaned = texts.map(normText);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
      targetLang
    )}&dt=t`;
    const body = new URLSearchParams({ q: cleaned.join('\n') }).toString();
    const res = await gmRequestWithRetry(
      url,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body },
      1
    );
    if (!res.ok) throw new Error(`Google 翻译失败 (${res.status})`);
    const data = await res.json();
    const full = (data[0] || []).map((s) => (Array.isArray(s) ? s[0] || '' : '')).join('');
    if (cleaned.length === 1) return [normText(full)];
    const lines = full.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim());
    if (lines.length === cleaned.length + 1 && lines[lines.length - 1] === '') lines.pop();
    if (lines.length === cleaned.length) return lines.map((l, i) => l || cleaned[i]);
    const mid = Math.ceil(cleaned.length / 2);
    return [...(await translateGoogle(cleaned.slice(0, mid), targetLang)), ...(await translateGoogle(cleaned.slice(mid), targetLang))];
  }

  async function translateMicrosoft(texts, targetLang, retried = false) {
    const cleaned = texts.map(normText);
    if (retried || !msToken.value || Date.now() >= msToken.exp) {
      const authRes = await gmRequestWithRetry('https://edge.microsoft.com/translate/auth', { method: 'GET' }, 1);
      if (!authRes.ok) throw new Error(`微软令牌失败 (${authRes.status})`);
      msToken = { value: (await authRes.text()).trim(), exp: Date.now() + 7 * 60 * 1000 };
    }
    const msTo = targetLang === 'zh-TW' ? 'zh-Hant' : targetLang === 'en' ? 'en' : 'zh-Hans';
    const res = await gmRequestWithRetry(
      `https://api-edge.cognitive.microsofttranslator.com/translate?from=&to=${encodeURIComponent(msTo)}&api-version=3.0`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${msToken.value}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(cleaned.map((Text) => ({ Text })))
      },
      1
    );
    if (res.status === 401 && !retried) return translateMicrosoft(cleaned, targetLang, true);
    if (!res.ok) throw new Error(`微软翻译失败 (${res.status})`);
    const data = await res.json();
    return data.map((it, i) => normText(it && it.translations && it.translations[0] && it.translations[0].text) || cleaned[i]);
  }

  async function translateGemini(texts, targetLang, cfg, context) {
    const key = (cfg.apiKey || '').trim();
    const model = (cfg.model || 'gemini-3.5-flash-lite').trim().replace(/^models\//i, '');
    if (!key) throw new Error('请先填写 Gemini API Key');
    const { sys, user } = buildPrompts(texts, targetLang, context, cfg.customPrompt);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await gmRequestWithRetry(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sys }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
        })
      },
      2
    );
    if (!res.ok) throw new Error(`Gemini 失败 (${res.status}): ${extractErr(await res.text())}`);
    const data = await res.json();
    const txt = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts || [])
      .map((p) => p.text || '')
      .join('');
    const parsed = parseLlmJson(txt);
    return texts.map((orig, i) => normText(parsed[String(i)]) || normText(orig));
  }

  async function translateOpenAI(texts, targetLang, cfg, context) {
    const base = (cfg.baseUrl || '').trim().replace(/\/+$/, '');
    const key = (cfg.apiKey || '').trim();
    const model = (cfg.model || '').trim();
    if (!base || !model || !key) throw new Error('请先填写完整的大模型 Base URL / Model / API Key');
    const { sys, user } = buildPrompts(texts, targetLang, context, cfg.customPrompt);
    const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    const payload = {
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: user }
      ]
    };
    let res = await gmRequestWithRetry(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ ...payload, response_format: { type: 'json_object' } })
      },
      2
    );
    if (!res.ok && res.status === 400) {
      res = await gmRequestWithRetry(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify(payload)
        },
        1
      );
    }
    if (!res.ok) throw new Error(`大模型失败 (${res.status}): ${extractErr(await res.text())}`);
    const data = await res.json();
    const txt = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content || '';
    const parsed = parseLlmJson(txt);
    return texts.map((orig, i) => normText(parsed[String(i)]) || normText(orig));
  }

  async function listGeminiModels(apiKey) {
    const key = (apiKey || '').trim();
    if (!key) throw new Error('请先填入 Gemini API Key');
    const res = await gmRequest(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=100`);
    if (!res.ok) throw new Error(`拉取失败 (${res.status}): ${extractErr(await res.text())}`);
    const data = await res.json();
    return (data.models || [])
      .filter(
        (m) =>
          m &&
          m.name &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          /gemini/i.test(m.name) &&
          !/embedding|imagen|veo|tts|audio|robotics/i.test(m.name)
      )
      .map((m) => m.name.replace(/^models\//i, ''))
      .sort((a, b) => ((/flash-lite/i.test(b) ? 3 : /flash/i.test(b) ? 2 : 0) - (/flash-lite/i.test(a) ? 3 : /flash/i.test(a) ? 2 : 0)));
  }

  async function translateBatch(texts, settings, context) {
    const run = (eng) => {
      if (eng === 'microsoft') return translateMicrosoft(texts, settings.targetLang);
      if (eng === 'gemini') return translateGemini(texts, settings.targetLang, settings.gemini, context);
      if (eng === 'openai') return translateOpenAI(texts, settings.targetLang, settings.openai, context);
      return translateGoogle(texts, settings.targetLang);
    };
    try {
      return { ok: true, engineUsed: settings.engine, translations: await run(settings.engine) };
    } catch (err) {
      const chain =
        settings.engine === 'google'
          ? ['microsoft']
          : settings.engine === 'microsoft'
            ? ['google']
            : settings.fallbackToFree
              ? ['google', 'microsoft']
              : [];
      for (const fb of chain) {
        try {
          return { ok: true, engineUsed: fb, fallbackFrom: settings.engine, translations: await run(fb) };
        } catch (_) {
          // try next
        }
      }
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  // ==================== 5. Apple Frosted-Glass Mobile UI (100% TrustedHTML Safe) ====================
  const MOBILE_CSS = `
    .ytbs-m-hide-native .ytp-caption-window-container,
    .ytbs-m-hide-native .caption-window {
      opacity: 0 !important;
      pointer-events: none !important;
      visibility: hidden !important;
    }
    /* In-video frosted-glass overlay */
    .ytbs-m-overlay {
      position: absolute;
      left: 50%;
      transform: translateX(-50%);
      bottom: 8%;
      z-index: 70;
      max-width: 92%;
      pointer-events: none;
      transition: opacity 0.16s ease;
    }
    .ytbs-m-overlay.hidden { opacity: 0; }
    .ytbs-m-glass-box {
      pointer-events: auto;
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      padding: 7px 14px 8px;
      border-radius: 14px;
      background-color: rgba(24, 28, 36, var(--ytbs-m-op, 0.52));
      background-image: linear-gradient(180deg, rgba(255,255,255,0.16), rgba(255,255,255,0.03));
      backdrop-filter: blur(20px) saturate(185%);
      -webkit-backdrop-filter: blur(20px) saturate(185%);
      border: 1px solid rgba(255,255,255,0.22);
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.24), 0 8px 24px rgba(0,0,0,0.28);
      text-align: center;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
    }
    .ytbs-m-glass-box.light {
      background-color: rgba(248, 250, 253, 0.78);
      border-color: rgba(255,255,255,0.9);
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 8px 24px rgba(15,23,42,0.12);
    }
    .ytbs-m-trans {
      font-size: var(--ytbs-m-ts, 16px);
      font-weight: 600;
      color: #ffffff;
      line-height: 1.38;
      text-shadow: 0 1px 3px rgba(0,0,0,0.8);
      word-break: break-word;
    }
    .ytbs-m-glass-box.light .ytbs-m-trans,
    .ytbs-m-dock.light .ytbs-m-trans {
      color: #111827;
      text-shadow: none;
    }
    .ytbs-m-orig {
      font-size: var(--ytbs-m-os, 12px);
      color: rgba(235, 240, 248, 0.85);
      line-height: 1.35;
      text-shadow: 0 1px 2px rgba(0,0,0,0.75);
      word-break: break-word;
    }
    .ytbs-m-glass-box.light .ytbs-m-orig,
    .ytbs-m-dock.light .ytbs-m-orig {
      color: rgba(29, 29, 31, 0.65);
      text-shadow: none;
    }
    /* Portrait Below-Video Docked Podcast Bar (never covers video face on iPhone!) */
    .ytbs-m-dock {
      position: relative;
      z-index: 45;
      margin: 8px 10px 4px;
      padding: 10px 14px;
      border-radius: 16px;
      background-color: rgba(24, 28, 38, 0.72);
      background-image: linear-gradient(160deg, rgba(120,175,255,0.14), rgba(168,130,255,0.1));
      backdrop-filter: blur(22px) saturate(185%);
      -webkit-backdrop-filter: blur(22px) saturate(185%);
      border: 1px solid rgba(255,255,255,0.18);
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.22), 0 8px 24px rgba(0,0,0,0.22);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      color: #f5f5f7;
    }
    .ytbs-m-dock.light {
      background-color: rgba(246, 248, 252, 0.86);
      background-image: linear-gradient(160deg, rgba(147,197,253,0.18), rgba(196,181,253,0.14));
      border-color: rgba(0,0,0,0.08);
      color: #1d1d1f;
    }
    .ytbs-m-dock-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-bottom: 6px;
    }
    .ytbs-m-dock-status {
      font-size: 11px;
      opacity: 0.7;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ytbs-m-dock-btns {
      display: flex;
      gap: 5px;
      flex-shrink: 0;
    }
    .ytbs-m-chip {
      border: 1px solid rgba(255,255,255,0.18);
      background: rgba(255,255,255,0.1);
      color: inherit;
      border-radius: 999px;
      height: 24px;
      padding: 0 9px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .ytbs-m-dock.light .ytbs-m-chip {
      border-color: rgba(0,0,0,0.1);
      background: rgba(255,255,255,0.72);
    }
    .ytbs-m-dock-body {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-height: 40px;
      justify-content: center;
    }
    .ytbs-m-history {
      margin-top: 8px;
      max-height: 180px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding-top: 8px;
      border-top: 1px solid rgba(255,255,255,0.12);
    }
    .ytbs-m-dock.light .ytbs-m-history {
      border-top-color: rgba(0,0,0,0.08);
    }
    .ytbs-m-hist-item {
      padding: 6px 9px;
      border-radius: 10px;
      background: rgba(255,255,255,0.06);
      font-size: 13px;
      line-height: 1.38;
      cursor: pointer;
    }
    .ytbs-m-hist-item.active {
      background: rgba(56, 189, 248, 0.22);
      border: 1px solid rgba(56, 189, 248, 0.45);
    }
    /* Floating Touch FAB on bottom-right */
    .ytbs-m-fab {
      position: fixed;
      right: 12px;
      bottom: calc(env(safe-area-inset-bottom, 12px) + 64px);
      z-index: 99990;
      height: 36px;
      padding: 0 12px;
      border-radius: 999px;
      border: 1px solid rgba(255,255,255,0.26);
      background: rgba(24, 28, 38, 0.72);
      backdrop-filter: blur(20px) saturate(185%);
      -webkit-backdrop-filter: blur(20px) saturate(185%);
      color: #ffffff;
      font-size: 13px;
      font-weight: 700;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.25), 0 6px 20px rgba(0,0,0,0.32);
      cursor: pointer;
    }
    /* iOS Bottom Sheet Settings Modal */
    .ytbs-m-backdrop {
      position: fixed;
      inset: 0;
      z-index: 99998;
      background: rgba(0,0,0,0.45);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      display: flex;
      align-items: flex-end;
      justify-content: center;
    }
    .ytbs-m-backdrop.hidden { display: none !important; }
    .ytbs-m-sheet {
      width: 100%;
      max-width: 520px;
      max-height: 82vh;
      overflow-y: auto;
      padding: 16px 16px calc(env(safe-area-inset-bottom, 16px) + 18px);
      border-radius: 22px 22px 0 0;
      background: rgba(24, 28, 38, 0.9);
      backdrop-filter: blur(28px) saturate(185%);
      -webkit-backdrop-filter: blur(28px) saturate(185%);
      border-top: 1px solid rgba(255,255,255,0.22);
      color: #f5f5f7;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      display: flex;
      flex-direction: column;
      gap: 12px;
      font-size: 14px;
    }
    .ytbs-m-sheet-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .ytbs-m-sheet-title {
      font-size: 16px;
      font-weight: 700;
    }
    .ytbs-m-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 12px;
      border-radius: 12px;
      background: rgba(255,255,255,0.07);
    }
    .ytbs-m-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(255,255,255,0.07);
    }
    .ytbs-m-field label {
      font-size: 12px;
      color: rgba(245,245,247,0.72);
    }
    .ytbs-m-input, .ytbs-m-select {
      width: 100%;
      background: rgba(0,0,0,0.32);
      color: #ffffff;
      border: 1px solid rgba(255,255,255,0.16);
      border-radius: 9px;
      padding: 8px 10px;
      font-size: 14px;
      outline: none;
    }
    .ytbs-m-btn-row {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .ytbs-m-btn {
      flex: 1;
      min-width: 90px;
      padding: 9px 12px;
      border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.18);
      background: rgba(255,255,255,0.12);
      color: #ffffff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .ytbs-m-btn.primary {
      background: #0a84ff;
      border-color: #0a84ff;
    }
    .ytbs-m-test-msg {
      font-size: 12px;
      line-height: 1.45;
      padding: 8px 10px;
      border-radius: 9px;
      background: rgba(56,189,248,0.14);
      white-space: pre-wrap;
    }
  `;

  class MobileBilingualApp {
    constructor() {
      this.settings = mergeSettings({});
      this.videoId = '';
      this.videoTitle = '';
      this.tracks = [];
      this.selectedTrack = null;
      this.rawCues = [];
      this.cues = [];
      this.sessionToken = 0;
      this.schedulerRunning = false;
      this.expressRunning = false;
      this.inFlight = new Set();
      this.errorCooldownUntil = 0;
      this.statusText = '就绪';
      this.videoEl = null;
      this.historyOpen = false;
      this.cacheMap = {};

      this.styleInjected = false;
      this.fabEl = null;
      this.overlayEl = null;
      this.overlayBoxEl = null;
      this.overlayTransEl = null;
      this.overlayOrigEl = null;
      this.dockEl = null;
      this.dockStatusEl = null;
      this.dockTransEl = null;
      this.dockOrigEl = null;
      this.dockHistoryEl = null;
      this.sheetBackdropEl = null;
    }

    async init() {
      this.settings = await loadSettings();
      onCapturedCallback = (item) => this.handleCaptured(item);

      const boot = () => {
        this.injectStyles();
        this.ensureFab();
        this.checkVideoChange();
      };

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
      } else {
        boot();
      }

      window.addEventListener('yt-navigate-finish', () => this.checkVideoChange());
      setInterval(() => {
        this.checkVideoChange();
        this.syncCue();
      }, 250);
    }

    injectStyles() {
      if (this.styleInjected || !document.head) return;
      const st = document.createElement('style');
      st.id = 'ytbs-mobile-css';
      st.textContent = MOBILE_CSS;
      document.head.appendChild(st);
      this.styleInjected = true;
    }

    getPlayerContainer() {
      return (
        document.getElementById('movie_player') ||
        document.querySelector('.html5-video-player') ||
        document.getElementById('player-container-id')
      );
    }

    getVideoElement() {
      return document.querySelector('#movie_player video, video.html5-main-video, video.video-stream, video');
    }

    ensureFab() {
      if (this.fabEl && document.body && document.body.contains(this.fabEl)) return;
      if (!document.body) return;
      const fab = document.createElement('button');
      fab.type = 'button';
      fab.className = 'ytbs-m-fab';
      fab.textContent = '双语设置';
      fab.addEventListener('click', () => this.openSheet());
      document.body.appendChild(fab);
      this.fabEl = fab;
    }

    ensureSubtitleViews() {
      const player = this.getPlayerContainer();
      if (player) {
        player.classList.toggle('ytbs-m-hide-native', Boolean(this.settings.enabled && this.settings.hideNativeCaptions));

        if (!this.overlayEl || !player.contains(this.overlayEl)) {
          const ov = document.createElement('div');
          ov.className = 'ytbs-m-overlay hidden';
          const box = document.createElement('div');
          box.className = 'ytbs-m-glass-box';
          const tr = document.createElement('div');
          tr.className = 'ytbs-m-trans';
          const orig = document.createElement('div');
          orig.className = 'ytbs-m-orig';
          box.appendChild(tr);
          box.appendChild(orig);
          ov.appendChild(box);
          player.appendChild(ov);
          this.overlayEl = ov;
          this.overlayBoxEl = box;
          this.overlayTransEl = tr;
          this.overlayOrigEl = orig;
        }
      }

      // Mount portrait docked bar right below player on m.youtube.com
      const dockAnchor =
        document.getElementById('player-container-id') ||
        document.querySelector('ytm-player') ||
        document.getElementById('player') ||
        player;

      if (dockAnchor && dockAnchor.parentElement && (!this.dockEl || !document.body.contains(this.dockEl))) {
        const dock = document.createElement('div');
        dock.className = 'ytbs-m-dock';

        const head = document.createElement('div');
        head.className = 'ytbs-m-dock-head';

        const st = document.createElement('span');
        st.className = 'ytbs-m-dock-status';
        st.textContent = '双语播客字幕';

        const btns = document.createElement('div');
        btns.className = 'ytbs-m-dock-btns';

        const mkChip = (label, fn) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ytbs-m-chip';
          b.textContent = label;
          b.addEventListener('click', fn);
          return b;
        };

        btns.appendChild(mkChip('-5s', () => this.seekDelta(-5)));
        btns.appendChild(
          mkChip('历史', () => {
            this.historyOpen = !this.historyOpen;
            this.renderHistory();
          })
        );
        btns.appendChild(
          mkChip('画内/画下', async () => {
            this.settings.layoutMode = this.settings.layoutMode === 'below' ? 'overlay' : 'below';
            await saveSettings(this.settings);
            this.applyVisualSettings();
            this.syncCue(true);
          })
        );
        btns.appendChild(mkChip('设置', () => this.openSheet()));

        head.appendChild(st);
        head.appendChild(btns);

        const body = document.createElement('div');
        body.className = 'ytbs-m-dock-body';
        const dTr = document.createElement('div');
        dTr.className = 'ytbs-m-trans';
        const dOrig = document.createElement('div');
        dOrig.className = 'ytbs-m-orig';
        body.appendChild(dTr);
        body.appendChild(dOrig);

        const hist = document.createElement('div');
        hist.className = 'ytbs-m-history';
        hist.style.display = 'none';

        dock.appendChild(head);
        dock.appendChild(body);
        dock.appendChild(hist);

        dockAnchor.insertAdjacentElement('afterend', dock);
        this.dockEl = dock;
        this.dockStatusEl = st;
        this.dockTransEl = dTr;
        this.dockOrigEl = dOrig;
        this.dockHistoryEl = hist;
      }

      this.applyVisualSettings();
    }

    applyVisualSettings() {
      const isLight = this.settings.glassTheme === 'light';
      const ts = `${this.settings.transFontSize}px`;
      const os = `${this.settings.origFontSize}px`;
      if (this.overlayBoxEl) {
        this.overlayBoxEl.classList.toggle('light', isLight);
        this.overlayBoxEl.style.setProperty('--ytbs-m-ts', ts);
        this.overlayBoxEl.style.setProperty('--ytbs-m-os', os);
        this.overlayBoxEl.style.setProperty('--ytbs-m-op', String(this.settings.bgOpacity));
      }
      if (this.dockEl) {
        this.dockEl.classList.toggle('light', isLight);
        this.dockEl.style.setProperty('--ytbs-m-ts', ts);
        this.dockEl.style.setProperty('--ytbs-m-os', os);
        this.dockEl.style.display = this.settings.enabled && this.settings.layoutMode === 'below' && this.videoId ? '' : 'none';
      }
      if (this.overlayEl) {
        this.overlayEl.style.display = this.settings.enabled && this.settings.layoutMode === 'overlay' ? '' : 'none';
      }
      if (this.fabEl) {
        this.fabEl.style.display = this.videoId ? '' : 'none';
      }
    }

    seekDelta(sec) {
      const v = this.getVideoElement();
      if (v) {
        v.currentTime = Math.max(0, (v.currentTime || 0) + sec);
        this.errorCooldownUntil = 0;
        this.syncCue(true);
      }
    }

    checkVideoChange() {
      const vid = getUrlVideoId();
      if (!vid) {
        if (this.videoId) {
          this.videoId = '';
          this.cues = [];
          this.rawCues = [];
          this.applyVisualSettings();
        }
        return;
      }
      if (vid !== this.videoId) {
        this.loadVideo(vid);
      } else {
        this.ensureSubtitleViews();
      }
    }

    getPlayerResponse() {
      try {
        const mp = document.getElementById('movie_player');
        if (mp && typeof mp.getPlayerResponse === 'function') {
          const r = mp.getPlayerResponse();
          if (r && r.videoDetails && r.videoDetails.videoId === this.videoId) return r;
        }
      } catch (_) {
        // ignore
      }
      try {
        const init = pageWin.ytInitialPlayerResponse;
        if (init && init.videoDetails && init.videoDetails.videoId === this.videoId) return init;
      } catch (_) {
        // ignore
      }
      return null;
    }

    async loadVideo(vid) {
      const token = ++this.sessionToken;
      this.videoId = vid;
      this.tracks = [];
      this.selectedTrack = null;
      this.rawCues = [];
      this.cues = [];
      this.inFlight.clear();
      this.errorCooldownUntil = 0;
      this.statusText = '正在获取字幕轨道…';
      this.ensureSubtitleViews();
      this.updateStatusUi();

      let pr = null;
      for (let i = 0; i < 6; i++) {
        if (token !== this.sessionToken) return;
        pr = this.getPlayerResponse();
        if (pr && pr.captions) break;
        await new Promise((r) => setTimeout(r, 450));
      }
      if (token !== this.sessionToken) return;

      this.videoTitle = (pr && pr.videoDetails && pr.videoDetails.title) || document.title.replace(/\s*-\s*YouTube\s*$/, '');
      const rawTracks =
        (pr &&
          pr.captions &&
          pr.captions.playerCaptionsTracklistRenderer &&
          pr.captions.playerCaptionsTracklistRenderer.captionTracks) ||
        [];

      this.tracks = rawTracks.map((t) => ({
        baseUrl: t.baseUrl || '',
        languageCode: t.languageCode || '',
        kind: t.kind || '',
        name:
          (t.name && t.name.simpleText) ||
          (t.name && Array.isArray(t.name.runs) && t.name.runs.map((r) => r.text).join('')) ||
          t.languageCode ||
          '字幕'
      }));

      const captured = capturedByVideo.get(vid) || [];
      const origCap = captured.find((c) => !c.tlang);
      if (origCap) {
        this.applyTimedText(origCap.body, {
          languageCode: origCap.lang || 'auto',
          kind: origCap.kind || '',
          name: origCap.name || origCap.lang || '字幕'
        });
        return;
      }

      if (!this.tracks.length) {
        this.statusText = '此视频无字幕轨道（可尝试开启原播放器 CC）';
        this.updateStatusUi();
        return;
      }

      // Pick best non-target track
      const sorted = [...this.tracks].sort((a, b) => {
        const sc = (t) =>
          (!/^zh/i.test(t.languageCode) ? 100 : 0) + (t.kind !== 'asr' ? 30 : 0) + (/^en/i.test(t.languageCode) ? 10 : 0);
        return sc(b) - sc(a);
      });
      await this.loadTrack(sorted[0], token);
    }

    async loadTrack(track, token) {
      if (!track || token !== this.sessionToken) return;
      this.selectedTrack = track;
      this.statusText = `正在加载 ${track.name}…`;
      this.updateStatusUi();

      if (track.baseUrl) {
        try {
          const u = new URL(track.baseUrl, location.origin);
          if (!u.searchParams.has('fmt')) u.searchParams.set('fmt', 'json3');
          const res = await nativeFetch(u.href, { credentials: 'include' });
          const body = await res.text();
          if (token !== this.sessionToken) return;
          if (res.ok && body.trim()) {
            this.applyTimedText(body, track);
            return;
          }
        } catch (_) {
          // fall through to player trigger
        }
      }

      // Trigger YouTube player captions so our fetch/XHR hook intercepts genuine PoToken timedtext
      try {
        const mp = document.getElementById('movie_player');
        if (mp && typeof mp.loadModule === 'function') mp.loadModule('captions');
        if (mp && typeof mp.setOption === 'function') {
          mp.setOption('captions', 'track', { languageCode: track.languageCode, kind: track.kind });
        }
      } catch (_) {
        // ignore
      }
      this.statusText = '等待播放器加载字幕（可点一次视频 CC 触发）';
      this.updateStatusUi();
    }

    handleCaptured(item) {
      if (!item || !item.body || item.tlang) return;
      if (item.videoId && this.videoId && item.videoId !== this.videoId) return;
      if (this.cues.length > 0 && this.selectedTrack && this.selectedTrack.languageCode === item.lang) return;
      this.applyTimedText(item.body, {
        languageCode: item.lang || 'auto',
        kind: item.kind || '',
        name: item.name || item.lang || '字幕'
      });
    }

    applyTimedText(body, track) {
      const parsed = parseTimedText(body);
      if (!parsed.length) return;
      this.selectedTrack = track;
      this.rawCues = parsed;
      this.rebuildAndTranslate();
    }

    rebuildAndTranslate() {
      const token = ++this.sessionToken;
      this.inFlight.clear();
      this.errorCooldownUntil = 0;
      this.cues = segmentCues(this.rawCues, this.settings.smartMerge);
      this.cacheMap = {};
      this.statusText = `正在翻译 (0/${this.cues.length})`;
      this.updateStatusUi();
      this.syncCue(true);
      this.runScheduler(token);
    }

    updateStatusUi() {
      if (this.dockStatusEl) {
        this.dockStatusEl.textContent = this.statusText;
      }
    }

    syncCue(force = false) {
      if (!this.settings.enabled || !this.videoId) return;
      const v = this.getVideoElement();
      if (!v || !this.cues.length) return;

      const idx = findCueIndex(this.cues, v.currentTime);
      const cue = idx >= 0 ? this.cues[idx] : null;

      if (idx >= 0) {
        this.ensureLookahead(idx);
      } else {
        const nextIdx = this.cues.findIndex((c) => c.end >= v.currentTime);
        if (nextIdx >= 0) this.ensureLookahead(nextIdx);
      }

      const mode = this.settings.displayMode;
      const showOrig = mode !== 'trans-only';

      const renderInto = (trEl, origEl) => {
        if (!trEl || !origEl) return;
        if (!cue) {
          trEl.textContent = '';
          origEl.textContent = '';
          return;
        }
        const trText = cue.translation || '翻译中…';
        const origText = showOrig ? cue.text : '';
        if (mode === 'bilingual-orig-top') {
          trEl.textContent = origText;
          origEl.textContent = trText;
        } else {
          trEl.textContent = trText;
          origEl.textContent = origText;
        }
      };

      if (this.overlayEl) {
        this.overlayEl.classList.toggle('hidden', !cue);
        renderInto(this.overlayTransEl, this.overlayOrigEl);
      }
      if (this.dockEl) {
        if (cue) {
          renderInto(this.dockTransEl, this.dockOrigEl);
        } else if (force) {
          this.dockTransEl.textContent = this.statusText;
          this.dockOrigEl.textContent = '';
        }
      }
      if (this.historyOpen) {
        this.renderHistory(idx);
      }
    }

    renderHistory(activeIdx = -1) {
      if (!this.dockHistoryEl) return;
      this.dockHistoryEl.style.display = this.historyOpen ? 'flex' : 'none';
      if (!this.historyOpen) return;

      const v = this.getVideoElement();
      let idx = activeIdx;
      if (idx < 0 && v) {
        idx = this.cues.findIndex((c) => c.end >= v.currentTime);
      }
      const start = Math.max(0, (idx >= 0 ? idx : 0) - 5);
      const end = Math.min(this.cues.length - 1, start + 12);

      this.dockHistoryEl.replaceChildren();
      for (let i = start; i <= end; i++) {
        const c = this.cues[i];
        const item = document.createElement('div');
        item.className = `ytbs-m-hist-item${i === idx ? ' active' : ''}`;
        item.textContent = `[${formatTime(c.start)}] ${c.translation || c.text}`;
        item.addEventListener('click', () => {
          const vid = this.getVideoElement();
          if (vid) {
            vid.currentTime = c.start;
            this.errorCooldownUntil = 0;
            this.syncCue(true);
          }
        });
        this.dockHistoryEl.appendChild(item);
      }
    }

    ensureLookahead(anchorIdx) {
      if (Date.now() < this.errorCooldownUntil) return;
      const cur = this.cues[anchorIdx];
      if (cur && !cur.translation && !this.inFlight.has(cur.id) && this.schedulerRunning && !this.expressRunning) {
        this.runExpress(anchorIdx, this.sessionToken);
      }
      if (!this.schedulerRunning) {
        const end = Math.min(this.cues.length - 1, anchorIdx + 24);
        for (let i = anchorIdx; i <= end; i++) {
          if (!this.cues[i].translation && !this.inFlight.has(this.cues[i].id)) {
            this.runScheduler(this.sessionToken);
            break;
          }
        }
      }
    }

    async translateIndices(indices, token) {
      if (!indices.length || token !== this.sessionToken) return false;
      const batch = indices.map((i) => this.cues[i]);
      batch.forEach((c) => this.inFlight.add(c.id));

      const first = indices[0];
      const prevContext = [];
      for (let p = Math.max(0, first - 2); p < first; p++) {
        prevContext.push(this.cues[p].translation ? `${this.cues[p].text} => ${this.cues[p].translation}` : this.cues[p].text);
      }

      const res = await translateBatch(
        batch.map((c) => c.text),
        this.settings,
        { videoTitle: this.videoTitle, prevContext }
      );
      batch.forEach((c) => this.inFlight.delete(c.id));
      if (token !== this.sessionToken) return false;

      if (res.ok && Array.isArray(res.translations)) {
        this.errorCooldownUntil = 0;
        batch.forEach((c, i) => {
          c.translation = res.translations[i] || c.text;
        });
        const done = this.cues.filter((c) => Boolean(c.translation)).length;
        this.statusText = `${res.engineUsed} · 已翻译 ${done}/${this.cues.length}`;
        this.updateStatusUi();
        this.syncCue(true);
        return true;
      }

      this.errorCooldownUntil = Date.now() + 5000;
      this.statusText = `翻译出错：${res.error || '请检查网络/Key'}`;
      this.updateStatusUi();
      return false;
    }

    async runExpress(anchorIdx, token) {
      if (this.expressRunning) return;
      this.expressRunning = true;
      try {
        const picked = [];
        for (let i = anchorIdx; i <= Math.min(this.cues.length - 1, anchorIdx + 5); i++) {
          if (!this.cues[i].translation && !this.inFlight.has(this.cues[i].id)) picked.push(i);
        }
        await this.translateIndices(picked, token);
      } finally {
        this.expressRunning = false;
      }
    }

    async runScheduler(token) {
      if (this.schedulerRunning) return;
      this.schedulerRunning = true;
      try {
        while (token === this.sessionToken && this.settings.enabled) {
          const v = this.getVideoElement();
          const curT = v ? v.currentTime : 0;
          let anchor = findCueIndex(this.cues, curT);
          if (anchor < 0) anchor = Math.max(0, this.cues.findIndex((c) => c.end >= curT));

          const isLlm = this.settings.engine === 'gemini' || this.settings.engine === 'openai';
          const batchSize = isLlm ? 10 : 14;
          const lookahead = isLlm ? 45 : 150;
          const picked = [];
          for (let i = anchor; i <= Math.min(this.cues.length - 1, anchor + lookahead) && picked.length < batchSize; i++) {
            if (!this.cues[i].translation && !this.inFlight.has(this.cues[i].id)) picked.push(i);
          }
          if (!picked.length) break;
          const ok = await this.translateIndices(picked, token);
          if (!ok) break;
          await new Promise((r) => setTimeout(r, isLlm ? 280 : 180));
        }
      } finally {
        this.schedulerRunning = false;
      }
    }

    // ==================== 6. iOS Bottom-Sheet Settings UI ====================
    openSheet() {
      if (!this.sheetBackdropEl) this.buildSheet();
      this.syncSheetValues();
      this.sheetBackdropEl.classList.remove('hidden');
    }

    buildSheet() {
      const backdrop = document.createElement('div');
      backdrop.className = 'ytbs-m-backdrop hidden';
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });

      const sheet = document.createElement('div');
      sheet.className = 'ytbs-m-sheet';

      const head = document.createElement('div');
      head.className = 'ytbs-m-sheet-head';
      const title = document.createElement('div');
      title.className = 'ytbs-m-sheet-title';
      title.textContent = '双语字幕 · iPhone 设置';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ytbs-m-chip';
      closeBtn.textContent = '完成';
      closeBtn.addEventListener('click', () => backdrop.classList.add('hidden'));
      head.appendChild(title);
      head.appendChild(closeBtn);
      sheet.appendChild(head);

      const mkSelectField = (labelText, options, onChange) => {
        const box = document.createElement('div');
        box.className = 'ytbs-m-field';
        const lbl = document.createElement('label');
        lbl.textContent = labelText;
        const sel = document.createElement('select');
        sel.className = 'ytbs-m-select';
        options.forEach(([val, text]) => {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = text;
          sel.appendChild(o);
        });
        sel.addEventListener('change', () => onChange(sel.value));
        box.appendChild(lbl);
        box.appendChild(sel);
        sheet.appendChild(box);
        return sel;
      };

      const mkInputField = (labelText, placeholder, type = 'text') => {
        const box = document.createElement('div');
        box.className = 'ytbs-m-field';
        const lbl = document.createElement('label');
        lbl.textContent = labelText;
        const inp = document.createElement('input');
        inp.type = type;
        inp.className = 'ytbs-m-input';
        inp.placeholder = placeholder;
        box.appendChild(lbl);
        box.appendChild(inp);
        sheet.appendChild(box);
        return { box, inp };
      };

      this.selEngine = mkSelectField(
        '翻译引擎',
        [
          ['google', 'Google 免费翻译（免 Key · 默认）'],
          ['microsoft', '微软 Edge 免费翻译（免 Key）'],
          ['gemini', 'Google Gemini 原生 API'],
          ['openai', 'OpenAI 兼容（DeepSeek / OpenAI）']
        ],
        async (v) => {
          this.settings.engine = v;
          this.toggleApiFields();
          await saveSettings(this.settings);
          if (this.rawCues.length) this.rebuildAndTranslate();
        }
      );

      this.selLayout = mkSelectField(
        '手机显示位置',
        [
          ['below', '视频下方毛玻璃播客栏（竖屏推荐，不挡画面）'],
          ['overlay', '视频画面内毛玻璃悬浮字幕（横屏推荐）']
        ],
        async (v) => {
          this.settings.layoutMode = v;
          await saveSettings(this.settings);
          this.applyVisualSettings();
          this.syncCue(true);
        }
      );

      this.selDisplay = mkSelectField(
        '双语顺序',
        [
          ['bilingual-trans-top', '译文在上 · 原文在下'],
          ['bilingual-orig-top', '原文在上 · 译文在下'],
          ['trans-only', '仅显示译文']
        ],
        async (v) => {
          this.settings.displayMode = v;
          await saveSettings(this.settings);
          this.syncCue(true);
        }
      );

      this.selTheme = mkSelectField(
        '毛玻璃风格',
        [
          ['dark', 'Apple 深色毛玻璃'],
          ['light', 'Apple 浅色毛玻璃']
        ],
        async (v) => {
          this.settings.glassTheme = v;
          await saveSettings(this.settings);
          this.applyVisualSettings();
        }
      );

      this.geminiKeyField = mkInputField('Gemini API Key', 'AIza...', 'password');
      this.geminiModelField = mkInputField('Gemini 模型名', 'gemini-3.5-flash-lite', 'text');

      this.openaiUrlField = mkInputField('OpenAI 兼容 Base URL', 'https://api.deepseek.com/v1', 'text');
      this.openaiKeyField = mkInputField('API Key', 'sk-...', 'password');
      this.openaiModelField = mkInputField('模型名 (Model)', 'deepseek-chat', 'text');

      const testMsg = document.createElement('div');
      testMsg.className = 'ytbs-m-test-msg';
      testMsg.style.display = 'none';
      this.sheetTestMsg = testMsg;

      const btnRow = document.createElement('div');
      btnRow.className = 'ytbs-m-btn-row';

      const fetchModelsBtn = document.createElement('button');
      fetchModelsBtn.type = 'button';
      fetchModelsBtn.className = 'ytbs-m-btn';
      fetchModelsBtn.textContent = '拉取 Gemini 模型';
      fetchModelsBtn.addEventListener('click', async () => {
        testMsg.style.display = '';
        testMsg.textContent = '正在查询可用 Gemini 模型…';
        try {
          const models = await listGeminiModels(this.geminiKeyField.inp.value);
          if (models.length) {
            this.geminiModelField.inp.value = models[0];
            testMsg.textContent = `已自动选用推荐模型：${models[0]}\n其他可用：${models.slice(1, 6).join(', ')}`;
          } else {
            testMsg.textContent = '未查到可用模型';
          }
        } catch (err) {
          testMsg.textContent = err.message || String(err);
        }
      });
      this.fetchModelsBtn = fetchModelsBtn;

      const testSaveBtn = document.createElement('button');
      testSaveBtn.type = 'button';
      testSaveBtn.className = 'ytbs-m-btn primary';
      testSaveBtn.textContent = '保存并测试翻译';
      testSaveBtn.addEventListener('click', async () => {
        this.settings.gemini.apiKey = this.geminiKeyField.inp.value.trim();
        this.settings.gemini.model = this.geminiModelField.inp.value.trim() || 'gemini-3.5-flash-lite';
        this.settings.openai.baseUrl = this.openaiUrlField.inp.value.trim();
        this.settings.openai.apiKey = this.openaiKeyField.inp.value.trim();
        this.settings.openai.model = this.openaiModelField.inp.value.trim();
        await saveSettings(this.settings);

        testMsg.style.display = '';
        testMsg.textContent = '正在测试翻译…';
        const testCfg = { ...this.settings, fallbackToFree: false };
        const res = await translateBatch(['Hello everyone, welcome back.'], testCfg, { videoTitle: 'Test' });
        if (res.ok) {
          testMsg.textContent = `✓ 连接成功！示例译文：${res.translations[0]}`;
          if (this.rawCues.length) this.rebuildAndTranslate();
        } else {
          testMsg.textContent = `✗ 测试失败：${res.error}`;
        }
      });

      const sizeMinus = document.createElement('button');
      sizeMinus.type = 'button';
      sizeMinus.className = 'ytbs-m-btn';
      sizeMinus.textContent = '字号 A-';
      sizeMinus.addEventListener('click', async () => {
        this.settings.transFontSize = Math.max(12, this.settings.transFontSize - 1);
        this.settings.origFontSize = Math.max(10, this.settings.origFontSize - 1);
        await saveSettings(this.settings);
        this.applyVisualSettings();
      });

      const sizePlus = document.createElement('button');
      sizePlus.type = 'button';
      sizePlus.className = 'ytbs-m-btn';
      sizePlus.textContent = '字号 A+';
      sizePlus.addEventListener('click', async () => {
        this.settings.transFontSize = Math.min(26, this.settings.transFontSize + 1);
        this.settings.origFontSize = Math.min(20, this.settings.origFontSize + 1);
        await saveSettings(this.settings);
        this.applyVisualSettings();
      });

      btnRow.appendChild(sizeMinus);
      btnRow.appendChild(sizePlus);
      btnRow.appendChild(fetchModelsBtn);
      btnRow.appendChild(testSaveBtn);

      sheet.appendChild(btnRow);
      sheet.appendChild(testMsg);
      backdrop.appendChild(sheet);
      document.body.appendChild(backdrop);
      this.sheetBackdropEl = backdrop;
    }

    toggleApiFields() {
      const eng = this.settings.engine;
      this.geminiKeyField.box.style.display = eng === 'gemini' ? '' : 'none';
      this.geminiModelField.box.style.display = eng === 'gemini' ? '' : 'none';
      this.fetchModelsBtn.style.display = eng === 'gemini' ? '' : 'none';
      this.openaiUrlField.box.style.display = eng === 'openai' ? '' : 'none';
      this.openaiKeyField.box.style.display = eng === 'openai' ? '' : 'none';
      this.openaiModelField.box.style.display = eng === 'openai' ? '' : 'none';
    }

    syncSheetValues() {
      this.selEngine.value = this.settings.engine;
      this.selLayout.value = this.settings.layoutMode;
      this.selDisplay.value = this.settings.displayMode;
      this.selTheme.value = this.settings.glassTheme;
      this.geminiKeyField.inp.value = this.settings.gemini.apiKey || '';
      this.geminiModelField.inp.value = this.settings.gemini.model || 'gemini-3.5-flash-lite';
      this.openaiUrlField.inp.value = this.settings.openai.baseUrl || 'https://api.deepseek.com/v1';
      this.openaiKeyField.inp.value = this.settings.openai.apiKey || '';
      this.openaiModelField.inp.value = this.settings.openai.model || 'deepseek-chat';
      this.toggleApiFields();
    }
  }

  new MobileBilingualApp().init();
})();
