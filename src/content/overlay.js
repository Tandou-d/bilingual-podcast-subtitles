(function (root) {
  'use strict';

  function formatDisplayTime(sec) {
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  class OverlayManager {
    constructor(callbacks = {}) {
      this.callbacks = callbacks;
      this.playerEl = null;
      this.overlayEl = null;
      this.boxEl = null;
      this.transEl = null;
      this.origEl = null;
      this.toastEl = null;
      this.toastTextEl = null;
      this.toggleBtn = null;
      this.drawerBtn = null;
      this.pipBtn = null;
      this.sitePillEl = null;
      this.siteToggleBtn = null;
      this.sitePipBtn = null;
      this.siteDrawerBtn = null;
      this.drawerEl = null;
      this.drawerListEl = null;
      this.drawerSearchEl = null;
      this.drawerTrackSelectEl = null;

      this.toastTimer = null;
      this.settings = globalThis.YTBS_CONFIG.mergeSettings({});
      this.lastRenderSig = '';
      this.pausedByHover = false;
      this.drawerOpen = false;
      this.pipActive = false;
      this.drawerHovering = false;
      this.drawerCues = [];
      this.drawerItems = new Map();
      this.activeDrawerCueId = -1;
      this.searchQuery = '';
      this.isDragging = false;
    }

    getPlayerElement(video) {
      if (globalThis.YTBS_SITE && typeof globalThis.YTBS_SITE.findPlayerContainer === 'function') {
        const v = video || globalThis.YTBS_SITE.findPrimaryVideo();
        return globalThis.YTBS_SITE.findPlayerContainer(v);
      }
      return (
        document.getElementById('movie_player') ||
        document.querySelector('.html5-video-player')
      );
    }

    ensureMounted(video) {
      const player = this.getPlayerElement(video);
      if (!player) return false;

      if (this.playerEl !== player) {
        this.unmount();
        this.playerEl = player;
      }

      if (!this.overlayEl || !player.contains(this.overlayEl)) {
        this.buildOverlay(player);
      }
      if (!this.toastEl || !player.contains(this.toastEl)) {
        this.buildToast(player);
      }
      if (!this.drawerEl || !player.contains(this.drawerEl)) {
        this.buildDrawer(player);
      }
      this.ensureControlButtons(player);
      this.applySettings(this.settings);
      return true;
    }

    unmount() {
      if (this.playerEl) {
        this.playerEl.classList.remove('ytbs-hide-native-cc');
      }
      if (this.overlayEl && this.overlayEl.parentNode) this.overlayEl.remove();
      if (this.toastEl && this.toastEl.parentNode) this.toastEl.remove();
      if (this.drawerEl && this.drawerEl.parentNode) this.drawerEl.remove();
      if (this.toggleBtn && this.toggleBtn.parentNode) this.toggleBtn.remove();
      if (this.drawerBtn && this.drawerBtn.parentNode) this.drawerBtn.remove();
      if (this.pipBtn && this.pipBtn.parentNode) this.pipBtn.remove();
      if (this.sitePillEl && this.sitePillEl.parentNode) this.sitePillEl.remove();
      this.overlayEl = null;
      this.toastEl = null;
      this.drawerEl = null;
      this.toggleBtn = null;
      this.drawerBtn = null;
      this.pipBtn = null;
      this.sitePillEl = null;
      this.siteToggleBtn = null;
      this.sitePipBtn = null;
      this.siteDrawerBtn = null;
      this.lastRenderSig = '';
    }

    buildOverlay(player) {
      const overlay = document.createElement('div');
      overlay.className = 'ytbs-overlay ytbs-hidden';
      overlay.id = 'ytbs-overlay';

      const box = document.createElement('div');
      box.className = 'ytbs-box';

      const transLine = document.createElement('div');
      transLine.className = 'ytbs-line ytbs-line-trans';

      const origLine = document.createElement('div');
      origLine.className = 'ytbs-line ytbs-line-orig';

      box.appendChild(transLine);
      box.appendChild(origLine);
      overlay.appendChild(box);

      // Prevent YouTube click-to-pause when interacting with subtitles
      box.addEventListener('click', (e) => e.stopPropagation());
      box.addEventListener('dblclick', (e) => e.stopPropagation());

      // Hover-to-pause behavior
      box.addEventListener('mouseenter', () => {
        if (!this.settings.hoverToPause) return;
        const video = player.querySelector('video');
        if (video && !video.paused) {
          this.pausedByHover = true;
          video.pause();
        }
      });

      box.addEventListener('mouseleave', () => {
        if (this.pausedByHover) {
          this.pausedByHover = false;
          const video = player.querySelector('video');
          if (video && video.paused) {
            video.play().catch(() => {});
          }
        }
      });

      // Vertical drag-to-reposition (only engages if vertical move > 6px and no text selected)
      let pointerStartY = 0;
      let startBottomPct = 8;
      let dragMoved = false;

      const onMouseMove = (e) => {
        const dy = pointerStartY - e.clientY;
        if (!dragMoved && Math.abs(dy) < 6) return;
        if (!dragMoved) {
          // If user is selecting text horizontally, abort drag
          const sel = window.getSelection();
          if (sel && sel.toString().length > 0) {
            cleanupDrag();
            return;
          }
          dragMoved = true;
          this.isDragging = true;
          overlay.classList.add('ytbs-dragging');
        }
        const rect = player.getBoundingClientRect();
        if (rect.height <= 0) return;
        const deltaPct = (dy / rect.height) * 100;
        const nextPct = Math.max(2, Math.min(82, Math.round(startBottomPct + deltaPct)));
        overlay.style.setProperty('--ytbs-bottom', `${nextPct}%`);
        this.settings.bottomOffsetPercent = nextPct;
      };

      const cleanupDrag = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        if (dragMoved) {
          this.isDragging = false;
          overlay.classList.remove('ytbs-dragging');
          if (typeof this.callbacks.onPositionChange === 'function') {
            this.callbacks.onPositionChange(this.settings.bottomOffsetPercent);
          }
        }
        dragMoved = false;
      };

      const onMouseUp = () => cleanupDrag();

      box.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        pointerStartY = e.clientY;
        startBottomPct = Number(this.settings.bottomOffsetPercent) || 8;
        dragMoved = false;
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
      });

      player.appendChild(overlay);
      this.overlayEl = overlay;
      this.boxEl = box;
      this.transEl = transLine;
      this.origEl = origLine;
    }

    buildToast(player) {
      const toast = document.createElement('div');
      toast.className = 'ytbs-toast';
      const dot = document.createElement('span');
      dot.className = 'ytbs-toast-dot';
      const text = document.createElement('span');
      toast.appendChild(dot);
      toast.appendChild(text);
      player.appendChild(toast);
      this.toastEl = toast;
      this.toastTextEl = text;
    }

    buildDrawer(player) {
      const drawer = document.createElement('div');
      drawer.className = 'ytbs-drawer';
      drawer.id = 'ytbs-drawer';

      // Stop keyboard/click events inside drawer from triggering YouTube player shortcuts
      ['click', 'dblclick', 'keydown', 'keyup', 'keypress', 'wheel'].forEach((ev) => {
        drawer.addEventListener(ev, (e) => e.stopPropagation());
      });

      drawer.addEventListener('mouseenter', () => {
        this.drawerHovering = true;
      });
      drawer.addEventListener('mouseleave', () => {
        this.drawerHovering = false;
      });

      const header = document.createElement('div');
      header.className = 'ytbs-drawer-header';

      const title = document.createElement('div');
      title.className = 'ytbs-drawer-title';
      title.textContent = '双语字幕列表';

      const actions = document.createElement('div');
      actions.className = 'ytbs-drawer-actions';

      const exportBtn = document.createElement('button');
      exportBtn.className = 'ytbs-icon-btn';
      exportBtn.type = 'button';
      exportBtn.textContent = '导出 SRT';
      exportBtn.title = '导出双语 SRT 字幕文件';
      exportBtn.addEventListener('click', () => {
        if (typeof this.callbacks.onExportSrt === 'function') {
          this.callbacks.onExportSrt();
        }
      });

      const settingsBtn = document.createElement('button');
      settingsBtn.className = 'ytbs-icon-btn';
      settingsBtn.type = 'button';
      settingsBtn.textContent = '设置';
      settingsBtn.title = '打开翻译引擎与外观设置';
      settingsBtn.addEventListener('click', () => {
        if (typeof this.callbacks.onOpenSettings === 'function') {
          this.callbacks.onOpenSettings();
        }
      });

      const closeBtn = document.createElement('button');
      closeBtn.className = 'ytbs-icon-btn';
      closeBtn.type = 'button';
      closeBtn.textContent = '✕';
      closeBtn.title = '关闭面板';
      closeBtn.addEventListener('click', () => this.setDrawerOpen(false));

      actions.appendChild(exportBtn);
      actions.appendChild(settingsBtn);
      actions.appendChild(closeBtn);
      header.appendChild(title);
      header.appendChild(actions);

      const toolbar = document.createElement('div');
      toolbar.className = 'ytbs-drawer-toolbar';

      const searchInput = document.createElement('input');
      searchInput.className = 'ytbs-drawer-search';
      searchInput.type = 'search';
      searchInput.placeholder = '搜索中/英文字幕…';
      searchInput.addEventListener('input', () => {
        this.searchQuery = searchInput.value.trim().toLowerCase();
        this.filterDrawerItems();
      });

      const trackSelect = document.createElement('select');
      trackSelect.className = 'ytbs-drawer-select';
      trackSelect.title = '切换源字幕轨道';
      trackSelect.addEventListener('change', () => {
        if (typeof this.callbacks.onSelectTrack === 'function') {
          this.callbacks.onSelectTrack(trackSelect.value);
        }
      });

      toolbar.appendChild(searchInput);
      toolbar.appendChild(trackSelect);

      const list = document.createElement('div');
      list.className = 'ytbs-drawer-list';

      drawer.appendChild(header);
      drawer.appendChild(toolbar);
      drawer.appendChild(list);

      player.appendChild(drawer);
      this.drawerEl = drawer;
      this.drawerListEl = list;
      this.drawerSearchEl = searchInput;
      this.drawerTrackSelectEl = trackSelect;
    }

    ensureControlButtons(player) {
      try {
        const rightControls = player.querySelector('.ytp-right-controls');
        if (!rightControls) {
          this.ensureSitePill(player);
          return;
        }

        if (!this.toggleBtn || !rightControls.contains(this.toggleBtn)) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ytp-button ytbs-ctrl-btn';
          btn.title = '双语字幕开关 (Alt+B)';
          btn.setAttribute('aria-label', '双语字幕开关');
          const badge = document.createElement('span');
          badge.className = 'ytbs-ctrl-badge';
          badge.textContent = '双';
          btn.appendChild(badge);
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof this.callbacks.onToggleEnabled === 'function') {
              this.callbacks.onToggleEnabled();
            }
          });

          const ccBtn = rightControls.querySelector('.ytp-subtitles-button');
          if (ccBtn && ccBtn.parentNode) {
            ccBtn.parentNode.insertBefore(btn, ccBtn);
          } else {
            rightControls.prepend(btn);
          }
          this.toggleBtn = btn;
        }

        if (!this.pipBtn || !rightControls.contains(this.pipBtn)) {
          const pipBtn = document.createElement('button');
          pipBtn.type = 'button';
          pipBtn.className = 'ytp-button ytbs-ctrl-btn';
          pipBtn.title = '独立置顶播客字幕窗 (Alt+P) — 切后台/最小化持续显示';
          pipBtn.setAttribute('aria-label', '独立置顶播客字幕窗');

          const svgNS = 'http://www.w3.org/2000/svg';
          const svg = document.createElementNS(svgNS, 'svg');
          svg.setAttribute('width', '20');
          svg.setAttribute('height', '20');
          svg.setAttribute('viewBox', '0 0 24 24');
          svg.setAttribute('fill', 'none');
          svg.setAttribute('stroke', 'currentColor');
          svg.setAttribute('stroke-width', '2');
          svg.setAttribute('stroke-linecap', 'round');
          svg.setAttribute('stroke-linejoin', 'round');

          const outerRect = document.createElementNS(svgNS, 'rect');
          outerRect.setAttribute('x', '2');
          outerRect.setAttribute('y', '4');
          outerRect.setAttribute('width', '20');
          outerRect.setAttribute('height', '15');
          outerRect.setAttribute('rx', '2');
          svg.appendChild(outerRect);

          const innerRect = document.createElementNS(svgNS, 'rect');
          innerRect.setAttribute('x', '10');
          innerRect.setAttribute('y', '11');
          innerRect.setAttribute('width', '10');
          innerRect.setAttribute('height', '6');
          innerRect.setAttribute('rx', '1');
          innerRect.setAttribute('fill', 'currentColor');
          svg.appendChild(innerRect);

          pipBtn.appendChild(svg);
          pipBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof this.callbacks.onTogglePip === 'function') {
              this.callbacks.onTogglePip();
            }
          });

          if (this.toggleBtn && this.toggleBtn.parentNode) {
            this.toggleBtn.after(pipBtn);
          } else {
            rightControls.prepend(pipBtn);
          }
          this.pipBtn = pipBtn;
        }

        if (!this.drawerBtn || !rightControls.contains(this.drawerBtn)) {
          const listBtn = document.createElement('button');
          listBtn.type = 'button';
          listBtn.className = 'ytp-button ytbs-ctrl-btn';
          listBtn.title = '双语字幕列表 / 轨道切换 / 导出 SRT';
          listBtn.setAttribute('aria-label', '双语字幕列表');

          const svgNS = 'http://www.w3.org/2000/svg';
          const svg = document.createElementNS(svgNS, 'svg');
          svg.setAttribute('width', '20');
          svg.setAttribute('height', '20');
          svg.setAttribute('viewBox', '0 0 24 24');
          svg.setAttribute('fill', 'none');
          svg.setAttribute('stroke', 'currentColor');
          svg.setAttribute('stroke-width', '2');
          svg.setAttribute('stroke-linecap', 'round');
          svg.setAttribute('stroke-linejoin', 'round');
          [6, 12, 18].forEach((y) => {
            const line = document.createElementNS(svgNS, 'line');
            line.setAttribute('x1', '8');
            line.setAttribute('y1', String(y));
            line.setAttribute('x2', '21');
            line.setAttribute('y2', String(y));
            svg.appendChild(line);

            const dot = document.createElementNS(svgNS, 'circle');
            dot.setAttribute('cx', '4');
            dot.setAttribute('cy', String(y));
            dot.setAttribute('r', '1');
            svg.appendChild(dot);
          });
          listBtn.appendChild(svg);

          listBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setDrawerOpen(!this.drawerOpen);
          });

          if (this.pipBtn && this.pipBtn.parentNode) {
            this.pipBtn.after(listBtn);
          } else if (this.toggleBtn && this.toggleBtn.parentNode) {
            this.toggleBtn.after(listBtn);
          } else {
            rightControls.prepend(listBtn);
          }
          this.drawerBtn = listBtn;
        }

        this.updateToggleButtonState();
      } catch (_) {
        // Never allow control-bar DOM variations to block subtitle rendering
      }
    }

    ensureSitePill(player) {
      if (this.sitePillEl && player.contains(this.sitePillEl)) {
        this.updateToggleButtonState();
        return;
      }
      const pill = document.createElement('div');
      pill.className = 'ytbs-site-pill';
      pill.addEventListener('click', (e) => e.stopPropagation());

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'ytbs-site-pill-btn';
      toggleBtn.textContent = '双语';
      toggleBtn.title = '双语字幕开关 (Alt+B)';
      toggleBtn.addEventListener('click', () => {
        this.callbacks.onToggleEnabled?.();
      });

      const pipBtn = document.createElement('button');
      pipBtn.type = 'button';
      pipBtn.className = 'ytbs-site-pill-btn';
      pipBtn.textContent = '悬浮窗';
      pipBtn.title = '独立置顶播客字幕窗 (Alt+P)';
      pipBtn.addEventListener('click', () => {
        this.callbacks.onTogglePip?.();
      });

      const listBtn = document.createElement('button');
      listBtn.type = 'button';
      listBtn.className = 'ytbs-site-pill-btn';
      listBtn.textContent = '列表';
      listBtn.title = '双语字幕列表 / 导出 SRT';
      listBtn.addEventListener('click', () => {
        this.setDrawerOpen(!this.drawerOpen);
      });

      pill.appendChild(toggleBtn);
      pill.appendChild(pipBtn);
      pill.appendChild(listBtn);
      player.appendChild(pill);

      this.sitePillEl = pill;
      this.siteToggleBtn = toggleBtn;
      this.sitePipBtn = pipBtn;
      this.siteDrawerBtn = listBtn;
      this.updateToggleButtonState();
    }

    setPipActive(active) {
      this.pipActive = Boolean(active);
      this.updateToggleButtonState();
    }

    updateToggleButtonState() {
      if (this.toggleBtn) {
        this.toggleBtn.classList.toggle('ytbs-active', Boolean(this.settings.enabled));
      }
      if (this.pipBtn) {
        this.pipBtn.classList.toggle('ytbs-active', Boolean(this.pipActive));
      }
      if (this.drawerBtn) {
        this.drawerBtn.classList.toggle('ytbs-active', Boolean(this.drawerOpen));
      }
      if (this.siteToggleBtn) {
        this.siteToggleBtn.classList.toggle('ytbs-active', Boolean(this.settings.enabled));
      }
      if (this.sitePipBtn) {
        this.sitePipBtn.classList.toggle('ytbs-active', Boolean(this.pipActive));
      }
      if (this.siteDrawerBtn) {
        this.siteDrawerBtn.classList.toggle('ytbs-active', Boolean(this.drawerOpen));
      }
    }

    applySettings(settings) {
      this.settings = globalThis.YTBS_CONFIG.mergeSettings(settings);
      if (this.overlayEl) {
        this.overlayEl.style.setProperty('--ytbs-bottom', `${this.settings.bottomOffsetPercent}%`);
        this.overlayEl.style.setProperty('--ytbs-max-width', `${this.settings.maxWidthPercent}%`);
        this.overlayEl.style.setProperty('--ytbs-trans-size', `${this.settings.transFontSize}px`);
        this.overlayEl.style.setProperty('--ytbs-orig-size', `${this.settings.origFontSize}px`);
        this.overlayEl.style.setProperty('--ytbs-trans-color', this.settings.transColor);
        this.overlayEl.style.setProperty('--ytbs-orig-color', this.settings.origColor);
        this.overlayEl.style.setProperty('--ytbs-bg-opacity', String(this.settings.bgOpacity));
        this.overlayEl.style.setProperty('--ytbs-font-weight', String(this.settings.fontWeight));
        this.overlayEl.classList.toggle('ytbs-outline', Boolean(this.settings.textOutline));
      }
      if (this.boxEl) {
        this.boxEl.classList.toggle('ytbs-no-bg', Number(this.settings.bgOpacity) <= 0.02);
        // Reorder trans/orig lines according to displayMode
        if (this.settings.displayMode === 'bilingual-orig-top') {
          this.boxEl.appendChild(this.origEl);
          this.boxEl.appendChild(this.transEl);
        } else {
          this.boxEl.appendChild(this.transEl);
          this.boxEl.appendChild(this.origEl);
        }
      }
      this.updateToggleButtonState();
      this.lastRenderSig = '';
    }

    setNativeCaptionsHidden(hidden) {
      if (!this.playerEl) return;
      const shouldHide = Boolean(hidden && this.settings.enabled && this.settings.hideNativeCaptions);
      this.playerEl.classList.toggle('ytbs-hide-native-cc', shouldHide);
    }

    renderCue(cue) {
      if (!this.overlayEl) return;

      if (!this.settings.enabled || !cue || !cue.text) {
        if (this.lastRenderSig !== 'HIDDEN') {
          this.overlayEl.classList.add('ytbs-hidden');
          this.lastRenderSig = 'HIDDEN';
        }
        return;
      }

      const mode = this.settings.displayMode || 'bilingual-trans-top';
      const showTrans = mode !== 'orig-only';
      const showOrig = mode !== 'trans-only';
      const transText = cue.translation || '';
      const origText = cue.text || '';

      const sig = `${mode}|${cue.id}|${transText}|${origText}`;
      if (sig === this.lastRenderSig) return;
      this.lastRenderSig = sig;

      this.overlayEl.classList.remove('ytbs-hidden');

      if (showTrans) {
        this.transEl.style.display = '';
        if (transText) {
          this.transEl.textContent = transText;
          this.transEl.classList.remove('ytbs-line-pending');
        } else {
          this.transEl.textContent = '翻译中…';
          this.transEl.classList.add('ytbs-line-pending');
        }
      } else {
        this.transEl.style.display = 'none';
      }

      if (showOrig) {
        this.origEl.style.display = '';
        this.origEl.textContent = origText;
      } else {
        this.origEl.style.display = 'none';
      }
    }

    showToast(text, kind = 'info', durationMs = 2600) {
      if (!this.toastEl || !this.toastTextEl) return;
      this.toastTextEl.textContent = text;
      this.toastEl.className = `ytbs-toast ytbs-toast-${kind} ytbs-toast-show`;
      if (this.toastTimer) clearTimeout(this.toastTimer);
      if (durationMs > 0) {
        this.toastTimer = setTimeout(() => {
          if (this.toastEl) this.toastEl.classList.remove('ytbs-toast-show');
        }, durationMs);
      }
    }

    setDrawerOpen(open) {
      this.drawerOpen = Boolean(open);
      if (this.drawerEl) {
        this.drawerEl.classList.toggle('ytbs-drawer-open', this.drawerOpen);
      }
      this.updateToggleButtonState();
      if (this.drawerOpen && this.activeDrawerCueId >= 0) {
        this.scrollDrawerToActive(true);
      }
    }

    setDrawerTracks(tracks, selectedKey) {
      if (!this.drawerTrackSelectEl) return;
      this.drawerTrackSelectEl.replaceChildren();
      if (!Array.isArray(tracks) || tracks.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '无可用轨道';
        this.drawerTrackSelectEl.appendChild(opt);
        return;
      }

      tracks.forEach((t) => {
        const opt = document.createElement('option');
        opt.value = t.trackKey;
        const asrTag = t.kind === 'asr' ? ' (自动)' : '';
        opt.textContent = `${t.name || t.languageCode}${asrTag}`;
        if (t.trackKey === selectedKey) opt.selected = true;
        this.drawerTrackSelectEl.appendChild(opt);
      });
    }

    setDrawerCues(cues) {
      this.drawerCues = Array.isArray(cues) ? cues : [];
      this.drawerItems.clear();
      this.activeDrawerCueId = -1;
      if (!this.drawerListEl) return;
      this.drawerListEl.replaceChildren();

      if (this.drawerCues.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'ytbs-drawer-empty';
        empty.textContent = '当前视频暂未加载到字幕轨道';
        this.drawerListEl.appendChild(empty);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const cue of this.drawerCues) {
        const item = document.createElement('div');
        item.className = 'ytbs-drawer-item';
        item.dataset.cueId = String(cue.id);

        const timeEl = document.createElement('div');
        timeEl.className = 'ytbs-item-time';
        timeEl.textContent = formatDisplayTime(cue.start);

        const bodyEl = document.createElement('div');
        bodyEl.className = 'ytbs-item-body';

        const transEl = document.createElement('div');
        transEl.className = 'ytbs-item-trans';
        transEl.textContent = cue.translation || '…';

        const origEl = document.createElement('div');
        origEl.className = 'ytbs-item-orig';
        origEl.textContent = cue.text;

        bodyEl.appendChild(transEl);
        bodyEl.appendChild(origEl);
        item.appendChild(timeEl);
        item.appendChild(bodyEl);

        item.addEventListener('click', () => {
          if (typeof this.callbacks.onSeekTo === 'function') {
            this.callbacks.onSeekTo(cue.start);
          }
        });

        this.drawerItems.set(cue.id, { item, transEl, origEl, cue });
        frag.appendChild(item);
      }

      this.drawerListEl.appendChild(frag);
      this.filterDrawerItems();
    }

    updateDrawerCueTranslation(cueId, translation) {
      const entry = this.drawerItems.get(cueId);
      if (!entry) return;
      entry.transEl.textContent = translation || '…';
      if (this.searchQuery) {
        const match =
          entry.cue.text.toLowerCase().includes(this.searchQuery) ||
          (translation || '').toLowerCase().includes(this.searchQuery);
        entry.item.style.display = match ? '' : 'none';
      }
    }

    filterDrawerItems() {
      const q = this.searchQuery;
      for (const entry of this.drawerItems.values()) {
        if (!q) {
          entry.item.style.display = '';
        } else {
          const match =
            entry.cue.text.toLowerCase().includes(q) ||
            (entry.cue.translation || '').toLowerCase().includes(q);
          entry.item.style.display = match ? '' : 'none';
        }
      }
    }

    highlightDrawerCue(cueId) {
      if (this.activeDrawerCueId === cueId) return;
      if (this.activeDrawerCueId >= 0) {
        const prev = this.drawerItems.get(this.activeDrawerCueId);
        if (prev) prev.item.classList.remove('ytbs-item-active');
      }
      this.activeDrawerCueId = cueId;
      if (cueId >= 0) {
        const cur = this.drawerItems.get(cueId);
        if (cur) {
          cur.item.classList.add('ytbs-item-active');
          if (this.drawerOpen && !this.drawerHovering && !this.searchQuery) {
            this.scrollDrawerToActive(false);
          }
        }
      }
    }

    scrollDrawerToActive(instant) {
      const entry = this.drawerItems.get(this.activeDrawerCueId);
      if (!entry || !this.drawerListEl) return;
      entry.item.scrollIntoView({
        block: 'center',
        behavior: instant ? 'auto' : 'smooth'
      });
    }
  }

  root.YTBS_OVERLAY = {
    OverlayManager,
    formatDisplayTime
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
