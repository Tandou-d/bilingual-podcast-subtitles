(function (root) {
  'use strict';

  const CJK_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g;
  const SENTENCE_END_REGEX = /([.!?。？！…]["'”’)\]]*)$/;
  const ABBREV_END_REGEX = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|No|U\.S|U\.K)\.$/i;
  const CLAUSE_END_REGEX = /([,;，；:：—]["'”’)\]]*)$/;
  const CLAUSE_START_REGEX = /^(?:and|but|so|because|however|therefore|actually|basically|meanwhile|instead|although|though|while|when|if|then|now|well|first|second|finally)\b/i;

  function isCjkDominant(text) {
    if (!text) return false;
    const matches = text.match(CJK_REGEX);
    return Boolean(matches && matches.length / Math.max(1, text.length) > 0.3);
  }

  function joinTexts(a, b) {
    if (!a) return b || '';
    if (!b) return a;
    const aLast = a[a.length - 1];
    const bFirst = b[0];
    const aIsCjk = CJK_REGEX.test(aLast);
    CJK_REGEX.lastIndex = 0;
    const bIsCjk = CJK_REGEX.test(bFirst);
    CJK_REGEX.lastIndex = 0;

    if (aIsCjk && bIsCjk) {
      return a + b;
    }
    return `${a} ${b}`.replace(/\s+/g, ' ').trim();
  }

  function endsWithSentenceBoundary(text) {
    if (!text) return false;
    const trimmed = text.trim();
    if (!SENTENCE_END_REGEX.test(trimmed)) return false;
    if (ABBREV_END_REGEX.test(trimmed)) return false;
    return true;
  }

  function hashText(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function smoothTimeline(cues) {
    if (!cues.length) return [];
    const result = cues.map((c, idx) => ({
      id: idx,
      start: c.start,
      end: Math.max(c.end, c.start + 0.4),
      text: c.text,
      hash: hashText(c.text),
      translation: c.translation || ''
    }));

    for (let i = 0; i < result.length - 1; i++) {
      const cur = result[i];
      const next = result[i + 1];
      if (cur.end > next.start) {
        cur.end = Math.max(cur.start + 0.25, next.start);
      } else if (next.start - cur.end > 0 && next.start - cur.end < 0.28) {
        // Bridge tiny micro-gaps to prevent subtitle box flickering
        cur.end = next.start;
      }
    }

    return result;
  }

  function segmentCues(rawCues, options = {}) {
    if (!Array.isArray(rawCues) || rawCues.length === 0) return [];

    const smartMerge = options.smartMerge !== false;
    if (!smartMerge) {
      return smoothTimeline(rawCues);
    }

    const sampleText = rawCues
      .slice(0, 20)
      .map((c) => c.text)
      .join(' ');
    const cjk = isCjkDominant(sampleText);

    const maxChars = options.maxChars || (cjk ? 44 : 115);
    const softClauseChars = cjk ? 22 : 62;
    const minFlushChars = cjk ? 10 : 24;
    const maxDuration = options.maxDuration || 7.2;
    const maxGap = options.maxGap || 0.85;

    const merged = [];
    let buf = {
      start: rawCues[0].start,
      end: rawCues[0].end,
      text: rawCues[0].text
    };

    for (let i = 1; i < rawCues.length; i++) {
      const next = rawCues[i];
      const gap = next.start - buf.end;
      const combinedText = joinTexts(buf.text, next.text);
      const combinedDuration = Math.max(next.end, buf.end) - buf.start;

      const shouldFlush =
        endsWithSentenceBoundary(buf.text) ||
        gap >= maxGap ||
        combinedDuration > maxDuration ||
        (combinedText.length > maxChars && buf.text.length >= minFlushChars) ||
        (CLAUSE_END_REGEX.test(buf.text) && buf.text.length >= softClauseChars) ||
        (!cjk && buf.text.length >= softClauseChars && CLAUSE_START_REGEX.test(next.text));

      if (shouldFlush) {
        merged.push(buf);
        buf = {
          start: next.start,
          end: next.end,
          text: next.text
        };
      } else {
        buf.text = combinedText;
        buf.end = Math.max(buf.end, next.end);
      }
    }

    if (buf && buf.text) {
      merged.push(buf);
    }

    return smoothTimeline(merged);
  }

  function findActiveCueIndex(cues, currentTime) {
    if (!Array.isArray(cues) || cues.length === 0) return -1;
    let lo = 0;
    let hi = cues.length - 1;
    let candidate = -1;

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= currentTime) {
        candidate = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (candidate >= 0 && currentTime <= cues[candidate].end) {
      return candidate;
    }
    return -1;
  }

  function formatSrtTime(sec) {
    const safe = Math.max(0, Number(sec) || 0);
    const totalMs = Math.round(safe * 1000);
    const ms = totalMs % 1000;
    const totalSec = Math.floor(totalMs / 1000);
    const s = totalSec % 60;
    const totalMin = Math.floor(totalSec / 60);
    const m = totalMin % 60;
    const h = Math.floor(totalMin / 60);
    const pad = (n, len = 2) => String(n).padStart(len, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
  }

  function exportBilingualSrt(cues, mode = 'bilingual-trans-top') {
    if (!Array.isArray(cues) || cues.length === 0) return '';
    return cues
      .map((cue, i) => {
        const lines = [];
        if (mode === 'trans-only') {
          lines.push(cue.translation || cue.text);
        } else if (mode === 'orig-only') {
          lines.push(cue.text);
        } else if (mode === 'bilingual-orig-top') {
          lines.push(cue.text);
          if (cue.translation) lines.push(cue.translation);
        } else {
          if (cue.translation) lines.push(cue.translation);
          lines.push(cue.text);
        }
        return `${i + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${lines.join('\n')}`;
      })
      .join('\n\n') + '\n';
  }

  root.YTBS_SEGMENTER = {
    segmentCues,
    findActiveCueIndex,
    exportBilingualSrt,
    formatSrtTime,
    hashText,
    isCjkDominant
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
