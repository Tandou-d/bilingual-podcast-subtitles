(function (root) {
  'use strict';

  function isYouTube() {
    return /(?:^|\.)youtube\.com$/i.test(location.hostname);
  }

  function getPageMediaId() {
    try {
      const u = new URL(location.href);
      if (isYouTube()) {
        if (u.pathname === '/watch') return u.searchParams.get('v') || '';
        const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,})/);
        return m ? m[1] : '';
      }
      // For other sites (Bilibili, Coursera, Udemy, Vimeo, TED, etc.)
      const keyParams = ['p', 'bvid', 'aid', 'id', 'v', 'lecture', 'lesson'];
      const kept = [];
      keyParams.forEach((k) => {
        const val = u.searchParams.get(k);
        if (val) kept.push(`${k}=${val}`);
      });
      return `${u.origin}${u.pathname}${kept.length ? '?' + kept.join('&') : ''}`;
    } catch (_) {
      return location.href;
    }
  }

  function getPageTitle() {
    const raw = (document.title || '').trim();
    if (isYouTube()) {
      return raw.replace(/\s*-\s*YouTube\s*$/, '').trim();
    }
    return raw;
  }

  function findPrimaryVideo() {
    if (isYouTube()) {
      return document.querySelector('#movie_player video, video.html5-main-video');
    }

    const videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) return null;

    let best = null;
    let bestScore = -1;

    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      const visible = rect.width >= 200 && rect.height >= 110;
      const playing = !v.paused && !v.ended && v.readyState >= 2;
      if (!visible && !playing) continue;

      let score = rect.width * rect.height * 0.001;
      if (playing) score += 10000;
      if (v.textTracks && v.textTracks.length > 0) score += 2000;
      if (v.querySelector('track[kind="subtitles"], track[kind="captions"]')) score += 1500;
      if (v.duration && Number.isFinite(v.duration) && v.duration > 30) score += 500;

      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }

    return best;
  }

  function findPlayerContainer(video) {
    if (isYouTube()) {
      return (
        document.getElementById('movie_player') ||
        document.querySelector('.html5-video-player')
      );
    }
    if (!video) return null;

    if (document.fullscreenElement && document.fullscreenElement.contains(video)) {
      return document.fullscreenElement;
    }

    // Known player containers first
    const known = video.closest(
      '.bpx-player-video-area, .bilibili-player-video-wrap, .video-js, .plyr, .jwplayer, .vjs-tech, [data-uia="video-canvas"], .rc-VideoMiniPlayer, .vp-video-wrapper'
    );
    if (known && known !== video) {
      const style = window.getComputedStyle(known);
      if (style.position === 'static') {
        known.style.position = 'relative';
      }
      return known;
    }

    const vRect = video.getBoundingClientRect();
    let candidate = video.parentElement;
    let best = video.parentElement;
    for (let depth = 0; depth < 4 && candidate && candidate !== document.body; depth++) {
      const cRect = candidate.getBoundingClientRect();
      const style = window.getComputedStyle(candidate);
      const fitsClosely =
        cRect.width >= vRect.width * 0.9 &&
        cRect.width <= vRect.width * 1.25 &&
        cRect.height >= vRect.height * 0.9 &&
        cRect.height <= vRect.height * 1.3;
      if (fitsClosely && style.position !== 'static') {
        best = candidate;
      }
      candidate = candidate.parentElement;
    }

    if (best) {
      const style = window.getComputedStyle(best);
      if (style.position === 'static') {
        best.style.position = 'relative';
      }
    }
    return best;
  }

  function extractHtml5Tracks(video) {
    if (!video) return [];
    const results = [];
    const seen = new Set();

    // 1. Inspect <track> DOM elements (often carry direct .vtt URLs)
    const trackEls = Array.from(video.querySelectorAll('track'));
    trackEls.forEach((el, idx) => {
      const kind = (el.kind || 'subtitles').toLowerCase();
      if (kind !== 'subtitles' && kind !== 'captions' && kind !== '') return;
      const lang = el.srclang || el.getAttribute('srclang') || 'auto';
      const name = el.label || lang || `Track ${idx + 1}`;
      const src = el.src || el.getAttribute('src') || '';
      const key = `html5|${lang}|${name}|${idx}`;
      seen.add(`${lang}|${name}`);
      results.push({
        trackKey: key,
        languageCode: lang,
        name,
        kind: kind === 'captions' ? 'asr' : '',
        baseUrl: src,
        textTrack: el.track || null
      });
    });

    // 2. Inspect JS-attached video.textTracks
    if (video.textTracks) {
      for (let i = 0; i < video.textTracks.length; i++) {
        const tt = video.textTracks[i];
        if (!tt) continue;
        const kind = (tt.kind || '').toLowerCase();
        if (kind && kind !== 'subtitles' && kind !== 'captions') continue;
        const lang = tt.language || 'auto';
        const name = tt.label || lang || `Track ${i + 1}`;
        const sig = `${lang}|${name}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        results.push({
          trackKey: `tt|${lang}|${name}|${i}`,
          languageCode: lang,
          name,
          kind: kind === 'captions' ? 'asr' : '',
          baseUrl: '',
          textTrack: tt
        });
      }
    }

    return results;
  }

  function readCuesFromTextTrack(textTrack, timeoutMs = 2500) {
    if (!textTrack) return Promise.resolve([]);

    const convert = () => {
      const list = textTrack.cues;
      if (!list || list.length === 0) return [];
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const cue = list[i];
        if (!cue) continue;
        const rawText = typeof cue.text === 'string' ? cue.text : '';
        const cleaned = rawText
          .replace(/<[^>]+>/g, '')
          .replace(/[\r\n]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!cleaned) continue;
        out.push({
          start: Math.max(0, Number(cue.startTime) || 0),
          end: Math.max(Number(cue.startTime) || 0, Number(cue.endTime) || 0),
          text: cleaned
        });
      }
      return out;
    };

    try {
      // Setting mode = 'hidden' triggers browser loading without displaying native captions
      if (textTrack.mode === 'disabled') {
        textTrack.mode = 'hidden';
      }
    } catch (_) {
      // ignore
    }

    const immediate = convert();
    if (immediate.length > 0) return Promise.resolve(immediate);

    return new Promise((resolve) => {
      const started = Date.now();
      const timer = setInterval(() => {
        const cues = convert();
        if (cues.length > 0 || Date.now() - started >= timeoutMs) {
          clearInterval(timer);
          resolve(cues);
        }
      }, 150);
    });
  }

  const DOM_CAPTION_SELECTORS = [
    '.ytp-caption-segment',
    '.bpx-player-subtitle-panel-text',
    '.bili-subtitle-x-subtitle-panel-text',
    '.bilibili-player-video-subtitle',
    '.player-timedtext-text-container',
    '.vjs-text-track-cue > div',
    '.vjs-text-track-display > div',
    '.jw-text-track-cue',
    '.shaka-text-container span',
    '.plyr__caption',
    '[data-purpose="captions-cue-text"]'
  ].join(', ');

  function readDomCaptionText(container) {
    const scope = container || document;
    const nodes = scope.querySelectorAll(DOM_CAPTION_SELECTORS);
    if (!nodes || nodes.length === 0) return '';
    return Array.from(nodes)
      .map((el) => (el.textContent || '').trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  root.YTBS_SITE = {
    isYouTube,
    getPageMediaId,
    getPageTitle,
    findPrimaryVideo,
    findPlayerContainer,
    extractHtml5Tracks,
    readCuesFromTextTrack,
    readDomCaptionText
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
