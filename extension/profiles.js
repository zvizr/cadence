/**
 * Profiles — shared module for the multi-profile typing fingerprint system.
 *
 * Storage shape (chrome.storage.local key `_inl_profiles_v2`):
 *   {
 *     active: 'macbook',
 *     profiles: {
 *       'macbook':     { name, createdAt, updatedAt, lastUsedAt, calibration, fitted, stats },
 *       'external-kb': { ... },
 *       'late-night':  { ... }
 *     }
 *   }
 *
 * Migration: the v0.6 single-profile storage (`_inl_calibration_raw_v1`) is
 * auto-migrated to a profile named "default" on first access — no data loss.
 *
 * Staleness: 30-day default. After that, the popup shows a recalibrate
 * prompt. Typing rhythm drifts with new keyboards, time of day, mood —
 * stale profiles produce slightly-wrong cadence that defeats the point
 * of calibration.
 */

const PROFILES_KEY = '_inl_profiles_v2';
const LEGACY_KEY = '_inl_calibration_raw_v1';
const DEFAULT_NAME = 'default';
const STALE_DAYS = 30;

export const STALENESS_DAYS = STALE_DAYS;

// ─── Internal: load + migrate ─────────────────────────────────────────────
async function loadContainer() {
  const data = await chrome.storage.local.get([PROFILES_KEY, LEGACY_KEY]);
  let container = data[PROFILES_KEY];
  if (container && container.profiles) return container;

  // Initialize fresh container
  container = { active: null, profiles: {} };

  // One-time migration from v0.6 single-profile storage
  const legacy = data[LEGACY_KEY];
  if (legacy && Array.isArray(legacy.keystrokes) && legacy.keystrokes.length > 0) {
    container.profiles[DEFAULT_NAME] = {
      name: DEFAULT_NAME,
      createdAt: legacy.createdAt || new Date().toISOString(),
      updatedAt: legacy.createdAt || new Date().toISOString(),
      lastUsedAt: null,
      calibration: legacy,
      fitted: null,
      stats: computeStats(legacy),
    };
    container.active = DEFAULT_NAME;
    await chrome.storage.local.set({ [PROFILES_KEY]: container });
    // Don't delete legacy — keep it as a backup until user proves migration worked
  }
  return container;
}

async function saveContainer(container) {
  await chrome.storage.local.set({ [PROFILES_KEY]: container });
}

// ─── Stats helper ────────────────────────────────────────────────────────
export function computeStats(calibration) {
  if (!calibration || !calibration.keystrokes) return null;
  const durationMs = calibration.durationMs || 0;
  const minutes = durationMs / 1000 / 60;
  const chars = (calibration.typed || '').length;
  const wpm = minutes > 0 ? Math.round((chars / 5) / minutes) : 0;
  const promptLen = (calibration.prompt || '').length;
  const typoCount = (calibration.typos || []).length;
  const accuracy = promptLen > 0 ? 1 - typoCount / promptLen : 0;
  return {
    wpm,
    accuracy,
    typoRate: chars > 0 ? typoCount / chars : 0,
    totalChars: chars,
    keystrokes: calibration.keystrokes.length,
    typoCount,
  };
}

// ─── Public API ──────────────────────────────────────────────────────────
export async function listProfiles() {
  const c = await loadContainer();
  return Object.keys(c.profiles).sort();
}

export async function getActiveName() {
  const c = await loadContainer();
  return c.active;
}

export async function getActiveProfile() {
  const c = await loadContainer();
  if (!c.active || !c.profiles[c.active]) return null;
  return c.profiles[c.active];
}

export async function getProfile(name) {
  const c = await loadContainer();
  return c.profiles[name] || null;
}

export async function setActiveProfile(name) {
  const c = await loadContainer();
  if (!c.profiles[name]) throw new Error(`Profile not found: ${name}`);
  c.active = name;
  c.profiles[name].lastUsedAt = new Date().toISOString();
  await saveContainer(c);
}

export async function saveProfile(name, calibration) {
  if (!name || typeof name !== 'string') throw new Error('name required');
  const c = await loadContainer();
  const existing = c.profiles[name];
  c.profiles[name] = {
    name,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastUsedAt: existing?.lastUsedAt || null,
    calibration,
    fitted: null, // Sprint 2 populates this
    stats: computeStats(calibration),
  };
  // If this is the first profile, make it active automatically
  if (!c.active) c.active = name;
  await saveContainer(c);
  return c.profiles[name];
}

export async function deleteProfile(name) {
  const c = await loadContainer();
  delete c.profiles[name];
  if (c.active === name) {
    const remaining = Object.keys(c.profiles);
    c.active = remaining[0] ?? null;
  }
  await saveContainer(c);
}

export async function renameProfile(oldName, newName) {
  if (oldName === newName) return;
  const c = await loadContainer();
  if (!c.profiles[oldName]) throw new Error(`Profile not found: ${oldName}`);
  if (c.profiles[newName]) throw new Error(`Profile already exists: ${newName}`);
  c.profiles[newName] = { ...c.profiles[oldName], name: newName };
  delete c.profiles[oldName];
  if (c.active === oldName) c.active = newName;
  await saveContainer(c);
}

// ─── Staleness ───────────────────────────────────────────────────────────
export function isStale(profile, days = STALE_DAYS) {
  if (!profile?.updatedAt) return true;
  const ageMs = Date.now() - new Date(profile.updatedAt).getTime();
  return ageMs > days * 86400000;
}

export function ageLabel(profile) {
  if (!profile?.updatedAt) return 'never';
  const ageMs = Date.now() - new Date(profile.updatedAt).getTime();
  const days = Math.floor(ageMs / 86400000);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} week${Math.floor(days / 7) === 1 ? '' : 's'} ago`;
  const months = Math.floor(days / 30);
  return `${months} month${months === 1 ? '' : 's'} ago`;
}

export function daysSinceUpdate(profile) {
  if (!profile?.updatedAt) return Infinity;
  const ageMs = Date.now() - new Date(profile.updatedAt).getTime();
  return Math.floor(ageMs / 86400000);
}
