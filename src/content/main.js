(function () {
  'use strict';

  if (window.__YTBS_CONTENT_LOADED__) return;
  window.__YTBS_CONTENT_LOADED__ = true;

  const { STORAGE_KEY, mergeSettings, ENGINE_OPTIONS } = globalThis.YTBS_CONFIG;
  const { parseTimedText } = globalThis.YTBS_PARSER;
  const { segmentCues, findActiveCueIndex, exportBilingualSrt } = globalThis.YTBS_SEGMENTER;
  const cache = globalThis.YTBS_CACHE;
  const site = globalThis.YTBS_SITE;
  const { OverlayManager } = globalThis.YTBS_OVERLAY;
  const { DocumentPipController } = globalThis.YTBS_PIP;

  const MSG_SOURCE_PAGE = 'YTBS_PAGE_BRIDGE';
  const MSG_SOURCE_CONTENT = 'YTBS_CONTENT_SCRIPT';

  function isExtAlive() {
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  async function safeSendMessage(msg) {
    if (!isExtAlive()) return { ok: false, error: 'Extension context invalidated' };
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  async function safeStorageGet(key) {
    if (!isExtAlive() || !chrome.storage || !chrome.storage.local) return {};
    try {
      return await chrome.storage.local.get(key);
    } catch (_) {
      return {};
    }
  }

  async function safeStorageSet(obj) {
    if (!isExtAlive() || !chrome.storage || !chrome.storage.local) return;
    try {
      await chrome.storage.local.set(obj);
    } catch (_) {
      // ignore
    }
  }

  let reqSeq = 0;
  const pendingBridgeRequests = new Map();

  function sendBridgeRequest(type, payload = {}, timeoutMs = 4000) {
    return new Promise((resolve) => {
      const requestId = `ytbs_${++reqSeq}_${Date.now()}`;
      const timer = setTimeout(() => {
        pendingBridgeRequests.delete(requestId);
        resolve(null);
      }, timeoutMs);

      pendingBridgeRequests.set(requestId, (data) => {
        clearTimeout(timer);
        resolve(data);
      });

      window.postMessage(
        {
          source: MSG_SOURCE_CONTENT,
          type,
          payload,
          requestId
        },
        '*'
      );
    });
  }

  function makeTrackKey(t) {
    return `${t.languageCode || ''}|${t.kind || ''}|${t.vssId || t.name || ''}`;
  }

  function isTargetLanguageTrack(langCode, targetLang) {
    const l = (langCode || '').toLowerCase();
    const tgt = (targetLang || 'zh-CN').toLowerCase();
    if (tgt.startsWith('zh')) {
      return l === 'zh' || l.startsWith('zh-');
    }
    return l === tgt || l.startsWith(`${tgt.split('-')[0]}-`);
  }

  function pickBestTrack(tracks, targetLang) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;

    const scored = tracks.map((t) => {
      let score = 0;
      const isTarget = isTargetLanguageTrack(t.languageCode, targetLang);
      const isAsr = t.kind === 'asr';
      const isEn = (t.languageCode || '').toLowerCase().startsWith('en');

      if (!isTarget) score += 100;
      if (!isAsr) score += 30;
      if (isEn) score += 10;
      if (t.baseUrl) score += 5;
      return { t, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored[0].t;
  }

  function getEngineLabel(engineId) {
    const found = ENGINE_OPTIONS.find((e) => e.id === engineId);
    return found ? found.name : engineId;
  }

  class BilingualSubtitleApp {
    constructor() {
      this.settings = mergeSettings({});
      this.isYT = site.isYouTube();
      this.videoId = '';
      this.videoTitle = '';
      this.tracks = [];
      this.selectedTrack = null;
      this.rawCues = [];
      this.cues = [];
      this.cacheKey = '';
      this.cacheMap = {};
      this.cacheSaveTimer = null;

      this.sessionToken = 0;
      this.schedulerRunning = false;
      this.schedulerWake = false;
      this.expressRunning = false;
      this.errorCooldownUntil = 0;
      this.inFlightCueIds = new Set();
      this.shownFallbackNotice = false;
      this.lastError = '';
      this.statusText = '待机中';

      this.videoEl = null;
      this.syncTimer = null;
      this.domObserver = null;
      this.domDebounceTimer = null;
      this.domLastText = '';
      this.domActiveCue = null;
      this.domHistory = [];
      this.domCueCache = new Map();
      this.domModeActive = false;
      this.lastPipPushAt = 0;

      this.overlay = new OverlayManager({
        onToggleEnabled: () => this.toggleEnabled(),
        onTogglePip: () => this.togglePip(),
        onPositionChange: (pct) => this.updateSettings({ bottomOffsetPercent: pct }),
        onSeekTo: (sec) => this.seekVideo(sec),
        onSelectTrack: (trackKey) => this.switchTrackByKey(trackKey),
        onExportSrt: () => this.downloadSrt(),
        onOpenSettings: () => {
          safeSendMessage({ type: 'OPEN_OPTIONS' });
        }
      });

      this.pip = new DocumentPipController({
        onTick: () => this.syncCurrentCue(true),
        onClose: () => {
          this.overlay.setPipActive(false);
        },
        onTogglePlay: () => this.togglePlayPause(),
        onSeekDelta: (delta) => this.seekDelta(delta),
        onSeekTo: (sec) => this.seekVideo(sec),
        onModeChange: (pipMode) => this.updateSettings({ pipMode }),
        onThemeChange: (pipTheme) => this.updateSettings({ pipTheme })
      });
    }

    async init() {
      await this.loadSettings();
      if (!this.isYT && !this.settings.enableAllSites) {
        return;
      }

      this.bindGlobalListeners();
      this.startSyncLoop();

      if (this.isYT) {
        const vid = site.getPageMediaId();
        if (vid) {
          this.handleYouTubeVideoChange(vid);
        }
      } else {
        this.scanUniversalSite(false);
      }
    }

    async loadSettings() {
      const stored = await safeStorageGet(STORAGE_KEY);
      this.settings = mergeSettings(stored[STORAGE_KEY]);
      this.overlay.applySettings(this.settings);
    }

    async updateSettings(partial) {
      const stored = await safeStorageGet(STORAGE_KEY);
      const current = mergeSettings(stored[STORAGE_KEY] || this.settings);
      this.settings = mergeSettings({
        ...current,
        ...partial,
        openai: { ...current.openai, ...(partial.openai || {}) },
        gemini: { ...current.gemini, ...(partial.gemini || {}) }
      });
      this.overlay.applySettings(this.settings);
      await safeStorageSet({ [STORAGE_KEY]: this.settings });
    }

    bindGlobalListeners() {
      // Messages from MAIN-world page-bridge.js
      window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        const msg = event.data;
        if (!msg || msg.source !== MSG_SOURCE_PAGE) return;

        if (msg.requestId && pendingBridgeRequests.has(msg.requestId)) {
          const resolve = pendingBridgeRequests.get(msg.requestId);
          pendingBridgeRequests.delete(msg.requestId);
          resolve(msg.payload);
          return;
        }

        if (this.isYT && (msg.type === 'YT_NAVIGATE' || msg.type === 'YT_PAGE_DATA_UPDATED')) {
          const nextVid = (msg.payload && msg.payload.videoId) || site.getPageMediaId();
          if (nextVid && nextVid !== this.videoId) {
            this.handleYouTubeVideoChange(nextVid);
          } else if (!nextVid && this.videoId) {
            this.resetSession();
          }
        } else if (msg.type === 'TIMEDTEXT_CAPTURED') {
          this.handleCapturedTimedText(msg.payload);
        }
      });

      // Fullscreen re-mount for universal video players (Coursera / Bilibili / Vimeo / etc.)
      document.addEventListener('fullscreenchange', () => {
        if (this.videoEl && (this.cues.length > 0 || this.domModeActive || this.isYT)) {
          this.overlay.ensureMounted(this.videoEl);
        }
      });

      // Auto-popout standalone podcast window on minimize / tab switch (optional setting)
      document.addEventListener('visibilitychange', () => {
        this.handleVisibilityChange();
      });

      // Periodic SPA / universal video monitor
      setInterval(() => {
        if (this.isYT) {
          const currentVid = site.getPageMediaId();
          if (currentVid && currentVid !== this.videoId) {
            this.handleYouTubeVideoChange(currentVid);
          } else if (!currentVid && this.videoId) {
            this.resetSession();
          } else if (currentVid) {
            this.overlay.ensureMounted(this.videoEl);
            this.attachVideoElement();
          }
        } else if (this.settings.enableAllSites) {
          this.scanUniversalSite(false);
        }
      }, 1500);

      // Keyboard shortcuts: Alt+B (toggle subtitles), Alt+P (toggle floating podcast PiP)
      window.addEventListener('keydown', (e) => {
        if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) {
          return;
        }
        if (e.code === 'KeyB' && (this.videoId || this.videoEl)) {
          e.preventDefault();
          this.toggleEnabled();
        } else if (e.code === 'KeyP' && (this.videoId || this.videoEl)) {
          e.preventDefault();
          this.togglePip();
        }
      });

      // Live settings updates from Popup / Options
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
        const prev = this.settings;
        const next = mergeSettings(changes[STORAGE_KEY].newValue);
        this.settings = next;
        this.overlay.applySettings(next);
        this.overlay.setNativeCaptionsHidden(this.cues.length > 0 && !this.domModeActive);

        const engineChanged =
          prev.engine !== next.engine ||
          prev.targetLang !== next.targetLang ||
          prev.openai.apiKey !== next.openai.apiKey ||
          prev.openai.model !== next.openai.model ||
          prev.openai.baseUrl !== next.openai.baseUrl ||
          prev.openai.customPrompt !== next.openai.customPrompt ||
          prev.gemini.apiKey !== next.gemini.apiKey ||
          prev.gemini.model !== next.gemini.model ||
          prev.gemini.customPrompt !== next.gemini.customPrompt;

        const mergeChanged = prev.smartMerge !== next.smartMerge;

        if (this.videoId && this.rawCues.length > 0 && (engineChanged || mergeChanged)) {
          this.rebuildCuesAndTranslate();
        } else if (this.videoId && next.enabled && (engineChanged || !prev.enabled)) {
          if (this.cues.length === 0) {
            this.reloadCurrentMedia();
          } else {
            this.wakeScheduler();
          }
        }
        this.syncCurrentCue(true);
      });

      // Messages from Popup / Options / Standalone Podcast Window
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg || !msg.type) return false;

        if (msg.type === 'GET_TAB_STATUS') {
          const translatedCount = this.cues.filter((c) => Boolean(c.translation)).length;
          const hasVideo = Boolean(this.videoEl || site.findPrimaryVideo());
          sendResponse({
            ok: true,
            isYouTube: this.isYT,
            hasVideo,
            videoId: this.videoId,
            videoTitle: this.videoTitle,
            enabled: this.settings.enabled,
            pipOpen: this.pip.isOpen(),
            statusText: this.statusText,
            lastError: this.lastError,
            totalCues: this.cues.length,
            translatedCount,
            domMode: this.domModeActive,
            tracks: this.tracks.map((t) => ({
              trackKey: t.trackKey,
              name: t.name,
              languageCode: t.languageCode,
              kind: t.kind
            })),
            selectedTrackKey: this.selectedTrack ? this.selectedTrack.trackKey : ''
          });
          return false;
        }

        if (msg.type === 'GET_PIP_STATE') {
          sendResponse({ ok: true, state: this.buildPipState() });
          return false;
        }

        if (msg.type === 'PIP_CONTROL') {
          if (msg.action === 'TOGGLE_PLAY') this.togglePlayPause();
          else if (msg.action === 'SEEK_DELTA') this.seekDelta(Number(msg.value) || 0);
          else if (msg.action === 'SEEK_TO') this.seekVideo(Number(msg.value) || 0);
          sendResponse({ ok: true, state: this.buildPipState() });
          return false;
        }

        if (msg.type === 'TOGGLE_PIP') {
          this.togglePip().then((res) => sendResponse(res));
          return true;
        }

        if (msg.type === 'TOGGLE_DRAWER') {
          this.overlay.ensureMounted(this.videoEl);
          this.overlay.setDrawerOpen(!this.overlay.drawerOpen);
          sendResponse({ ok: true, open: this.overlay.drawerOpen });
          return false;
        }

        if (msg.type === 'SELECT_TRACK') {
          this.switchTrackByKey(msg.trackKey);
          sendResponse({ ok: true });
          return false;
        }

        if (msg.type === 'EXPORT_SRT') {
          const exported = this.downloadSrt();
          sendResponse({ ok: exported });
          return false;
        }

        if (msg.type === 'CLEAR_LOCAL_CACHE') {
          cache.clearAll().then(() => {
            this.cacheMap = {};
            if (this.rawCues.length > 0) {
              this.rebuildCuesAndTranslate();
            }
            sendResponse({ ok: true });
          });
          return true;
        }

        if (msg.type === 'RELOAD_SUBTITLES') {
          this.reloadCurrentMedia();
          sendResponse({ ok: true });
          return false;
        }

        return false;
      });
    }

    handleVisibilityChange() {
      if (!this.settings.autoPopoutOnMinimize || !this.settings.enabled) return;
      if (!this.videoEl) this.attachVideoElement();
      if (!this.videoEl) return;

      if (document.hidden) {
        const isPlaying = !this.videoEl.paused && !this.videoEl.ended;
        const hasCaptions = this.cues.length > 0 || this.domModeActive;
        if (isPlaying && hasCaptions && !this.pip.isOpen()) {
          safeSendMessage({
            type: 'OPEN_STANDALONE_PIP',
            autoOpened: true
          });
        }
      } else {
        safeSendMessage({
          type: 'CLOSE_STANDALONE_PIP',
          onlyIfAuto: true
        });
      }
    }

    async togglePip() {
      if (this.pip.isOpen()) {
        this.pip.close();
        this.overlay.setPipActive(false);
        return { ok: true, open: false };
      }

      if (!this.videoEl) this.attachVideoElement();
      const state = this.buildPipState();
      const res = await this.pip.open({
        ...state,
        pipMode: this.settings.pipMode || 'podcast'
      });

      if (res && res.ok) {
        this.overlay.setPipActive(true);
        this.overlay.showToast('已打开始终置顶播客字幕窗', 'ok', 2000);
        return { ok: true, open: true, mode: 'document-pip' };
      }

      // Fallback to standalone extension popup window (works even without page gesture)
      const fallback = await safeSendMessage({
        type: 'OPEN_STANDALONE_PIP',
        autoOpened: false
      });
      if (fallback && fallback.ok) {
        return { ok: true, open: true, mode: 'standalone' };
      }
      return { ok: false, error: (res && res.reason) || '无法打开独立字幕窗' };
    }

    buildPipState() {
      const video = this.videoEl || site.findPrimaryVideo();
      const currentTime = video ? Number(video.currentTime) || 0 : 0;
      const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
      const paused = video ? Boolean(video.paused) : true;

      let activeCue = null;
      let recentCues = [];

      if (this.domModeActive) {
        activeCue = this.domActiveCue;
        recentCues = this.domHistory.slice(-5).map((item, idx, arr) => ({
          ...item,
          isCurrent: idx === arr.length - 1
        }));
      } else if (this.cues.length > 0) {
        let idx = findActiveCueIndex(this.cues, currentTime);
        let isExact = idx >= 0;
        if (idx < 0) {
          // Keep the most recent passed cue visible in podcast stream during brief pauses
          for (let i = this.cues.length - 1; i >= 0; i--) {
            if (this.cues[i].start <= currentTime) {
              idx = i;
              break;
            }
          }
        }
        if (idx >= 0) {
          activeCue = isExact ? this.cues[idx] : this.cues[idx];
          const from = Math.max(0, idx - 3);
          const to = Math.min(this.cues.length - 1, idx + 1);
          for (let i = from; i <= to; i++) {
            recentCues.push({
              ...this.cues[i],
              isCurrent: i === idx
            });
          }
        }
      }

      return {
        videoTitle: this.videoTitle || site.getPageTitle(),
        currentTime,
        duration,
        paused,
        statusText: this.statusText,
        activeCue,
        recentCues,
        settings: this.settings
      };
    }

    reloadCurrentMedia() {
      if (this.isYT) {
        const vid = site.getPageMediaId();
        if (vid) this.handleYouTubeVideoChange(vid, true);
      } else {
        this.scanUniversalSite(true);
      }
    }

    resetSession() {
      this.sessionToken++;
      this.videoId = '';
      this.videoTitle = '';
      this.tracks = [];
      this.selectedTrack = null;
      this.rawCues = [];
      this.cues = [];
      this.inFlightCueIds.clear();
      this.stopDomFallback();
      this.overlay.renderCue(null);
      this.overlay.setNativeCaptionsHidden(false);
      this.overlay.setDrawerCues([]);
      this.overlay.setDrawerTracks([], '');
      this.statusText = '未检测到视频';
    }

    async toggleEnabled() {
      const next = !this.settings.enabled;
      await this.updateSettings({ enabled: next });
      this.overlay.setNativeCaptionsHidden(next && this.cues.length > 0 && !this.domModeActive);
      this.overlay.showToast(next ? '已开启双语字幕' : '已关闭双语字幕', next ? 'ok' : 'info', 1800);
      if (next) {
        if (this.cues.length === 0) {
          this.reloadCurrentMedia();
        } else {
          this.wakeScheduler();
        }
      }
      this.syncCurrentCue(true);
    }

    togglePlayPause() {
      this.attachVideoElement();
      if (!this.videoEl) return;
      if (this.videoEl.paused) {
        this.videoEl.play().catch(() => {});
      } else {
        this.videoEl.pause();
      }
      this.syncCurrentCue(true);
    }

    seekDelta(deltaSec) {
      this.attachVideoElement();
      if (!this.videoEl) return;
      this.seekVideo((Number(this.videoEl.currentTime) || 0) + deltaSec);
    }

    seekVideo(seconds) {
      this.attachVideoElement();
      if (!this.videoEl) return;
      const maxDur = Number.isFinite(this.videoEl.duration) ? this.videoEl.duration : Infinity;
      this.videoEl.currentTime = Math.max(0, Math.min(maxDur, Number(seconds) || 0));
      this.syncCurrentCue(true);
      this.wakeScheduler();
    }

    attachVideoElement(candidate) {
      const video = candidate || site.findPrimaryVideo();
      if (!video || video === this.videoEl) return video;

      this.videoEl = video;
      video.addEventListener('timeupdate', () => this.syncCurrentCue(false));
      video.addEventListener('seeked', () => {
        this.syncCurrentCue(true);
        this.wakeScheduler(true);
      });
      video.addEventListener('playing', () => {
        this.syncCurrentCue(true);
        this.wakeScheduler(true);
      });
      video.addEventListener('pause', () => this.syncCurrentCue(true));
      return video;
    }

    startSyncLoop() {
      if (this.syncTimer) clearInterval(this.syncTimer);
      this.syncTimer = setInterval(() => {
        if (!this.settings.enabled) return;
        if (this.videoEl && !this.videoEl.paused) {
          this.syncCurrentCue(false);
        }
      }, 120);
    }

    // ==================== Universal Multi-Site Video Flow ====================
    async scanUniversalSite(force = false) {
      if (!this.settings.enableAllSites) return;
      const video = site.findPrimaryVideo();
      if (!video) return;

      const mediaId = site.getPageMediaId();
      const videoChanged = video !== this.videoEl || (mediaId && mediaId !== this.videoId);
      if (!force && !videoChanged && (this.cues.length > 0 || this.domModeActive)) {
        return;
      }

      const token = ++this.sessionToken;
      this.attachVideoElement(video);
      this.videoId = mediaId;
      this.videoTitle = site.getPageTitle();

      const html5Tracks = site.extractHtml5Tracks(video);
      if (html5Tracks.length > 0) {
        this.tracks = html5Tracks;
        const best = pickBestTrack(this.tracks, this.settings.targetLang);
        try {
          this.overlay.ensureMounted(video);
          this.overlay.setDrawerTracks(this.tracks, best ? best.trackKey : '');
        } catch (_) {
          // ignore
        }
        await this.loadUniversalTrack(best, token);
        return;
      }

      // If page has a real video but no exposed <track> yet, quietly watch for DOM captions
      // without cluttering non-captioned pages until captions or intercepted subtitle files appear
      if (!this.domObserver) {
        this.startDomFallback(true);
      }
    }

    async loadUniversalTrack(track, token) {
      if (!track || token !== this.sessionToken) return;
      this.selectedTrack = track;
      this.overlay.setDrawerTracks(this.tracks, track.trackKey);
      this.statusText = `正在加载 ${track.name || track.languageCode} 字幕…`;

      // Try direct <track src="..."> fetch first
      if (track.baseUrl) {
        try {
          const res = await fetch(track.baseUrl, { credentials: 'include' });
          if (token !== this.sessionToken) return;
          if (res.ok) {
            const body = await res.text();
            const parsed = parseTimedText(body);
            if (parsed.length > 0) {
              this.stopDomFallback();
              this.rawCues = parsed;
              await this.rebuildCuesAndTranslate();
              return;
            }
          }
        } catch (_) {
          // fall through to browser TextTrack cues
        }
      }

      // Read cues directly from HTML5 video.textTracks
      if (track.textTrack) {
        const cues = await site.readCuesFromTextTrack(track.textTrack, 2500);
        if (token !== this.sessionToken) return;
        if (cues.length > 0) {
          this.stopDomFallback();
          this.rawCues = cues;
          await this.rebuildCuesAndTranslate();
          return;
        }
      }

      this.startDomFallback(true);
    }

    // ==================== YouTube Video Flow ====================
    async handleYouTubeVideoChange(videoId, force = false) {
      if (!videoId) return;
      if (!force && videoId === this.videoId && this.cues.length > 0) return;

      const token = ++this.sessionToken;
      this.videoId = videoId;
      this.tracks = [];
      this.selectedTrack = null;
      this.rawCues = [];
      this.cues = [];
      this.inFlightCueIds.clear();
      this.shownFallbackNotice = false;
      this.lastError = '';
      this.stopDomFallback();

      try {
        this.overlay.ensureMounted();
        this.attachVideoElement();
        this.overlay.renderCue(null);
        this.overlay.setNativeCaptionsHidden(false);
        this.overlay.setDrawerCues([]);
      } catch (err) {
        this.lastError = err && err.message ? err.message : String(err);
        this.statusText = `播放器挂载异常：${this.lastError}`;
        return;
      }

      if (!this.settings.enabled) {
        this.statusText = '已关闭双语字幕';
        return;
      }

      this.statusText = '正在获取视频字幕轨道…';

      let info = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        if (token !== this.sessionToken) return;
        info = await sendBridgeRequest('GET_PLAYER_INFO');
        if (info && info.videoId === videoId && (info.tracks.length > 0 || info.captured.length > 0)) {
          break;
        }
        await new Promise((r) => setTimeout(r, 450));
      }

      if (token !== this.sessionToken) return;

      this.overlay.ensureMounted();
      this.attachVideoElement();

      if (!info) {
        this.statusText = '未能读取播放器信息';
        return;
      }

      this.videoTitle = info.title || '';
      this.tracks = (info.tracks || []).map((t) => ({
        ...t,
        trackKey: makeTrackKey(t)
      }));

      if (this.tracks.length === 0 && Array.isArray(info.captured) && info.captured.length > 0) {
        const bestCap = info.captured.find((c) => !c.tlang) || info.captured[0];
        this.applyTimedTextBody(bestCap.body, {
          languageCode: bestCap.lang || 'auto',
          kind: bestCap.kind || '',
          name: bestCap.name || bestCap.lang || '字幕',
          trackKey: `${bestCap.lang}|${bestCap.kind}|${bestCap.name}`
        });
        return;
      }

      if (this.tracks.length === 0) {
        this.overlay.setDrawerTracks([], '');
        this.statusText = '此视频未提供任何字幕轨道';
        this.startDomFallback(false);
        return;
      }

      const best = pickBestTrack(this.tracks, this.settings.targetLang);
      this.overlay.setDrawerTracks(this.tracks, best ? best.trackKey : '');
      await this.loadYouTubeTrack(best, info.captured || [], token);
    }

    async switchTrackByKey(trackKey) {
      const target = this.tracks.find((t) => t.trackKey === trackKey);
      if (!target) return;
      const token = ++this.sessionToken;
      this.inFlightCueIds.clear();
      this.stopDomFallback();

      if (this.isYT) {
        const info = await sendBridgeRequest('GET_PLAYER_INFO');
        await this.loadYouTubeTrack(target, (info && info.captured) || [], token);
      } else {
        await this.loadUniversalTrack(target, token);
      }
    }

    async loadYouTubeTrack(track, alreadyCaptured, token) {
      if (!track || token !== this.sessionToken) return;
      this.selectedTrack = track;
      this.overlay.setDrawerTracks(this.tracks, track.trackKey);
      this.statusText = `正在加载 ${track.name || track.languageCode} 字幕…`;

      const matchedCap = (alreadyCaptured || []).find(
        (c) =>
          !c.tlang &&
          c.lang === track.languageCode &&
          (!track.kind || c.kind === track.kind || !c.kind)
      );
      if (matchedCap && matchedCap.body) {
        this.applyTimedTextBody(matchedCap.body, track);
        return;
      }

      if (track.baseUrl) {
        const fetched = await sendBridgeRequest('FETCH_TRACK_URL', { baseUrl: track.baseUrl }, 6000);
        if (token !== this.sessionToken) return;
        if (fetched && fetched.ok && fetched.body) {
          this.applyTimedTextBody(fetched.body, track);
          return;
        }
      }

      this.statusText = '正在通过播放器加载字幕轨道…';
      await sendBridgeRequest('TRIGGER_PLAYER_TRACK', { track });

      setTimeout(() => {
        if (token !== this.sessionToken) return;
        if (this.cues.length === 0) {
          this.statusText = '实时字幕同步模式（DOM 回退）';
          this.startDomFallback(false);
        }
      }, 3500);
    }

    handleCapturedTimedText(payload) {
      if (!payload || !payload.body) return;
      if (!this.settings.enabled) return;
      if (!this.isYT && !this.settings.enableAllSites) return;
      if (this.isYT && payload.videoId && this.videoId && payload.videoId !== this.videoId) return;
      if (payload.tlang) return;

      if (!this.isYT) {
        const v = this.attachVideoElement();
        if (!v) return;
        this.videoId = site.getPageMediaId();
        this.videoTitle = site.getPageTitle();
      }

      if (
        this.cues.length > 0 &&
        this.selectedTrack &&
        this.selectedTrack.languageCode === payload.lang &&
        (this.selectedTrack.kind || '') === (payload.kind || '') &&
        this.isYT
      ) {
        return;
      }

      const matchedTrack =
        this.tracks.find(
          (t) =>
            t.languageCode === payload.lang &&
            (!payload.kind || t.kind === payload.kind)
        ) || {
          languageCode: payload.lang || 'auto',
          kind: payload.kind || '',
          name: payload.name || payload.lang || '网络字幕',
          trackKey: `${payload.lang}|${payload.kind}|${payload.name}`
        };

      if (!this.tracks.some((t) => t.trackKey === matchedTrack.trackKey)) {
        this.tracks.push(matchedTrack);
      }

      this.stopDomFallback();
      this.applyTimedTextBody(payload.body, matchedTrack);
    }

    async applyTimedTextBody(body, track) {
      const parsed = parseTimedText(body);
      if (!parsed.length) return;

      this.selectedTrack = track;
      this.rawCues = parsed;
      await this.rebuildCuesAndTranslate();
    }

    async rebuildCuesAndTranslate() {
      const token = ++this.sessionToken;
      this.inFlightCueIds.clear();
      this.shownFallbackNotice = false;
      this.lastError = '';

      this.cues = segmentCues(this.rawCues, {
        smartMerge: this.settings.smartMerge
      });

      const modelName =
        this.settings.engine === 'openai'
          ? this.settings.openai.model
          : this.settings.engine === 'gemini'
            ? this.settings.gemini.model
            : '';

      this.cacheKey = cache.makeCacheKey({
        videoId: this.videoId || site.getPageMediaId(),
        trackKey: this.selectedTrack ? this.selectedTrack.trackKey : 'default',
        targetLang: this.settings.targetLang,
        engine: this.settings.engine,
        model: modelName
      });

      this.cacheMap = await cache.loadTranslations(this.cacheKey);
      if (token !== this.sessionToken) return;

      let cachedHits = 0;
      for (const cue of this.cues) {
        if (this.cacheMap[cue.hash]) {
          cue.translation = this.cacheMap[cue.hash];
          cachedHits++;
        }
      }

      this.overlay.ensureMounted(this.videoEl);
      this.overlay.setDrawerTracks(this.tracks, this.selectedTrack ? this.selectedTrack.trackKey : '');
      this.overlay.setNativeCaptionsHidden(true);
      this.overlay.setDrawerCues(this.cues);
      this.syncCurrentCue(true);

      const trackName = (this.selectedTrack && (this.selectedTrack.name || this.selectedTrack.languageCode)) || '字幕';
      if (cachedHits === this.cues.length && this.cues.length > 0) {
        this.statusText = `已就绪（命中缓存 · ${this.cues.length} 句）`;
        this.overlay.showToast(`双语字幕已就绪 · ${trackName} (缓存)`, 'ok', 2000);
      } else {
        this.statusText = `正在翻译 (${cachedHits}/${this.cues.length}) · ${getEngineLabel(this.settings.engine)}`;
        this.overlay.showToast(
          `双语字幕已加载 · ${getEngineLabel(this.settings.engine)}`,
          'info',
          2200
        );
        this.wakeScheduler();
      }
    }

    syncCurrentCue(forcePipPush = false) {
      if (!this.settings.enabled) {
        this.overlay.renderCue(null);
        return;
      }
      if (!this.videoEl) this.attachVideoElement();

      if (!this.domModeActive) {
        if (!this.videoEl || this.cues.length === 0) {
          this.overlay.renderCue(null);
        } else {
          const idx = findActiveCueIndex(this.cues, this.videoEl.currentTime);
          if (idx >= 0) {
            const cue = this.cues[idx];
            this.overlay.renderCue(cue);
            this.overlay.highlightDrawerCue(cue.id);
            this.ensureLookahead(idx);
          } else {
            this.overlay.renderCue(null);
            // Also keep lookahead warm during pauses between sentences
            const nextIdx = this.cues.findIndex((c) => c.end >= this.videoEl.currentTime);
            if (nextIdx >= 0) this.ensureLookahead(nextIdx);
          }
        }
      }

      const pipState = this.pip.isOpen() || forcePipPush || document.hidden ? this.buildPipState() : null;
      if (this.pip.isOpen() && pipState) {
        this.pip.update(pipState);
      }

      const now = Date.now();
      if (pipState && (forcePipPush || now - this.lastPipPushAt > 250)) {
        this.lastPipPushAt = now;
        safeSendMessage({
          type: 'PIP_STATE_UPDATE',
          state: pipState
        });
      }
    }

    ensureLookahead(anchorIdx) {
      if (Date.now() < this.errorCooldownUntil) return;
      const cue = this.cues[anchorIdx];

      // Express lane: if the active cue itself is untranslated while another batch is in flight,
      // launch a small high-priority batch immediately so seeking never waits behind old prefetch
      if (
        cue &&
        !cue.translation &&
        !this.inFlightCueIds.has(cue.id) &&
        this.schedulerRunning &&
        !this.expressRunning
      ) {
        this.runExpressBatch(anchorIdx, this.sessionToken);
      }

      // Rolling lookahead: ensure the next 28 cues are continuously prefetched during long playback
      if (!this.schedulerRunning) {
        const end = Math.min(this.cues.length - 1, anchorIdx + 28);
        for (let i = anchorIdx; i <= end; i++) {
          const c = this.cues[i];
          if (!c.translation && !this.inFlightCueIds.has(c.id)) {
            this.wakeScheduler();
            break;
          }
        }
      }
    }

    wakeScheduler(resetCooldown = false) {
      if (resetCooldown) this.errorCooldownUntil = 0;
      this.schedulerWake = true;
      if (!this.schedulerRunning) {
        this.runScheduler(this.sessionToken);
      }
    }

    async translateIndices(indices, token) {
      if (!indices.length || token !== this.sessionToken) return { ok: true, skipped: true };

      const batchCues = indices.map((i) => this.cues[i]);
      batchCues.forEach((c) => this.inFlightCueIds.add(c.id));

      const firstIdx = indices[0];
      const prevContext = [];
      for (let p = Math.max(0, firstIdx - 2); p < firstIdx; p++) {
        const pc = this.cues[p];
        prevContext.push(pc.translation ? `${pc.text} => ${pc.translation}` : pc.text);
      }

      const res = await safeSendMessage({
        type: 'TRANSLATE_BATCH',
        texts: batchCues.map((c) => c.text),
        settings: this.settings,
        context: {
          videoTitle: this.videoTitle,
          prevContext
        }
      });

      batchCues.forEach((c) => this.inFlightCueIds.delete(c.id));
      if (token !== this.sessionToken) return { ok: false, aborted: true };

      if (res && res.ok && Array.isArray(res.translations)) {
        this.lastError = '';
        this.errorCooldownUntil = 0;
        if (res.fallbackFrom && !this.shownFallbackNotice) {
          this.shownFallbackNotice = true;
          this.overlay.showToast(
            `${getEngineLabel(res.fallbackFrom)} 不可用，已自动切换为 ${getEngineLabel(res.engineUsed)}`,
            'warn',
            4200
          );
        }

        batchCues.forEach((cue, idx) => {
          const tr = res.translations[idx] || cue.text;
          cue.translation = tr;
          this.cacheMap[cue.hash] = tr;
          this.overlay.updateDrawerCueTranslation(cue.id, tr);
        });

        this.scheduleCacheSave();
        this.syncCurrentCue(true);

        const doneCount = this.cues.filter((c) => Boolean(c.translation)).length;
        this.statusText =
          doneCount >= this.cues.length
            ? `翻译完成（${doneCount} 句 · ${getEngineLabel(res.engineUsed)}）`
            : `翻译中 ${doneCount}/${this.cues.length} · ${getEngineLabel(res.engineUsed)}`;
        return { ok: true };
      }

      const rawErr = (res && res.error) || '翻译请求失败';
      const isInvalidated = /context invalidated/i.test(rawErr) || !isExtAlive();
      this.lastError = isInvalidated
        ? '扩展已更新，请按 ⌘R 刷新当前视频页后生效'
        : rawErr;
      this.statusText = isInvalidated ? this.lastError : `翻译出错：${this.lastError}`;
      this.errorCooldownUntil = isInvalidated ? Date.now() + 60000 : Date.now() + 5000;
      this.overlay.showToast(
        isInvalidated ? this.lastError : `翻译失败：${this.lastError}`,
        'err',
        4500
      );
      return { ok: false };
    }

    async runExpressBatch(anchorIdx, token) {
      if (this.expressRunning) return;
      this.expressRunning = true;
      try {
        const picked = [];
        const maxIdx = Math.min(this.cues.length - 1, anchorIdx + 5);
        for (let i = anchorIdx; i <= maxIdx; i++) {
          const c = this.cues[i];
          if (!c.translation && !this.inFlightCueIds.has(c.id)) {
            picked.push(i);
          }
        }
        if (picked.length > 0) {
          await this.translateIndices(picked, token);
        }
      } finally {
        this.expressRunning = false;
      }
    }

    pickNextBatchIndices() {
      const total = this.cues.length;
      if (total === 0) return [];

      const isLlm = this.settings.engine === 'openai' || this.settings.engine === 'gemini';
      const batchSize = isLlm ? 10 : 16;
      const lookaheadLimit = isLlm ? 50 : 200;

      const currentTime = this.videoEl ? this.videoEl.currentTime : 0;
      let anchor = findActiveCueIndex(this.cues, currentTime);
      if (anchor < 0) {
        anchor = this.cues.findIndex((c) => c.end >= currentTime);
        if (anchor < 0) anchor = 0;
      }

      const maxIdx = Math.min(total - 1, anchor + lookaheadLimit);
      const picked = [];

      for (let i = anchor; i <= maxIdx && picked.length < batchSize; i++) {
        const cue = this.cues[i];
        if (!cue.translation && !this.inFlightCueIds.has(cue.id)) {
          picked.push(i);
        }
      }

      if (picked.length === 0 && !isLlm) {
        for (let i = 0; i < total && picked.length < batchSize; i++) {
          const cue = this.cues[i];
          if (!cue.translation && !this.inFlightCueIds.has(cue.id)) {
            picked.push(i);
          }
        }
      }

      return picked;
    }

    async runScheduler(token) {
      if (this.schedulerRunning) return;
      this.schedulerRunning = true;

      try {
        while (token === this.sessionToken && this.settings.enabled && !this.domModeActive) {
          this.schedulerWake = false;
          const indices = this.pickNextBatchIndices();
          if (indices.length === 0) break;

          const outcome = await this.translateIndices(indices, token);
          if (!outcome.ok) break;

          if (!this.schedulerWake) {
            const isLlm = this.settings.engine === 'openai' || this.settings.engine === 'gemini';
            await new Promise((r) => setTimeout(r, isLlm ? 260 : 160));
          }
        }
      } finally {
        this.schedulerRunning = false;
        if (
          this.schedulerWake &&
          token === this.sessionToken &&
          this.settings.enabled &&
          Date.now() >= this.errorCooldownUntil
        ) {
          this.runScheduler(token);
        }
      }
    }

    scheduleCacheSave() {
      if (this.cacheSaveTimer) clearTimeout(this.cacheSaveTimer);
      const key = this.cacheKey;
      const snapshot = { ...this.cacheMap };
      this.cacheSaveTimer = setTimeout(() => {
        cache.saveTranslations(key, snapshot).catch(() => {});
      }, 800);
    }

    startDomFallback(silentUntilDetected = false) {
      if (this.domObserver) return;
      const container = this.overlay.getPlayerElement(this.videoEl) || document.body;
      if (!container) return;

      this.domModeActive = !silentUntilDetected;
      this.domLastText = '';
      if (!silentUntilDetected) {
        this.overlay.setNativeCaptionsHidden(false);
      }

      const handleDomUpdate = () => {
        if (!this.settings.enabled) return;
        const text = site.readDomCaptionText(container);

        if (!text) {
          if (this.domModeActive) {
            this.domActiveCue = null;
            this.overlay.renderCue(null);
          }
          return;
        }
        if (text === this.domLastText) return;
        this.domLastText = text;

        if (!this.domModeActive) {
          this.domModeActive = true;
          this.statusText = '实时字幕同步中（DOM 模式）';
          this.overlay.ensureMounted(this.videoEl);
        }
        this.overlay.setNativeCaptionsHidden(true);

        const nowSec = this.videoEl ? Number(this.videoEl.currentTime) || 0 : 0;
        const updateDomCue = (tr) => {
          const cueObj = { id: Date.now(), start: nowSec, text, translation: tr };
          this.domActiveCue = cueObj;
          if (tr) {
            const lastH = this.domHistory[this.domHistory.length - 1];
            if (!lastH || lastH.text !== text) {
              this.domHistory.push(cueObj);
              if (this.domHistory.length > 30) this.domHistory.shift();
            } else {
              lastH.translation = tr;
            }
          }
          this.overlay.renderCue(cueObj);
          this.syncCurrentCue(true);
        };

        if (this.domCueCache.has(text)) {
          updateDomCue(this.domCueCache.get(text));
          return;
        }

        updateDomCue('');

        if (this.domDebounceTimer) clearTimeout(this.domDebounceTimer);
        const capturedText = text;
        this.domDebounceTimer = setTimeout(async () => {
          if (capturedText !== this.domLastText || !this.domModeActive) return;
          const res = await safeSendMessage({
            type: 'TRANSLATE_BATCH',
            texts: [capturedText],
            settings: this.settings,
            context: { videoTitle: this.videoTitle }
          });
          if (res && res.ok && res.translations && res.translations[0]) {
            this.domCueCache.set(capturedText, res.translations[0]);
            if (capturedText === this.domLastText && this.domModeActive) {
              updateDomCue(res.translations[0]);
            }
          }
        }, 280);
      };

      this.domObserver = new MutationObserver(handleDomUpdate);
      this.domObserver.observe(container, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }

    stopDomFallback() {
      this.domModeActive = false;
      this.domActiveCue = null;
      this.domHistory = [];
      if (this.domObserver) {
        this.domObserver.disconnect();
        this.domObserver = null;
      }
      if (this.domDebounceTimer) {
        clearTimeout(this.domDebounceTimer);
        this.domDebounceTimer = null;
      }
      this.domLastText = '';
    }

    downloadSrt() {
      if (!this.cues || this.cues.length === 0) {
        this.overlay.showToast('当前没有可导出的字幕', 'warn', 2200);
        return false;
      }
      const srt = exportBilingualSrt(this.cues, this.settings.displayMode);
      const blob = new Blob(['\uFEFF' + srt], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const safeTitle = (this.videoTitle || this.videoId || 'bilingual-subtitles')
        .replace(/[\\/:*?"<>|]+/g, '_')
        .slice(0, 60);

      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeTitle}_${this.settings.targetLang}.srt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.overlay.showToast('已导出双语 SRT 字幕', 'ok', 2000);
      return true;
    }
  }

  const app = new BilingualSubtitleApp();
  app.init();
})();
