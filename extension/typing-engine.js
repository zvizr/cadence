/**
 * Human typing engine — log-normal cadence + bigram speedups + typos.
 *
 * Forked from Relink (PrivateByte's private LinkedIn tool). Same engine,
 * stripped of LinkedIn-specific code paths.
 *
 * Public API:
 *   humanType(target, text, options) → Promise
 *
 * Options:
 *   - profile?: profile JSON (Sprint 2 will populate from calibration data)
 *   - signal?: AbortSignal for mid-typing cancellation
 *   - onProgress?: ({ index, total }) => void
 *   - speedMultiplier?: 0.5 (faster) — 1 (normal) — 2 (slower)
 *   - typoRate?: 0-1 (probability per printable char; default 0.006)
 *   - maxLen?: hard cap on chars (default 5000, can't exceed)
 *
 * The engine fires keyboard events (keydown / keyup) and inserts via
 * document.execCommand('insertText') which produces beforeinput + input
 * events with the correct InputType. Works on contenteditable elements,
 * native <input>, native <textarea>, Quill, ProseMirror, TipTap, etc.
 *
 * isTrusted note: synthetic KeyboardEvents have isTrusted=false. Most
 * sites don't check this property because it would break password
 * managers, autofill, accessibility tools, and Grammarly. If you need
 * true forensic equivalence, that requires native messaging to an OS-
 * level helper — out of scope for a Chrome extension.
 */

const COMMON_BIGRAMS = new Set([
  'th','he','in','er','an','re','on','at','en','nd','ti','es','or','te',
  'of','ed','is','it','al','ar','st','to','nt','ng','se','ha','as','ou',
  'io','le','ve','co','me','de','hi','ri','ro','ic','ne','ea','ra','ce',
]);

const QWERTY_NEIGHBORS = {
  a:'sqwz', b:'vghn', c:'xdfv', d:'serfcx', e:'wsdr', f:'drtgvc',
  g:'ftyhbv', h:'gyujnb', i:'uojk', j:'huiknm', k:'jilom', l:'kop',
  m:'njk', n:'bhjm', o:'iplk', p:'olm', q:'wa', r:'edft',
  s:'awdxz', t:'rfgy', u:'yhji', v:'cfgb', w:'qase', x:'zsdc',
  y:'tghu', z:'asx',
};

function lognormalDelay(meanMs, sigma = 0.5) {
  const mu = Math.log(meanMs);
  const u1 = Math.max(Math.random(), 1e-9);
  const u2 = Math.random();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.max(8, Math.exp(mu + sigma * z));
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new Error('aborted')); };
    if (signal) {
      if (signal.aborted) { clearTimeout(t); reject(new Error('aborted')); return; }
      signal.addEventListener('abort', onAbort);
    }
  });
}

function maybeTypoFor(ch) {
  const lower = ch.toLowerCase();
  const neighbors = QWERTY_NEIGHBORS[lower];
  if (!neighbors?.length) return null;
  const wrong = neighbors[Math.floor(Math.random() * neighbors.length)];
  return ch === lower ? wrong : wrong.toUpperCase();
}

/**
 * Compute the delay before typing `char` given the previous char and
 * position in the text. Uses log-normal distribution + bigram + punctuation
 * + warm-up effects.
 *
 * If a profile is provided (Sprint 2), it overrides the defaults with
 * fitted values from calibration data.
 */
function delayFor(char, prev, index, profile, speedMultiplier = 1) {
  let mean = profile?.overall?.meanMs ?? 95;
  if (index < 3) mean *= 1.3; // warm-up

  const bg = (prev || '').toLowerCase() + char.toLowerCase();
  const bgFactor = profile?.bigrams?.[bg] ?? (COMMON_BIGRAMS.has(bg) ? 0.7 : 1);
  mean *= bgFactor;

  if (prev === ' ') mean += profile?.afterSpace ?? 60;
  if (prev === ',') mean += profile?.afterComma ?? 120;
  if (prev === '.' || prev === '!' || prev === '?') mean += profile?.afterSentence ?? 350;
  if (prev === '\n') mean += profile?.afterNewline ?? 700;

  const sigma = profile?.overall?.sigma ?? 0.45;
  let d = lognormalDelay(mean, sigma);
  if (Math.random() < (profile?.thinkPauseProbability ?? 0.04) && index > 5) {
    d += 600 + Math.random() * 1200;
  }
  return d * speedMultiplier;
}

function fireKey(target, char, type) {
  const ev = new KeyboardEvent(type, {
    key: char,
    code: /^[a-z]$/i.test(char) ? 'Key' + char.toUpperCase() : '',
    bubbles: true, cancelable: true, composed: true,
  });
  target.dispatchEvent(ev);
}

function insertChar(target, char) {
  if (document.activeElement !== target) { try { target.focus(); } catch (_) {} }
  if (char === '\n') document.execCommand('insertLineBreak', false);
  else document.execCommand('insertText', false, char);
}

function deleteChar(target) {
  if (document.activeElement !== target) { try { target.focus(); } catch (_) {} }
  document.execCommand('delete', false);
}

export async function humanType(target, text, options = {}) {
  const signal = options.signal;
  const onProgress = options.onProgress || (() => {});
  const profile = options.profile ?? null;
  const speedMultiplier = options.speedMultiplier ?? 1;
  const typoRate = options.typoRate ?? profile?.typoRate ?? 0.006;
  const maxLen = Math.min(options.maxLen ?? 5000, 5000);

  text = text.slice(0, maxLen);
  let prev = '';
  let typosThisSession = 0;
  const maxTypos = Math.max(1, Math.floor(text.length / 60));

  for (let i = 0; i < text.length; i++) {
    if (signal?.aborted) throw new Error('aborted');
    const ch = text[i];
    const printableAlpha = /^[a-zA-Z]$/.test(ch);
    const shouldTypo = printableAlpha && typosThisSession < maxTypos && Math.random() < typoRate && i > 3;

    if (shouldTypo) {
      const wrong = maybeTypoFor(ch);
      if (wrong) {
        typosThisSession++;
        await sleep(delayFor(wrong, prev, i, profile, speedMultiplier), signal);
        fireKey(target, wrong, 'keydown'); insertChar(target, wrong); fireKey(target, wrong, 'keyup');
        await sleep(120 + Math.random() * 200, signal); // catch-the-mistake pause
        fireKey(target, 'Backspace', 'keydown'); deleteChar(target); fireKey(target, 'Backspace', 'keyup');
        await sleep(80 + Math.random() * 120, signal); // recovery
      }
    }

    await sleep(delayFor(ch, prev, i, profile, speedMultiplier), signal);
    if (signal?.aborted) throw new Error('aborted');
    fireKey(target, ch, 'keydown'); insertChar(target, ch); fireKey(target, ch, 'keyup');
    prev = ch;
    onProgress({ index: i + 1, total: text.length });
  }
}

/**
 * Wait for the next focusin on any contenteditable, textarea, or input.
 * Resolves with the focused element. Rejects if signal aborts.
 */
export function waitForEditable(signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      document.removeEventListener('focusin', onFocus, true);
      reject(new Error('aborted'));
    };
    const onFocus = (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      const ce = t.getAttribute?.('contenteditable');
      const role = t.getAttribute?.('role');
      if (ce === 'true' || ce === '' || role === 'textbox' ||
          t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') {
        document.removeEventListener('focusin', onFocus, true);
        signal?.removeEventListener('abort', onAbort);
        resolve(t);
      }
    };
    document.addEventListener('focusin', onFocus, true);
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort);
    }
  });
}
