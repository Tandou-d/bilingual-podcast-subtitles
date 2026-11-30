(function (root) {
  'use strict';

  function decodeHtmlEntities(str) {
    if (!str) return '';
    return str
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
        try {
          return String.fromCodePoint(parseInt(hex, 16));
        } catch (_) {
          return '';
        }
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        try {
          return String.fromCodePoint(parseInt(dec, 10));
        } catch (_) {
          return '';
        }
      })
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
  }

  function normalizeCueText(text) {
    if (!text) return '';
    return text
      .replace(/\u200B/g, '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseJson3(body) {
    const data = typeof body === 'string' ? JSON.parse(body) : body;
    if (!data || !Array.isArray(data.events)) return [];

    const rawCues = [];
    for (let i = 0; i < data.events.length; i++) {
      const ev = data.events[i];
      if (!ev || typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue;

      const joined = ev.segs.map((s) => (s && typeof s.utf8 === 'string' ? s.utf8 : '')).join('');
      const text = normalizeCueText(joined);
      if (!text) continue;

      const startSec = Math.max(0, ev.tStartMs / 1000);
      const durSec = typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0 ? ev.dDurationMs / 1000 : 0;

      // Handle aAppend events that belong to the same line right after the previous event
      if (ev.aAppend && rawCues.length > 0) {
        const prev = rawCues[rawCues.length - 1];
        if (startSec - prev.start < 0.15) {
          prev.text = normalizeCueText(`${prev.text} ${text}`);
          if (durSec > 0) {
            prev.end = Math.max(prev.end, startSec + durSec);
          }
          continue;
        }
      }

      rawCues.push({
        start: startSec,
        end: durSec > 0 ? startSec + durSec : startSec,
        text
      });
    }

    return finalizeRawCues(rawCues);
  }

  function parseXmlTimedText(body) {
    const rawCues = [];

    // Format 1: srv3 <p t="1240" d="4320"><s>Hello</s><s> world</s></p>
    const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let match;
    while ((match = pRegex.exec(body)) !== null) {
      const attrs = match[1];
      const inner = match[2];
      const tMatch = attrs.match(/\bt="(\d+(?:\.\d+)?)"/i);
      if (!tMatch) continue;
      const dMatch = attrs.match(/\bd="(\d+(?:\.\d+)?)"/i);

      const startSec = parseFloat(tMatch[1]) / 1000;
      const durSec = dMatch ? parseFloat(dMatch[1]) / 1000 : 0;

      // Strip <s> / other tags
      const stripped = inner.replace(/<[^>]+>/g, '');
      const text = normalizeCueText(decodeHtmlEntities(stripped));
      if (!text) continue;

      rawCues.push({
        start: Math.max(0, startSec),
        end: durSec > 0 ? startSec + durSec : startSec,
        text
      });
    }

    if (rawCues.length > 0) {
      return finalizeRawCues(rawCues);
    }

    // Format 2: classic <text start="1.24" dur="4.32">Hello world</text>
    const textRegex = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    while ((match = textRegex.exec(body)) !== null) {
      const attrs = match[1];
      const inner = match[2];
      const sMatch = attrs.match(/\bstart="(\d+(?:\.\d+)?)"/i);
      if (!sMatch) continue;
      const dMatch = attrs.match(/\bdur="(\d+(?:\.\d+)?)"/i);

      const startSec = parseFloat(sMatch[1]);
      const durSec = dMatch ? parseFloat(dMatch[1]) : 0;
      const stripped = inner.replace(/<[^>]+>/g, '');
      const text = normalizeCueText(decodeHtmlEntities(stripped));
      if (!text) continue;

      rawCues.push({
        start: Math.max(0, startSec),
        end: durSec > 0 ? startSec + durSec : startSec,
        text
      });
    }

    return finalizeRawCues(rawCues);
  }

  function parseVttTimestamp(ts) {
    const cleaned = String(ts || '')
      .trim()
      .replace(',', '.');
    if (!cleaned) return NaN;
    if (/^\d+(?:\.\d+)?s$/i.test(cleaned)) {
      return parseFloat(cleaned);
    }
    if (/^\d+(?:\.\d+)?ms$/i.test(cleaned)) {
      return parseFloat(cleaned) / 1000;
    }
    if (/^\d+t$/i.test(cleaned)) {
      // TTML tick rate (Netflix/standard default 10,000,000 ticks/sec)
      return parseFloat(cleaned) / 10000000;
    }
    const parts = cleaned.split(':');
    if (parts.length === 3) {
      return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
    }
    if (parts.length === 2) {
      return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
    }
    return NaN;
  }

  function parseBilibiliBcc(body) {
    const data = typeof body === 'string' ? JSON.parse(body) : body;
    if (!data || !Array.isArray(data.body)) return [];
    const rawCues = [];
    for (const item of data.body) {
      if (!item || typeof item.from !== 'number' || typeof item.content !== 'string') continue;
      const text = normalizeCueText(item.content);
      if (!text) continue;
      const start = Math.max(0, item.from);
      const end = typeof item.to === 'number' && item.to > start ? item.to : start + 3.0;
      rawCues.push({ start, end, text });
    }
    return finalizeRawCues(rawCues);
  }

  function parseTtml(body) {
    const rawCues = [];
    const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let match;
    while ((match = pRegex.exec(body)) !== null) {
      const attrs = match[1];
      const inner = match[2];
      const beginMatch = attrs.match(/\bbegin="([^"]+)"/i);
      if (!beginMatch) continue;
      const endMatch = attrs.match(/\bend="([^"]+)"/i);
      const durMatch = attrs.match(/\bdur="([^"]+)"/i);

      const startSec = parseVttTimestamp(beginMatch[1]);
      if (Number.isNaN(startSec)) continue;
      let endSec = endMatch ? parseVttTimestamp(endMatch[1]) : NaN;
      if (Number.isNaN(endSec) && durMatch) {
        const durSec = parseVttTimestamp(durMatch[1]);
        if (!Number.isNaN(durSec)) endSec = startSec + durSec;
      }

      const stripped = inner.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
      const text = normalizeCueText(decodeHtmlEntities(stripped));
      if (!text) continue;

      rawCues.push({
        start: Math.max(0, startSec),
        end: Number.isNaN(endSec) ? startSec : Math.max(startSec, endSec),
        text
      });
    }
    return finalizeRawCues(rawCues);
  }

  function parseWebVtt(body) {
    const rawCues = [];
    const blocks = body.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) continue;
      const timeIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeIdx < 0) continue;

      const timeParts = lines[timeIdx].split('-->');
      const startSec = parseVttTimestamp(timeParts[0]);
      const endSec = parseVttTimestamp((timeParts[1] || '').trim().split(/\s+/)[0]);
      if (Number.isNaN(startSec) || Number.isNaN(endSec)) continue;

      const textRaw = lines
        .slice(timeIdx + 1)
        .join(' ')
        .replace(/<[^>]+>/g, '');
      const text = normalizeCueText(decodeHtmlEntities(textRaw));
      if (!text) continue;

      rawCues.push({ start: Math.max(0, startSec), end: Math.max(startSec, endSec), text });
    }
    return finalizeRawCues(rawCues);
  }

  function finalizeRawCues(rawCues) {
    if (!rawCues.length) return [];

    // Sort by start time
    rawCues.sort((a, b) => a.start - b.start);

    const cleaned = [];
    for (let i = 0; i < rawCues.length; i++) {
      const cur = { ...rawCues[i] };
      const next = rawCues[i + 1];

      // Fill missing duration
      if (cur.end <= cur.start) {
        cur.end = next ? Math.min(cur.start + 4.5, Math.max(cur.start + 0.8, next.start)) : cur.start + 3.5;
      }

      if (cleaned.length > 0) {
        const prev = cleaned[cleaned.length - 1];
        // Skip exact duplicate within tiny window
        if (prev.text === cur.text && cur.start - prev.start < 2.0) {
          prev.end = Math.max(prev.end, cur.end);
          continue;
        }
        // Handle rolling ASR where current cue starts with previous cue's full text
        if (
          cur.start - prev.start < 4.5 &&
          cur.text.length > prev.text.length + 2 &&
          cur.text.toLowerCase().startsWith(prev.text.toLowerCase() + ' ')
        ) {
          const remainder = cur.text.slice(prev.text.length).trim();
          if (remainder) {
            cur.text = remainder;
          }
        }
      }

      cleaned.push(cur);
    }

    return cleaned;
  }

  function parseTimedText(body) {
    if (!body || typeof body !== 'string') return [];
    const trimmed = body.replace(/^\uFEFF/, '').trim();
    if (!trimmed) return [];

    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed.events)) return parseJson3(parsed);
        if (Array.isArray(parsed.body)) return parseBilibiliBcc(parsed);
      } catch (_) {
        // fall through
      }
    }
    if (trimmed.startsWith('WEBVTT') || /\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}/.test(trimmed)) {
      return parseWebVtt(trimmed);
    }
    if (trimmed.startsWith('<')) {
      if (/\bbegin="/i.test(trimmed)) {
        const ttml = parseTtml(trimmed);
        if (ttml.length > 0) return ttml;
      }
      return parseXmlTimedText(trimmed);
    }
    return [];
  }

  root.YTBS_PARSER = {
    parseTimedText,
    parseJson3,
    parseBilibiliBcc,
    parseTtml,
    parseXmlTimedText,
    parseWebVtt,
    decodeHtmlEntities,
    normalizeCueText
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
