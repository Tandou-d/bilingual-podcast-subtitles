import '../shared/defaults.js';
import { translateBatch, listGeminiModels } from './translators.js';

const { STORAGE_KEY, mergeSettings } = globalThis.YTBS_CONFIG;

let standalonePip = {
  windowId: null,
  tabId: null,
  autoOpened: false
};

chrome.windows.onRemoved.addListener((winId) => {
  if (standalonePip.windowId === winId) {
    standalonePip = { windowId: null, tabId: null, autoOpened: false };
  }
});

async function getSettings() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return mergeSettings(stored[STORAGE_KEY]);
}

async function saveSettings(partial) {
  const current = await getSettings();
  const next = mergeSettings({
    ...current,
    ...partial,
    openai: {
      ...current.openai,
      ...(partial.openai || {})
    },
    gemini: {
      ...current.gemini,
      ...(partial.gemini || {})
    }
  });
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  if (!stored[STORAGE_KEY]) {
    await chrome.storage.local.set({ [STORAGE_KEY]: mergeSettings({}) });
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  (async () => {
    try {
      if (message.type === 'GET_SETTINGS') {
        const settings = await getSettings();
        sendResponse({ ok: true, settings });
        return;
      }

      if (message.type === 'UPDATE_SETTINGS') {
        const settings = await saveSettings(message.payload || {});
        sendResponse({ ok: true, settings });
        return;
      }

      if (message.type === 'TRANSLATE_BATCH') {
        const settings = message.settings ? mergeSettings(message.settings) : await getSettings();
        const texts = Array.isArray(message.texts) ? message.texts : [];
        if (texts.length === 0) {
          sendResponse({ ok: true, translations: [], engineUsed: settings.engine });
          return;
        }
        const result = await translateBatch({
          texts,
          settings,
          context: message.context || {}
        });
        sendResponse(result);
        return;
      }

      if (message.type === 'TEST_TRANSLATION') {
        const testSettings = mergeSettings(message.settings || (await getSettings()));
        // Never silently fallback during explicit connection test so user sees real errors
        testSettings.fallbackToFree = false;
        const result = await translateBatch({
          texts: [
            'Hello everyone, welcome back to the channel.',
            'Today we are going to build something genuinely useful.'
          ],
          settings: testSettings,
          context: { videoTitle: 'Connection Test Video' }
        });
        sendResponse(result);
        return;
      }

      if (message.type === 'LIST_GEMINI_MODELS') {
        const models = await listGeminiModels(message.apiKey || '');
        sendResponse({ ok: true, models });
        return;
      }

      if (message.type === 'OPEN_STANDALONE_PIP') {
        const sourceTabId =
          message.tabId || (_sender && _sender.tab && _sender.tab.id) || null;
        const autoOpened = Boolean(message.autoOpened);
        if (!sourceTabId) {
          sendResponse({ ok: false, error: 'Missing source tabId' });
          return;
        }

        // Reuse existing standalone window if open
        if (standalonePip.windowId !== null) {
          try {
            await chrome.windows.get(standalonePip.windowId);
            standalonePip.tabId = sourceTabId;
            if (!autoOpened) standalonePip.autoOpened = false;
            await chrome.windows.update(standalonePip.windowId, { focused: !autoOpened });
            sendResponse({ ok: true, windowId: standalonePip.windowId });
            return;
          } catch (_) {
            standalonePip = { windowId: null, tabId: null, autoOpened: false };
          }
        }

        const settings = await getSettings();
        const height = settings.pipMode === 'single' ? 165 : 290;
        const url = chrome.runtime.getURL(`src/pip/standalone.html?tabId=${sourceTabId}`);
        const win = await chrome.windows.create({
          url,
          type: 'popup',
          width: 600,
          height,
          focused: true
        });
        standalonePip = {
          windowId: win && win.id ? win.id : null,
          tabId: sourceTabId,
          autoOpened
        };
        sendResponse({ ok: true, windowId: standalonePip.windowId });
        return;
      }

      if (message.type === 'CLOSE_STANDALONE_PIP') {
        const onlyIfAuto = Boolean(message.onlyIfAuto);
        if (standalonePip.windowId !== null && (!onlyIfAuto || standalonePip.autoOpened)) {
          const idToClose = standalonePip.windowId;
          standalonePip = { windowId: null, tabId: null, autoOpened: false };
          await chrome.windows.remove(idToClose).catch(() => {});
        }
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'PIP_STATE_UPDATE') {
        if (standalonePip.windowId !== null) {
          const tabId = _sender && _sender.tab && _sender.tab.id;
          chrome.runtime
            .sendMessage({
              type: 'PIP_STATE_PUSH',
              tabId,
              state: message.state
            })
            .catch(() => {});
        }
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'OPEN_OPTIONS') {
        await chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown message type' });
    } catch (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  })();

  return true;
});
