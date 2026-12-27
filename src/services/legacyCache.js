// Removes browser copies left by earlier builds (local grievances, public issues, votes,
// and the old local session). Firestore is the only source of truth, so these copies
// must not stay on a shared computer.
const LEGACY_PREFIX = 'ece_connect_';

/**
 * Deletes every localStorage key this app used to write. Returns how many keys were removed.
 * `storage` is injectable so the behaviour can be tested without a browser.
 */
export function clearLegacyLocalData(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return 0;
  let removed = 0;
  try {
    const keys = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(LEGACY_PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      storage.removeItem(key);
      removed += 1;
    }
  } catch (_) {
    // Storage can be blocked (private mode or disabled cookies). Nothing to clean then.
  }
  return removed;
}
