/**
 * Cadence popup — paste text, configure, arm typing into the active tab.
 *
 * UX:
 *   1. Type/paste text into the textarea
 *   2. Set speed slider + typo rate
 *   3. Click "Type into next field"
 *   4. Popup stays open, message sent to background → content script arms
 *   5. User clicks into any text field on the active tab → typing begins
 *   6. Progress + abort visible in popup
 *   7. On done, popup shows success state. Esc aborts at any time.
 */

import {
  listProfiles, getActiveProfile, setActiveProfile,
  isStale, ageLabel,
} from './profiles.js';

const $ = (id) => document.getElementById(id);

// ─── Settings state ──────────────────────────────────────────────────────
const STORAGE_SETTINGS = '_cad_settings_v1';
const STORAGE_LAST_TEXT = '_cad_last_text_v1';

async function loadSettings() {
  const data = await chrome.storage.local.get([STORAGE_SETTINGS, STORAGE_LAST_TEXT]);
  return {
    settings: data[STORAGE_SETTINGS] ?? { speed: 1, typoPct: 0.6 },
    lastText: data[STORAGE_LAST_TEXT] ?? '',
  };
}

async function saveSettings(settings) {
  await chrome.storage.local.set({ [STORAGE_SETTINGS]: settings });
}

async function saveLastText(text) {
  await chrome.storage.local.set({ [STORAGE_LAST_TEXT]: text });
}

// ─── Speed slider → label mapping ────────────────────────────────────────
function speedLabel(v) {
  const n = Number(v);
  if (n <= 0.7) return 'fast';
  if (n <= 0.9) return 'quick';
  if (n <= 1.1) return 'normal';
  if (n <= 1.4) return 'relaxed';
  return 'slow';
}

// ─── Profile ─────────────────────────────────────────────────────────────
async function renderProfile() {
  const names = await listProfiles();
  const active = await getActiveProfile();
  const nameEl = $('profile-name');
  const metaEl = $('profile-meta');
  const switchBtn = $('switch-btn');

  if (!active) {
    nameEl.textContent = 'no profile (using preset)';
    metaEl.textContent = '';
    switchBtn.style.display = 'none';
    return;
  }
  nameEl.textContent = active.name;
  const stale = isStale(active);
  metaEl.textContent = `${active.stats?.wpm ?? '?'} WPM · ${ageLabel(active)}`;
  if (stale) metaEl.style.color = 'var(--amber)';
  switchBtn.style.display = names.length > 1 ? 'block' : 'none';
}

// ─── Wire up controls ────────────────────────────────────────────────────
async function init() {
  const { settings, lastText } = await loadSettings();
  $('text-input').value = lastText;
  $('speed-slider').value = settings.speed;
  $('speed-val').textContent = speedLabel(settings.speed);
  $('typo-slider').value = settings.typoPct;
  $('typo-val').textContent = `${settings.typoPct}%`;

  await renderProfile();

  $('speed-slider').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    $('speed-val').textContent = speedLabel(v);
    saveSettings({ speed: v, typoPct: Number($('typo-slider').value) });
  });
  $('typo-slider').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    $('typo-val').textContent = `${v}%`;
    saveSettings({ speed: Number($('speed-slider').value), typoPct: v });
  });
  $('text-input').addEventListener('input', (e) => {
    saveLastText(e.target.value);
  });

  $('calibrate-btn').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('calibration.html') });
  });
  $('switch-btn').addEventListener('click', async () => {
    const names = await listProfiles();
    const active = await getActiveProfile();
    const currentIdx = names.indexOf(active.name);
    const next = names[(currentIdx + 1) % names.length];
    await setActiveProfile(next);
    await renderProfile();
  });

  $('arm-btn').addEventListener('click', armTyping);
  $('abort-btn').addEventListener('click', abortTyping);

  // Listen for state updates from background
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.t === 'typing_started') {
      setStatus('typing', `Typing 0 / ${msg.total} — Esc to abort`);
      showAbort(true);
      updateProgress(0, msg.total);
    } else if (msg.t === 'typing_progress') {
      setStatus('typing', `Typing ${msg.index} / ${msg.total} — Esc to abort`);
      updateProgress(msg.index, msg.total);
    } else if (msg.t === 'typing_done') {
      setStatus('done', '✓ Done — review the field, then submit.');
      showAbort(false);
      $('status-bar').style.display = 'none';
    } else if (msg.t === 'typing_aborted') {
      setStatus('idle', 'Aborted.');
      showAbort(false);
      $('status-bar').style.display = 'none';
    }
  });
}

async function armTyping() {
  const text = $('text-input').value;
  if (!text.trim()) return;
  const speedMultiplier = Number($('speed-slider').value);
  const typoRate = Number($('typo-slider').value) / 100;
  const profile = (await getActiveProfile())?.fitted ?? null;

  setStatus('armed', 'Armed — click into any text field on the active tab to start typing.');
  showAbort(true);

  chrome.runtime.sendMessage({
    t: 'arm_request',
    text,
    speedMultiplier,
    typoRate,
    profile,
  }, (resp) => {
    if (chrome.runtime.lastError) {
      void chrome.runtime.lastError.message;
      setStatus('idle', 'Error: background unreachable');
      showAbort(false);
      return;
    }
    if (!resp?.ok) {
      setStatus('idle', `Error: ${resp?.error ?? 'unknown'}`);
      showAbort(false);
    }
  });
}

function abortTyping() {
  chrome.runtime.sendMessage({ t: 'abort_request' }, () => {
    void chrome.runtime.lastError?.message;
  });
}

function setStatus(state, text) {
  const status = $('status');
  const textEl = $('status-text');
  status.className = `status ${state}`;
  textEl.textContent = text;
}

function showAbort(on) {
  $('arm-btn').style.display = on ? 'none' : 'block';
  $('abort-btn').style.display = on ? 'block' : 'none';
}

function updateProgress(index, total) {
  $('status-bar').style.display = 'block';
  const pct = total > 0 ? (index / total) * 100 : 0;
  $('status-fill').style.width = pct.toFixed(1) + '%';
}

init();
