import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Load classic browser scripts into globalThis for direct testing
function loadClassicScript(relPath) {
  const fullPath = path.join(rootDir, relPath);
  const code = fs.readFileSync(fullPath, 'utf8');
  vm.runInThisContext(code, { filename: fullPath });
}

loadClassicScript('src/shared/defaults.js');
loadClassicScript('src/content/parser.js');
loadClassicScript('src/content/segmenter.js');

const { parseTimedText } = globalThis.YTBS_PARSER;
const { segmentCues, findActiveCueIndex, exportBilingualSrt } = globalThis.YTBS_SEGMENTER;
const {
  translateWithGoogle,
  translateWithMicrosoft,
  translateWithOpenAI,
  translateWithGemini,
  translateBatch
} = await import('../src/background/translators.js');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('Running YouTube Bilingual Subtitles Pro tests...\n');

await test('manifest.json is valid MV3 with all referenced files existing', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  const filesToCheck = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.options_page,
    ...Object.values(manifest.icons),
    ...manifest.content_scripts.flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
  ];
  for (const rel of filesToCheck) {
    assert.ok(fs.existsSync(path.join(rootDir, rel)), `Missing file referenced in manifest: ${rel}`);
  }
});

await test('content scripts are 100% TrustedHTML safe (no innerHTML / outerHTML / insertAdjacentHTML)', () => {
  const contentDir = path.join(rootDir, 'src/content');
  for (const file of fs.readdirSync(contentDir)) {
    if (!file.endsWith('.js')) continue;
    const code = fs.readFileSync(path.join(contentDir, file), 'utf8');
    assert.equal(
      /\b(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(code),
      false,
      `Unsafe HTML sink found in src/content/${file} (blocked by YouTube Trusted Types CSP)`
    );
  }
  const mobileScript = fs.readFileSync(
    path.join(rootDir, 'mobile/bilingual-podcast-subtitles.user.js'),
    'utf8'
  );
  assert.ok(mobileScript.includes('==UserScript==') && mobileScript.includes('@match        https://m.youtube.com/*'));
  assert.equal(/\b(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(mobileScript), false);
});

await test('parser: parses YouTube json3 with ASR aAppend and rolling repeats', () => {
  const json3 = JSON.stringify({
    events: [
      { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: '\n' }] },
      { tStartMs: 1000, dDurationMs: 2200, segs: [{ utf8: 'Hello' }, { utf8: ' everyone' }] },
      { tStartMs: 1050, dDurationMs: 500, aAppend: 1, segs: [{ utf8: 'today' }] },
      { tStartMs: 3200, dDurationMs: 2500, segs: [{ utf8: 'Hello everyone today we build subtitles' }] }
    ]
  });
  const cues = parseTimedText(json3);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Hello everyone today');
  assert.equal(cues[1].text, 'we build subtitles');
});

await test('parser: parses srv3 XML and classic XML with HTML entities', () => {
  const srv3 = `<timedtext format="3"><body><p t="1500" d="2500"><s>It&#39;s </s><s>fast &amp; clean!</s></p></body></timedtext>`;
  const cues1 = parseTimedText(srv3);
  assert.equal(cues1.length, 1);
  assert.equal(cues1[0].text, "It's fast & clean!");
  assert.equal(cues1[0].start, 1.5);
  assert.equal(cues1[0].end, 4.0);

  const classic = `<transcript><text start="2.0" dur="3.0">&quot;Hello&quot;\nworld</text></transcript>`;
  const cues2 = parseTimedText(classic);
  assert.equal(cues2.length, 1);
  assert.equal(cues2[0].text, '"Hello" world');
});

await test('parser: parses WebVTT with inline tags', () => {
  const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:03.500\n<c>Hello</c> <00:00:02.000>world!\n`;
  const cues = parseTimedText(vtt);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].text, 'Hello world!');
  assert.equal(cues[0].start, 1);
  assert.equal(cues[0].end, 3.5);
});

await test('parser: parses SRT, Bilibili BCC JSON, and TTML/Netflix ticks', () => {
  const srt = `1\n00:01:02,250 --> 00:01:05,500\nFirst line\nsecond line\n`;
  const srtCues = parseTimedText(srt);
  assert.equal(srtCues.length, 1);
  assert.equal(srtCues[0].start, 62.25);
  assert.equal(srtCues[0].end, 65.5);
  assert.equal(srtCues[0].text, 'First line second line');

  const bcc = JSON.stringify({
    body: [
      { from: 1.2, to: 3.8, content: 'Welcome to Bilibili' },
      { from: 4.0, to: 6.5, content: 'Second cue' }
    ]
  });
  const bccCues = parseTimedText(bcc);
  assert.equal(bccCues.length, 2);
  assert.equal(bccCues[0].text, 'Welcome to Bilibili');

  const ttml = `<tt><body><div><p begin="15000000t" end="45000000t">Hello<br/>TTML</p></div></body></tt>`;
  const ttmlCues = parseTimedText(ttml);
  assert.equal(ttmlCues.length, 1);
  assert.equal(ttmlCues[0].start, 1.5);
  assert.equal(ttmlCues[0].end, 4.5);
  assert.equal(ttmlCues[0].text, 'Hello TTML');
});

await test('segmenter: merges fragmented cues into complete sentences without breaking abbreviations', () => {
  const raw = [
    { start: 0.0, end: 1.8, text: 'Today Dr.' },
    { start: 1.8, end: 3.4, text: 'Smith explains transformers.' },
    { start: 3.5, end: 5.0, text: 'Next sentence starts here' },
    { start: 6.2, end: 8.0, text: 'after a long silence pause.' }
  ];
  const merged = segmentCues(raw, { smartMerge: true });
  assert.equal(merged.length, 3);
  assert.equal(merged[0].text, 'Today Dr. Smith explains transformers.');
  // Micro-gap between 3.4 and 3.5 should be bridged to prevent flicker
  assert.equal(merged[0].end, 3.5);
  assert.equal(merged[1].text, 'Next sentence starts here');
  assert.equal(merged[2].text, 'after a long silence pause.');
});

await test('segmenter: binary search finds active cue accurately', () => {
  const cues = segmentCues([
    { start: 1.0, end: 3.0, text: 'First.' },
    { start: 5.0, end: 7.0, text: 'Second.' }
  ]);
  assert.equal(findActiveCueIndex(cues, 0.5), -1);
  assert.equal(findActiveCueIndex(cues, 2.0), 0);
  assert.equal(findActiveCueIndex(cues, 4.0), -1);
  assert.equal(findActiveCueIndex(cues, 6.5), 1);
});

await test('segmenter: exports valid bilingual SRT', () => {
  const cues = [
    { id: 0, start: 1.25, end: 4.5, text: 'Hello world.', translation: '你好世界。' }
  ];
  const srt = exportBilingualSrt(cues, 'bilingual-trans-top');
  assert.ok(srt.includes('00:00:01,250 --> 00:00:04,500'));
  assert.ok(srt.includes('你好世界。\nHello world.'));
});

await test('translators: Google recovers from newline mismatch via binary split', async () => {
  let calls = 0;
  const mockFetch = async (_url, init) => {
    calls++;
    const params = new URLSearchParams(init.body);
    const lines = params.get('q').split('\n');
    // Force a newline mismatch when batch size === 4, succeed for smaller batches
    if (lines.length === 4) {
      return {
        ok: true,
        status: 200,
        json: async () => [[['合并错了的一整行', null]]]
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => [[[`${lines.map((l) => `ZH:${l}`).join('\n')}`, null]]]
    };
  };

  const out = await translateWithGoogle(['A', 'B', 'C', 'D'], 'zh-CN', mockFetch);
  assert.deepEqual(out, ['ZH:A', 'ZH:B', 'ZH:C', 'ZH:D']);
  assert.equal(calls, 3); // 1 failed batch + 2 halves
});

await test('translators: Microsoft fetches token and retries on 401', async () => {
  let translateCalls = 0;
  const mockFetch = async (url, init) => {
    if (url.includes('/translate/auth')) {
      return { ok: true, status: 200, text: async () => `tok_${translateCalls}` };
    }
    translateCalls++;
    if (translateCalls === 1) {
      return { ok: false, status: 401, json: async () => ({}) };
    }
    const items = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => items.map((it) => ({ translations: [{ text: `MS:${it.Text}` }] }))
    };
  };

  const out = await translateWithMicrosoft(['Hi', 'Bye'], 'zh-CN', mockFetch);
  assert.deepEqual(out, ['MS:Hi', 'MS:Bye']);
  assert.equal(translateCalls, 2);
});

await test('translators: OpenAI parses fenced JSON and retries when response_format rejected', async () => {
  let calls = 0;
  const mockFetch = async (_url, init) => {
    calls++;
    const body = JSON.parse(init.body);
    if (body.response_format) {
      return { ok: false, status: 400, text: async () => 'response_format not supported' };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: '```json\n{"0": "大家好", "1": "欢迎回来"}\n```'
            }
          }
        ]
      })
    };
  };

  const out = await translateWithOpenAI(
    ['Hello everyone', 'Welcome back'],
    'zh-CN',
    { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b', apiKey: '' },
    { videoTitle: 'Demo' },
    mockFetch
  );
  assert.deepEqual(out, ['大家好', '欢迎回来']);
  assert.equal(calls, 2);
});

await test('translators: Gemini parses native JSON response', async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [
        {
          content: {
            parts: [{ text: '{"0": "你好", "1": "世界"}' }]
          }
        }
      ]
    })
  });
  const out = await translateWithGemini(
    ['Hello', 'World'],
    'zh-CN',
    { apiKey: 'AIzaTest', model: 'gemini-2.5-flash' },
    {},
    mockFetch
  );
  assert.deepEqual(out, ['你好', '世界']);
});

await test('translators: translateBatch falls back from LLM to free engine when enabled', async () => {
  const mockFetch = async (url, init) => {
    if (url.includes('translate.googleapis.com')) {
      const q = new URLSearchParams(init.body).get('q');
      return {
        ok: true,
        status: 200,
        json: async () => [[[`FREE:${q}`, null]]]
      };
    }
    return { ok: false, status: 401, text: async () => 'Invalid key' };
  };

  const res = await translateBatch(
    {
      texts: ['Hello'],
      settings: globalThis.YTBS_CONFIG.mergeSettings({
        engine: 'openai',
        fallbackToFree: true,
        openai: { baseUrl: 'https://api.openai.com/v1', apiKey: 'bad', model: 'gpt-4o-mini' }
      })
    },
    mockFetch
  );

  assert.equal(res.ok, true);
  assert.equal(res.engineUsed, 'google');
  assert.equal(res.fallbackFrom, 'openai');
  assert.deepEqual(res.translations, ['FREE:Hello']);
});

console.log(`\nTotal passed: ${passed}`);
