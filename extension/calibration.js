/**
 * Calibration capture logic.
 *
 * What we record per session:
 *   - keystrokes: [{ type: 'down'|'up', char, t (performance.now()) }, ...]
 *     - Includes backspaces, all chars, all key events
 *     - High-precision timestamps so we can fit log-normal cadence params
 *   - typed: the final text the user produced
 *   - typos: array of { expected, typed, atPos, correctedMs }
 *   - prompt: the prompt text shown
 *   - durationMs: total time from first keystroke to last
 *   - createdAt: ISO timestamp
 *
 * Storage:
 *   - chrome.storage.local under key `_inl_calibration_raw_v1` (raw data)
 *   - Sprint 2 will read this and emit a fitted profile JSON under
 *     `_inl_profile_v1` for the typing engine to consume.
 *
 * UX:
 *   - Live char-by-char visual feedback in the prompt card:
 *     - dim (not yet typed)
 *     - white (typed correctly)
 *     - red underline (typed but didn't match expected — a typo)
 *     - emerald background (current cursor position)
 *   - Live stats: WPM (rolling 30s), accuracy %, typo count
 *   - On completion: enable Save button; click saves to storage
 */

import { CALIBRATION_PROMPT } from './calibration-prompt.js';
import { saveProfile, setActiveProfile, getProfile } from './profiles.js';

const promptEl = document.getElementById('prompt-render');
const inputEl = document.getElementById('input-area');
const progressVal = document.getElementById('progress-val');
const progressFill = document.getElementById('progress-fill');
const wpmVal = document.getElementById('wpm-val');
const accVal = document.getElementById('acc-val');
const typoVal = document.getElementById('typo-val');
const completeBox = document.getElementById('complete-box');
const completeStats = document.getElementById('complete-stats');
const saveBtn = document.getElementById('save-btn');
const restartBtn = document.getElementById('restart-btn');
const cancelBtn = document.getElementById('cancel-btn');
const profilePill = document.getElementById('profile-pill');
const profilePillName = document.getElementById('profile-pill-name');
const profileNameInput = document.getElementById('profile-name-input');

// ─── Profile context (query param ?profile=name) ─────────────────────────
const urlParams = new URLSearchParams(window.location.search);
const initialProfileName = urlParams.get('profile') || '';

// If a profile name came in via URL → we're recalibrating that profile.
// Show pill. Otherwise show editable input so the user can name a new one.
if (initialProfileName) {
  profilePill.style.display = '';
  profilePillName.textContent = initialProfileName;
  profileNameInput.style.display = 'none';
} else {
  profilePill.style.display = 'none';
  profileNameInput.style.display = '';
  profileNameInput.value = '';
  // Reasonable default if user doesn't type one
  profileNameInput.placeholder = 'name this profile…';
}

function getProfileName() {
  if (initialProfileName) return initialProfileName;
  const v = (profileNameInput.value || '').trim();
  if (v) return v;
  // Default to a timestamped name so we never blow up
  return `profile-${new Date().toISOString().slice(0, 10)}`;
}

// ─── State ──────────────────────────────────────────────────────────────
let promptChars = [];      // array of { char, span, state: 'pending'|'done'|'typo'|'current' }
let keystrokes = [];       // raw keystroke events
let typos = [];            // { expected, typed, atPos, t, correctedMs? }
let firstKeyAt = null;     // performance.now() of first keystroke
let lastKeyAt = null;
let lastInputLen = 0;      // tracks length to detect inserts vs backspaces

function renderPrompt() {
  promptEl.replaceChildren();
  promptChars = [];
  for (let i = 0; i < CALIBRATION_PROMPT.length; i++) {
    const ch = CALIBRATION_PROMPT[i];
    const span = document.createElement('span');
    span.className = 'char pending';
    // Render the char literally; preserve spaces visually via non-breaking
    // whitespace inside text content (we don't escape because charCodes are ASCII)
    span.textContent = ch;
    promptEl.appendChild(span);
    promptChars.push({ char: ch, span, state: 'pending' });
  }
  setCurrent(0);
  updateProgress(0);
}

function setCurrent(pos) {
  // Clear any existing 'current' indicator
  for (const pc of promptChars) {
    if (pc.state === 'current') {
      pc.state = 'pending';
      pc.span.classList.remove('current');
    }
  }
  if (pos < promptChars.length) {
    promptChars[pos].state = 'current';
    promptChars[pos].span.classList.add('current');
  }
}

function setCharState(pos, state) {
  if (pos < 0 || pos >= promptChars.length) return;
  const pc = promptChars[pos];
  pc.state = state;
  pc.span.classList.remove('pending', 'done', 'typo', 'current');
  pc.span.classList.add(state);
}

function countTyposNow() {
  // Count chars currently marked typo
  let n = 0;
  for (const pc of promptChars) if (pc.state === 'typo') n++;
  return n;
}

function updateProgress(charsTyped) {
  progressVal.textContent = `${charsTyped} / ${CALIBRATION_PROMPT.length}`;
  const pct = (charsTyped / CALIBRATION_PROMPT.length) * 100;
  progressFill.style.width = pct.toFixed(1) + '%';
}

function updateWpm() {
  if (!firstKeyAt || !lastKeyAt || lastKeyAt === firstKeyAt) {
    wpmVal.textContent = '—';
    return;
  }
  const minutes = (lastKeyAt - firstKeyAt) / 1000 / 60;
  const words = inputEl.value.length / 5;
  if (minutes < 0.05) { wpmVal.textContent = '—'; return; }
  const wpm = Math.round(words / minutes);
  wpmVal.textContent = `${wpm}`;
}

function updateAccuracy() {
  // "First-try accuracy" — how many positions you got right WITHOUT a
  // typo at any point during typing. Counts typo EVENTS, not the final
  // state. A char typed wrong then backspaced + corrected = still
  // counted as one typo against accuracy.
  //
  // This matches the model's actual interest: we're learning your
  // typing process, not whether your final text matches the prompt.
  const typed = inputEl.value;
  if (!typed.length) { accVal.textContent = '—'; return; }
  // Count typos within the range we've typed (some typos may be at
  // positions past current cursor if user typed-then-backspaced).
  const typosInRange = typos.filter(t => t.atPos < typed.length).length;
  const firstTryHits = Math.max(0, typed.length - typosInRange);
  const acc = (firstTryHits / typed.length) * 100;
  accVal.textContent = `${acc.toFixed(1)}%`;
  accVal.classList.toggle('warn', acc < 90);
  accVal.classList.toggle('ok', acc >= 95);
}

function recordKeydown(e) {
  const t = performance.now();
  if (firstKeyAt === null) firstKeyAt = t;
  lastKeyAt = t;
  keystrokes.push({
    type: 'down',
    char: e.key,
    code: e.code,
    t,
    repeat: e.repeat,
  });
}

function recordKeyup(e) {
  const t = performance.now();
  lastKeyAt = t;
  keystrokes.push({
    type: 'up',
    char: e.key,
    code: e.code,
    t,
  });
}

function syncVisualWithInput() {
  // Compare inputEl.value against the prompt, update char-spans accordingly.
  // For chars where typed[i] === prompt[i] → done
  // For chars where typed[i] !== prompt[i] → typo (record for stats)
  // For positions past typed.length → pending
  const typed = inputEl.value;
  const len = typed.length;

  for (let i = 0; i < promptChars.length; i++) {
    const pc = promptChars[i];
    if (i < len) {
      const expected = CALIBRATION_PROMPT[i];
      const got = typed[i];
      if (got === expected) {
        if (pc.state !== 'done') setCharState(i, 'done');
      } else {
        if (pc.state !== 'typo') {
          setCharState(i, 'typo');
          typos.push({
            expected,
            typed: got,
            atPos: i,
            t: performance.now(),
          });
        }
      }
    } else {
      // Past the typed length — pending
      if (pc.state !== 'pending' && pc.state !== 'current') {
        setCharState(i, 'pending');
      }
    }
  }
  // Set current position cursor at typed length (or end if complete)
  if (len < promptChars.length) setCurrent(len);
  else setCurrent(promptChars.length); // beyond end — no current

  updateProgress(len);
  updateWpm();
  updateAccuracy();
  typoVal.textContent = String(typos.length);

  // Completion check
  const isComplete = typed.length >= CALIBRATION_PROMPT.length;
  saveBtn.disabled = !isComplete;
  if (isComplete && !completeBox.classList.contains('on')) {
    showCompletion();
  } else if (!isComplete && completeBox.classList.contains('on')) {
    // User backed below the threshold (rare but possible)
    completeBox.classList.remove('on');
  }
}

function showCompletion() {
  completeBox.classList.add('on');
  completeStats.replaceChildren();
  const durationMs = lastKeyAt - firstKeyAt;
  const minutes = durationMs / 1000 / 60;
  const wpm = Math.round((inputEl.value.length / 5) / minutes);
  const acc = ((CALIBRATION_PROMPT.length - typos.length) / CALIBRATION_PROMPT.length) * 100;
  const items = [
    `${keystrokes.length} keystroke events captured`,
    `${typos.length} typos noted (accuracy ${acc.toFixed(1)}%)`,
    `Average speed: ${wpm} WPM`,
    `Total time: ${(durationMs / 1000).toFixed(1)}s`,
  ];
  for (const it of items) {
    const li = document.createElement('li');
    li.textContent = it;
    completeStats.appendChild(li);
  }
}

function buildPayload() {
  return {
    version: 1,
    prompt: CALIBRATION_PROMPT,
    typed: inputEl.value,
    keystrokes,
    typos,
    firstKeyAt,
    lastKeyAt,
    durationMs: lastKeyAt - firstKeyAt,
    createdAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
  };
}

async function saveCalibration() {
  const name = getProfileName();
  const payload = buildPayload();

  // Save to multi-profile storage
  try {
    await saveProfile(name, payload);
    await setActiveProfile(name);
  } catch (err) {
    saveBtn.textContent = `Save failed: ${err.message}`;
    saveBtn.disabled = false;
    return;
  }
  saveBtn.textContent = `✓ Saved as "${name}"`;
  saveBtn.disabled = true;
  // Disable the name input so it's visually clear what got saved
  profileNameInput.disabled = true;
  profileNameInput.style.opacity = '0.6';

  // Also send to daemon for cross-tool access (future humantype spinout)
  try {
    await fetch('http://127.0.0.1:7437/api/calibration', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, profileName: name }),
    });
  } catch (_) {
    // Daemon write is best-effort; chrome.storage.local is the source of truth.
  }
}

function restart() {
  inputEl.value = '';
  keystrokes = [];
  typos = [];
  firstKeyAt = null;
  lastKeyAt = null;
  lastInputLen = 0;
  completeBox.classList.remove('on');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Save profile';
  renderPrompt();
  inputEl.focus();
}

// ─── Wire up ────────────────────────────────────────────────────────────
inputEl.addEventListener('keydown', recordKeydown);
inputEl.addEventListener('keyup', recordKeyup);
inputEl.addEventListener('input', syncVisualWithInput);

saveBtn.addEventListener('click', saveCalibration);
restartBtn.addEventListener('click', restart);
cancelBtn.addEventListener('click', () => window.close());

renderPrompt();
inputEl.focus();
