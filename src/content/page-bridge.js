(function () {
  'use strict';

  if (window.__YTBS_BRIDGE_INSTALLED__) return;
  window.__YTBS_BRIDGE_INSTALLED__ = true;

  const MSG_SOURCE_PAGE = 'YTBS_PAGE_BRIDGE';
  const MSG_SOURCE_CONTENT = 'YTBS_CONTENT_SCRIPT';

  // Store captured timedtext payloads keyed by videoId -> array of payloads
  const capturedByVideo = new Map();
  const MAX_VIDEOS_CACHED = 12;

  function isYouTubeHost() {
    return /(?:^|\.)youtube\.com$/i.test(location.hostname);
  }

  function getCurrentVideoId() {
    try {
      const url = new URL(location.href);
      if (isYouTubeHost()) {
        if (url.pathname === '/watch') {
          return url.searchParams.get('v') || '';
        }
        const shortsMatch = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{6,})/);
        if (shortsMatch) return shortsMatch[1];
        const embedMatch = url.pathname.match(/^\/embed\/([a-zA-Z0-9_-]{6,})/);
        if (embedMatch) return embedMatch[1];
        const liveMatch = url.pathname.match(/^\/live\/([a-zA-Z0-9_-]{6,})/);
        if (liveMatch) return liveMatch[1];
        return '';
      }
      return `${url.origin}${url.pathname}`;
    } catch (_) {
      // ignore
    }
    return '';
  }

  function postToContent(type, payload, requestId) {
    try {
      window.postMessage(
        {
          source: MSG_SOURCE_PAGE,
          type,
          payload,
          requestId
        },
        '*'
      );
    } catch (_) {
      // ignore
    }
  }

  const GENERIC_SUBTITLE_EXT_RE = /\.(?:vtt|srt|ttml|dfxp)(?:$|\?)/i;
  const BILIBILI_SUBTITLE_RE = /(?:aisubtitle\.hdslb\.com|bfs\/subtitle\/)/i;
  const GENERIC_SUBTITLE_HINT_RE = /(?:timedtext|subtitle|caption)/i;
  const MEDIA_BINARY_EXT_RE = /\.(?:mp4|m4s|m4a|m4v|ts|webm|mkv|mp3|aac|jpg|jpeg|png|webp|gif|woff2?|css|js)(?:$|\?)/i;

  function parseTimedTextUrl(rawUrl) {
    try {
      const u = new URL(rawUrl, location.origin);
      if (u.pathname.includes('/api/timedtext')) {
        return {
          url: u.href,
          site: 'youtube',
          videoId: u.searchParams.get('v') || getCurrentVideoId(),
          lang: u.searchParams.get('lang') || '',
          tlang: u.searchParams.get('tlang') || '',
          kind: u.searchParams.get('kind') || '',
          name: u.searchParams.get('name') || '',
          fmt: u.searchParams.get('fmt') || ''
        };
      }

      if (isYouTubeHost()) return null;
      if (MEDIA_BINARY_EXT_RE.test(u.pathname)) return null;

      const isBili = BILIBILI_SUBTITLE_RE.test(u.href);
      const isSubExt = GENERIC_SUBTITLE_EXT_RE.test(u.pathname);
      const isHint = GENERIC_SUBTITLE_HINT_RE.test(u.pathname);
      if (!isBili && !isSubExt && !isHint) return null;

      const fileName = u.pathname.split('/').pop() || 'subtitle';
      return {
        url: u.href,
        site: isBili ? 'bilibili' : 'generic',
        videoId: getCurrentVideoId(),
        lang: u.searchParams.get('lang') || u.searchParams.get('lan') || 'auto',
        tlang: '',
        kind: '',
        name: decodeURIComponent(fileName).slice(0, 32),
        fmt: isBili ? 'bcc' : isSubExt ? 'vtt' : ''
      };
    } catch (_) {
      return null;
    }
  }

  function looksLikeSubtitlePayload(text) {
    if (!text || text.length > 2_000_000) return false;
    const t = text.replace(/^\uFEFF/, '').trim();
    if (!t) return false;
    if (t.startsWith('WEBVTT')) return true;
    if (/\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}/.test(t.slice(0, 600))) return true;
    if (t.startsWith('{') && (t.includes('"events"') || t.includes('"body"'))) return true;
    if (t.startsWith('<') && (t.includes('<p ') || t.includes('<text ') || t.includes('<tt '))) {
      return true;
    }
    return false;
  }

  function recordAndEmitCapture(meta, body) {
    if (!body || typeof body !== 'string' || !body.trim()) return;
    if (meta.site !== 'youtube' && !looksLikeSubtitlePayload(body)) return;
    const item = {
      ...meta,
      body,
      capturedAt: Date.now()
    };

    const vid = item.videoId || getCurrentVideoId();
    if (vid) {
      item.videoId = vid;
      if (!capturedByVideo.has(vid)) {
        if (capturedByVideo.size >= MAX_VIDEOS_CACHED) {
          const oldestKey = capturedByVideo.keys().next().value;
          capturedByVideo.delete(oldestKey);
        }
        capturedByVideo.set(vid, []);
      }
      const list = capturedByVideo.get(vid);
      const dedupKey = `${item.lang}|${item.tlang}|${item.kind}|${item.name}`;
      const existingIdx = list.findIndex(
        (x) => `${x.lang}|${x.tlang}|${x.kind}|${x.name}` === dedupKey
      );
      if (existingIdx >= 0) {
        list[existingIdx] = item;
      } else {
        list.push(item);
      }
    }

    postToContent('TIMEDTEXT_CAPTURED', item);
  }

  // Hook window.fetch
  const nativeFetch = window.fetch.bind(window);
  window.fetch = function (...args) {
    const req = args[0];
    const reqUrl = typeof req === 'string' ? req : req && req.url ? req.url : '';
    const meta = parseTimedTextUrl(reqUrl);
    const promise = nativeFetch(...args);

    if (meta) {
      promise
        .then((res) => {
          if (!res || !res.ok) return;
          return res
            .clone()
            .text()
            .then((text) => {
              recordAndEmitCapture(meta, text);
            });
        })
        .catch(() => {});
    }

    return promise;
  };

  // Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      this.__ytbsTimedTextMeta = typeof url === 'string' ? parseTimedTextUrl(url) : null;
    } catch (_) {
      this.__ytbsTimedTextMeta = null;
    }
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    if (this.__ytbsTimedTextMeta) {
      const meta = this.__ytbsTimedTextMeta;
      this.addEventListener(
        'load',
        function () {
          try {
            if (this.status >= 200 && this.status < 300) {
              const text =
                typeof this.responseText === 'string'
                  ? this.responseText
                  : typeof this.response === 'string'
                    ? this.response
                    : '';
              recordAndEmitCapture(meta, text);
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

  function getPlayerElement() {
    return (
      document.getElementById('movie_player') ||
      document.querySelector('.html5-video-player')
    );
  }

  function extractTrackName(track) {
    if (!track) return '';
    if (typeof track.name === 'string') return track.name;
    if (track.name && typeof track.name.simpleText === 'string') return track.name.simpleText;
    if (track.name && Array.isArray(track.name.runs)) {
      return track.name.runs.map((r) => r.text || '').join('');
    }
    if (typeof track.displayName === 'string') return track.displayName;
    return track.languageCode || '';
  }

  function getPlayerInfo() {
    const player = getPlayerElement();
    const urlVideoId = getCurrentVideoId();
    let playerResponse = null;

    try {
      if (player && typeof player.getPlayerResponse === 'function') {
        playerResponse = player.getPlayerResponse();
      }
    } catch (_) {
      // ignore
    }

    if (
      (!playerResponse ||
        !playerResponse.videoDetails ||
        (urlVideoId && playerResponse.videoDetails.videoId !== urlVideoId)) &&
      window.ytInitialPlayerResponse &&
      window.ytInitialPlayerResponse.videoDetails &&
      (!urlVideoId || window.ytInitialPlayerResponse.videoDetails.videoId === urlVideoId)
    ) {
      playerResponse = window.ytInitialPlayerResponse;
    }

    const videoId =
      (playerResponse && playerResponse.videoDetails && playerResponse.videoDetails.videoId) ||
      urlVideoId ||
      '';
    const title =
      (playerResponse && playerResponse.videoDetails && playerResponse.videoDetails.title) ||
      document.title.replace(/\s*-\s*YouTube\s*$/, '').trim() ||
      '';
    const isLive = Boolean(
      playerResponse &&
        playerResponse.videoDetails &&
        playerResponse.videoDetails.isLiveContent &&
        playerResponse.videoDetails.isLive
    );

    const rawTracks =
      playerResponse &&
      playerResponse.captions &&
      playerResponse.captions.playerCaptionsTracklistRenderer &&
      Array.isArray(playerResponse.captions.playerCaptionsTracklistRenderer.captionTracks)
        ? playerResponse.captions.playerCaptionsTracklistRenderer.captionTracks
        : [];

    let tracks = rawTracks.map((t) => ({
      baseUrl: t.baseUrl || '',
      vssId: t.vssId || '',
      languageCode: t.languageCode || '',
      name: extractTrackName(t),
      kind: t.kind || '',
      isTranslatable: Boolean(t.isTranslatable)
    }));

    // Supplement with live player caption tracklist if available
    try {
      if (player && typeof player.getOption === 'function') {
        const liveTracklist = player.getOption('captions', 'tracklist');
        if (Array.isArray(liveTracklist) && liveTracklist.length > 0 && tracks.length === 0) {
          tracks = liveTracklist.map((t) => ({
            baseUrl: '',
            vssId: t.vss_id || t.vssId || '',
            languageCode: t.languageCode || '',
            name: extractTrackName(t),
            kind: t.kind || '',
            isTranslatable: Boolean(t.is_translateable || t.isTranslatable)
          }));
        }
      }
    } catch (_) {
      // ignore
    }

    const captured = videoId && capturedByVideo.has(videoId) ? capturedByVideo.get(videoId) : [];

    return {
      videoId,
      title,
      isLive,
      tracks,
      captured
    };
  }

  async function fetchTrackDirect(baseUrl) {
    if (!baseUrl) return { ok: false, body: '', status: 0 };
    try {
      const u = new URL(baseUrl, location.origin);
      if (!u.searchParams.has('fmt')) {
        u.searchParams.set('fmt', 'json3');
      }
      const res = await nativeFetch(u.href, { credentials: 'include' });
      const body = await res.text();
      return { ok: res.ok && body.trim().length > 0, status: res.status, body };
    } catch (err) {
      return { ok: false, status: 0, body: '', error: String(err) };
    }
  }

  function triggerPlayerTrack(track) {
    const player = getPlayerElement();
    if (!player) return false;
    try {
      if (typeof player.loadModule === 'function') {
        player.loadModule('captions');
      }
      if (typeof player.setOption === 'function') {
        const option = {};
        if (track && track.languageCode) option.languageCode = track.languageCode;
        if (track && track.vssId) option.vss_id = track.vssId;
        if (track && track.kind) option.kind = track.kind;
        if (track && track.name) option.name = track.name;
        player.setOption('captions', 'track', option);
        return true;
      }
    } catch (_) {
      // ignore
    }

    // Fallback: click CC button if currently off
    try {
      const ccBtn = document.querySelector('.ytp-subtitles-button');
      if (ccBtn && ccBtn.getAttribute('aria-pressed') === 'false') {
        ccBtn.click();
        return true;
      }
    } catch (_) {
      // ignore
    }
    return false;
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== MSG_SOURCE_CONTENT) return;

    const { type, payload, requestId } = msg;
    if (type === 'GET_PLAYER_INFO') {
      postToContent('PLAYER_INFO_RESULT', getPlayerInfo(), requestId);
    } else if (type === 'FETCH_TRACK_URL') {
      const result = await fetchTrackDirect(payload && payload.baseUrl);
      postToContent('FETCH_TRACK_RESULT', result, requestId);
    } else if (type === 'TRIGGER_PLAYER_TRACK') {
      const triggered = triggerPlayerTrack(payload && payload.track);
      postToContent('TRIGGER_PLAYER_TRACK_RESULT', { triggered }, requestId);
    }
  });

  // Notify on YouTube SPA navigation
  window.addEventListener('yt-navigate-finish', () => {
    postToContent('YT_NAVIGATE', {
      videoId: getCurrentVideoId(),
      href: location.href
    });
  });

  window.addEventListener('yt-page-data-updated', () => {
    postToContent('YT_PAGE_DATA_UPDATED', {
      videoId: getCurrentVideoId()
    });
  });
})();
