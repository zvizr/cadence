/**
 * Cadence content script — minimal. Listens for "type this" messages from
 * the background worker, runs the typing engine into the next-focused
 * editable element.
 *
 * Matches: <all_urls>. The engine works in any text input on any site.
 *
 * Stealth:
 *   - No injected DOM. We have nothing to render here — UI lives in the
 *     popup. Zero detectable surface on the host page.
 *   - No console output with project identifiers.
 *   - No global variables exposed to page scripts (content scripts run
 *     in an isolated world by default).
 */

(async () => {
  // Dynamic import lets us share the typing engine with the popup
  // without bundling everything into one file.
  const { humanType, waitForEditable } = await import(
    chrome.runtime.getURL('typing-engine.js')
  );

  let activeAbort = null;

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'arm') {
      // Wait for next focus on an editable, then start typing
      if (activeAbort) activeAbort.abort();
      activeAbort = new AbortController();
      const sig = activeAbort.signal;
      const text = msg.text || '';
      const speedMultiplier = msg.speedMultiplier ?? 1;
      const typoRate = msg.typoRate ?? 0.006;
      const profile = msg.profile ?? null;

      (async () => {
        let target;
        try { target = await waitForEditable(sig); } catch (_) { return; }
        if (!target) return;
        try {
          chrome.runtime.sendMessage({ t: 'typing_started', total: text.length }).catch(() => {});
          await humanType(target, text, {
            signal: sig,
            speedMultiplier,
            typoRate,
            profile,
            onProgress: ({ index, total }) => {
              chrome.runtime.sendMessage({ t: 'typing_progress', index, total }).catch(() => {});
            },
          });
          chrome.runtime.sendMessage({ t: 'typing_done' }).catch(() => {});
        } catch (e) {
          chrome.runtime.sendMessage({ t: 'typing_aborted' }).catch(() => {});
        } finally {
          if (activeAbort && activeAbort.signal === sig) activeAbort = null;
        }
      })();
    } else if (msg.t === 'abort') {
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
    }
  });

  // Esc cancels in-flight typing globally on the page
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeAbort) {
      activeAbort.abort();
      activeAbort = null;
      chrome.runtime.sendMessage({ t: 'typing_aborted' }).catch(() => {});
    }
  }, true);
})();
