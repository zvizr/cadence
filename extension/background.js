/**
 * Cadence background worker — relays messages between popup and content.
 *
 * The popup can't directly message content scripts on the active tab
 * because the popup loses focus when the user clicks into the page.
 * So the flow is:
 *
 *   1. Popup sends 'arm' to background with { text, speedMultiplier, typoRate }
 *   2. Background fetches active tab, forwards 'arm' to content script
 *   3. Content script waits for next editable focus, starts typing
 *   4. Content sends 'typing_started', 'typing_progress', 'typing_done',
 *      'typing_aborted' back to background
 *   5. Background relays to popup (if still open) AND stores state for
 *      later popup re-opens
 */

let lastTypingState = { status: 'idle' };

function safeSendToContent(tabId, msg) {
  try {
    const p = chrome.tabs.sendMessage(tabId, msg);
    if (p?.catch) p.catch(() => {});
  } catch (_) {}
}

function safeBroadcastToPopup(msg) {
  try {
    const p = chrome.runtime.sendMessage(msg);
    if (p?.catch) p.catch(() => {});
  } catch (_) {}
}

async function getActiveTabId() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.id ?? null;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.t !== 'string') return;

  // From popup: arm a typing session on the active tab
  if (msg.t === 'arm_request') {
    getActiveTabId().then((tabId) => {
      if (!tabId) {
        sendResponse({ ok: false, error: 'No active tab' });
        return;
      }
      safeSendToContent(tabId, {
        t: 'arm',
        text: msg.text,
        speedMultiplier: msg.speedMultiplier,
        typoRate: msg.typoRate,
        profile: msg.profile,
      });
      lastTypingState = { status: 'armed' };
      sendResponse({ ok: true });
    }).catch((err) => sendResponse({ ok: false, error: err.message }));
    return true; // async
  }

  // From popup: abort
  if (msg.t === 'abort_request') {
    getActiveTabId().then((tabId) => {
      if (tabId) safeSendToContent(tabId, { t: 'abort' });
      lastTypingState = { status: 'idle' };
      sendResponse({ ok: true });
    });
    return true;
  }

  // From popup: ask for last known state
  if (msg.t === 'get_state') {
    sendResponse(lastTypingState);
    return;
  }

  // From content: status updates
  if (msg.t === 'typing_started') {
    lastTypingState = { status: 'typing', index: 0, total: msg.total };
    safeBroadcastToPopup(msg);
  } else if (msg.t === 'typing_progress') {
    lastTypingState = { status: 'typing', index: msg.index, total: msg.total };
    safeBroadcastToPopup(msg);
  } else if (msg.t === 'typing_done') {
    lastTypingState = { status: 'done' };
    safeBroadcastToPopup(msg);
  } else if (msg.t === 'typing_aborted') {
    lastTypingState = { status: 'aborted' };
    safeBroadcastToPopup(msg);
  }
});
