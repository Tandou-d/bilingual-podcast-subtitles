import '../shared/defaults.js';

const { getTargetLangMeta } = globalThis.YTBS_CONFIG;

let msTokenCache = {
  token: '',
  expiresAt: 0
};

function sanitizeLine(text) {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractApiError(errText) {
  if (!errText) return '';
  try {
    const parsed = JSON.parse(errText);
    if (parsed && parsed.error && typeof parsed.error.message === 'string') {
      return parsed.error.message;
    }
    if (parsed && typeof parsed.message === 'string') {
      return parsed.message;
    }
  } catch (_) {
    // plain text
  }
  return String(errText).trim().slice(0, 320);
}

function withTimeout(init = {}, timeoutMs = 15000) {
  if (init && init.signal) return init;
  if (typeof AbortController === 'undefined') return init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    init: { ...init, signal: controller.signal },
    cleanup: () => clearTimeout(timer)
  };
}

async function fetchWithRetry(fetchImpl, url, init, retries = 2, baseDelayMs = 700, timeoutMs = 15000) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const wrapped = withTimeout(init, timeoutMs);
    const reqInit = wrapped.init || init;
    try {
      const res = await fetchImpl(url, reqInit);
      if (wrapped.cleanup) wrapped.cleanup();
      if (res.ok || ![429, 500, 502, 503, 504].includes(res.status) || attempt === retries) {
        return res;
      }
    } catch (err) {
      if (wrapped.cleanup) wrapped.cleanup();
      lastErr = err;
      if (attempt === retries) throw err;
    }
    await new Promise((r) => setTimeout(r, baseDelayMs * (attempt + 1)));
  }
  throw lastErr || new Error('请求超时');
}

function parseJsonFromLlm(raw) {
  if (!raw || typeof raw !== 'string') {
    throw new Error('大模型返回内容为空');
  }
  const trimmed = raw.trim();
  // Strip ```json ... ``` wrapper if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch (_) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('无法解析大模型返回的 JSON 译文');
  }
}

function buildLlmPrompts(texts, targetLangCode, context = {}, customPrompt = '') {
  const langMeta = getTargetLangMeta(targetLangCode);
  const targetName = langMeta.promptName;

  const systemParts = [
    `你是一位资深影视与科技视频字幕翻译专家，请将输入的视频字幕精准、自然、口语化地翻译为${targetName}。`,
    '翻译要求：',
    '1. 结合上下文与视频主题准确翻译专有名词、技术术语和梗，不要逐字机翻。',
    '2. 译文简洁流畅，适合在视频播放器字幕区快速阅读，保留原本语气。',
    '3. 严格按照输入的 JSON 键名（"0", "1", ...）输出一个合法的 JSON 对象，键名与数量必须完全一致，不要合并或遗漏条目，不要输出任何额外解释。'
  ];

  if (customPrompt && customPrompt.trim()) {
    systemParts.push(`用户补充要求：${customPrompt.trim()}`);
  }

  const inputMap = {};
  texts.forEach((t, idx) => {
    inputMap[String(idx)] = sanitizeLine(t);
  });

  const userLines = [];
  if (context.videoTitle) {
    userLines.push(`视频标题：${context.videoTitle}`);
  }
  if (Array.isArray(context.prevContext) && context.prevContext.length > 0) {
    userLines.push(`前文参考（仅供理解上下文，请勿包含在输出 JSON 中）：\n${context.prevContext.join('\n')}`);
  }
  userLines.push(`请翻译以下 JSON 中的每一条字幕，返回相同键名的 JSON：\n${JSON.stringify(inputMap, null, 2)}`);

  return {
    systemPrompt: systemParts.join('\n'),
    userPrompt: userLines.join('\n\n')
  };
}

function mapJsonTranslations(parsed, texts) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('译文 JSON 格式无效');
  }
  return texts.map((orig, idx) => {
    const val = parsed[String(idx)];
    if (typeof val === 'string' && val.trim()) {
      return sanitizeLine(val);
    }
    if (Array.isArray(parsed) && typeof parsed[idx] === 'string') {
      return sanitizeLine(parsed[idx]);
    }
    return sanitizeLine(orig);
  });
}

export async function translateWithGoogle(texts, targetLang, fetchImpl = fetch) {
  const cleaned = texts.map(sanitizeLine);
  if (cleaned.length === 0) return [];

  const joined = cleaned.join('\n');
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
    targetLang
  )}&dt=t`;

  const body = new URLSearchParams({ q: joined }).toString();
  const res = await fetchWithRetry(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
      },
      body
    },
    1,
    500,
    10000
  );

  if (!res.ok) {
    throw new Error(`Google 翻译请求失败 (${res.status})`);
  }

  const data = await res.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('Google 翻译返回结构异常');
  }

  const fullText = data[0]
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('');

  if (cleaned.length === 1) {
    return [sanitizeLine(fullText)];
  }

  const lines = fullText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  // Trim trailing empty line if Google appended one
  if (lines.length === cleaned.length + 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  if (lines.length === cleaned.length) {
    return lines.map((l, idx) => l || cleaned[idx]);
  }

  // Binary split fallback to guarantee 100% 1-to-1 alignment
  const mid = Math.ceil(cleaned.length / 2);
  const left = await translateWithGoogle(cleaned.slice(0, mid), targetLang, fetchImpl);
  const right = await translateWithGoogle(cleaned.slice(mid), targetLang, fetchImpl);
  return [...left, ...right];
}

async function getMicrosoftEdgeToken(fetchImpl = fetch, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && msTokenCache.token && now < msTokenCache.expiresAt) {
    return msTokenCache.token;
  }

  const res = await fetchWithRetry(
    fetchImpl,
    'https://edge.microsoft.com/translate/auth',
    { method: 'GET' },
    1,
    400,
    8000
  );
  if (!res.ok) {
    throw new Error(`获取微软翻译令牌失败 (${res.status})`);
  }
  const token = (await res.text()).trim();
  if (!token) {
    throw new Error('微软翻译令牌为空');
  }

  msTokenCache = {
    token,
    expiresAt: now + 7 * 60 * 1000
  };
  return token;
}

export async function translateWithMicrosoft(texts, targetLang, fetchImpl = fetch, retried = false) {
  const cleaned = texts.map(sanitizeLine);
  if (cleaned.length === 0) return [];

  const langMeta = getTargetLangMeta(targetLang);
  const msTo = langMeta.msCode || 'zh-Hans';
  const token = await getMicrosoftEdgeToken(fetchImpl, retried);

  const url = `https://api-edge.cognitive.microsofttranslator.com/translate?from=&to=${encodeURIComponent(
    msTo
  )}&api-version=3.0&includeSentenceLength=false`;

  const res = await fetchWithRetry(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(cleaned.map((Text) => ({ Text })))
    },
    1,
    500,
    10000
  );

  if (res.status === 401 && !retried) {
    return translateWithMicrosoft(cleaned, targetLang, fetchImpl, true);
  }

  if (!res.ok) {
    throw new Error(`微软翻译请求失败 (${res.status})`);
  }

  const data = await res.json();
  if (!Array.isArray(data) || data.length !== cleaned.length) {
    throw new Error('微软翻译返回长度不匹配');
  }

  return data.map((item, idx) => {
    const tr =
      item &&
      Array.isArray(item.translations) &&
      item.translations[0] &&
      typeof item.translations[0].text === 'string'
        ? sanitizeLine(item.translations[0].text)
        : '';
    return tr || cleaned[idx];
  });
}

export async function translateWithOpenAI(texts, targetLang, config, context = {}, fetchImpl = fetch) {
  const cleaned = texts.map(sanitizeLine);
  if (cleaned.length === 0) return [];

  const baseUrl = (config && config.baseUrl ? config.baseUrl : '').trim().replace(/\/+$/, '');
  const apiKey = (config && config.apiKey ? config.apiKey : '').trim();
  const model = (config && config.model ? config.model : '').trim();

  if (!baseUrl || !model) {
    throw new Error('请先在设置页填写大模型 Base URL 和 Model');
  }

  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(baseUrl);
  if (!apiKey && !isLocal) {
    throw new Error('请先在设置页填写大模型 API Key');
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const { systemPrompt, userPrompt } = buildLlmPrompts(
    cleaned,
    targetLang,
    context,
    config.customPrompt
  );

  const headers = {
    'Content-Type': 'application/json'
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const payloadBase = {
    model,
    temperature: 0.2,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ]
  };

  let res = await fetchWithRetry(fetchImpl, endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...payloadBase,
      response_format: { type: 'json_object' }
    })
  });

  // Some OpenAI-compatible gateways reject response_format; gracefully retry without it
  if (!res.ok && res.status === 400) {
    res = await fetchWithRetry(fetchImpl, endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payloadBase)
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`大模型 API 请求失败 (${res.status}): ${extractApiError(errText)}`);
  }

  const data = await res.json();
  const content =
    data &&
    Array.isArray(data.choices) &&
    data.choices[0] &&
    data.choices[0].message &&
    typeof data.choices[0].message.content === 'string'
      ? data.choices[0].message.content
      : '';

  const parsed = parseJsonFromLlm(content);
  return mapJsonTranslations(parsed, cleaned);
}

export async function translateWithGemini(texts, targetLang, config, context = {}, fetchImpl = fetch) {
  const cleaned = texts.map(sanitizeLine);
  if (cleaned.length === 0) return [];

  const apiKey = (config && config.apiKey ? config.apiKey : '').trim();
  const rawModel = (config && config.model ? config.model : 'gemini-3.5-flash-lite').trim();
  const model = rawModel.replace(/^models\//i, '');

  if (!apiKey) {
    throw new Error('请先在设置页填写 Gemini API Key');
  }

  const { systemPrompt, userPrompt } = buildLlmPrompts(
    cleaned,
    targetLang,
    context,
    config.customPrompt
  );

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetchWithRetry(fetchImpl, endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }]
        }
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API 请求失败 (${res.status}): ${extractApiError(errText)}`);
  }

  const data = await res.json();
  const content =
    data &&
    Array.isArray(data.candidates) &&
    data.candidates[0] &&
    data.candidates[0].content &&
    Array.isArray(data.candidates[0].content.parts)
      ? data.candidates[0].content.parts.map((p) => p.text || '').join('')
      : '';

  const parsed = parseJsonFromLlm(content);
  return mapJsonTranslations(parsed, cleaned);
}

export async function listGeminiModels(apiKey, fetchImpl = fetch) {
  const key = (apiKey || '').trim();
  if (!key) {
    throw new Error('请先填写 Gemini API Key');
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
    key
  )}&pageSize=100`;
  const res = await fetchImpl(url, { method: 'GET' });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`获取模型列表失败 (${res.status}): ${extractApiError(errText)}`);
  }
  const data = await res.json();
  const models = Array.isArray(data && data.models) ? data.models : [];
  return models
    .filter(
      (m) =>
        m &&
        typeof m.name === 'string' &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        /gemini/i.test(m.name) &&
        !/embedding|imagen|veo|tts|audio|robotics/i.test(m.name)
    )
    .map((m) => ({
      id: m.name.replace(/^models\//i, ''),
      displayName: m.displayName || m.name.replace(/^models\//i, '')
    }));
}

export async function translateBatch({ texts, settings, context = {} }, fetchImpl = fetch) {
  const engine = settings.engine || 'google';
  const targetLang = settings.targetLang || 'zh-CN';

  const runEngine = async (eng) => {
    if (eng === 'google') {
      return translateWithGoogle(texts, targetLang, fetchImpl);
    }
    if (eng === 'microsoft') {
      return translateWithMicrosoft(texts, targetLang, fetchImpl);
    }
    if (eng === 'openai') {
      return translateWithOpenAI(texts, targetLang, settings.openai, context, fetchImpl);
    }
    if (eng === 'gemini') {
      return translateWithGemini(texts, targetLang, settings.gemini, context, fetchImpl);
    }
    return translateWithGoogle(texts, targetLang, fetchImpl);
  };

  try {
    const translations = await runEngine(engine);
    return {
      ok: true,
      engineUsed: engine,
      translations
    };
  } catch (primaryErr) {
    const fallbackChain = [];
    if (engine === 'google') {
      fallbackChain.push('microsoft');
    } else if (engine === 'microsoft') {
      fallbackChain.push('google');
    } else if (settings.fallbackToFree) {
      fallbackChain.push('google', 'microsoft');
    }

    for (const fb of fallbackChain) {
      try {
        const translations = await runEngine(fb);
        return {
          ok: true,
          engineUsed: fb,
          fallbackFrom: engine,
          fallbackReason: primaryErr.message || String(primaryErr),
          translations
        };
      } catch (_) {
        // try next fallback
      }
    }

    return {
      ok: false,
      engineUsed: engine,
      error: primaryErr.message || String(primaryErr)
    };
  }
}
