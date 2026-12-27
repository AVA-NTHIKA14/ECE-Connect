// Phase 3 unit tests: Firestore-only data layer and startup cleanup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { clearLegacyLocalData } from '../src/services/legacyCache.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

// Minimal in-memory stand-in for the browser's localStorage.
function fakeStorage(initial) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    keys: () => Array.from(map.keys())
  };
}

test('startup cleanup removes every ECE Connect cache key and keeps unrelated keys', () => {
  const storage = fakeStorage({
    ece_connect_private_grievances_v1: '[{"title":"secret"}]',
    ece_connect_public_issues_v1: '[]',
    ece_connect_user_votes_v1: '{}',
    ece_connect_active_auth_user: '{"email":"x"}',
    theme: 'dark'
  });
  const removed = clearLegacyLocalData(storage);
  assert.equal(removed, 4);
  assert.deepEqual(storage.keys(), ['theme']);
});

test('startup cleanup is safe when storage is unavailable', () => {
  assert.equal(clearLegacyLocalData(null), 0);
});

test('the data layer no longer uses localStorage or merge helpers', () => {
  // Only code lines count; comments may explain the design.
  const code = read('src/services/db.js').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  assert.equal(/localStorage/.test(code), false, 'db.js must not touch localStorage');
  assert.equal(/mergePublicIssues|mergePrivateGrievances|addChangeListener|getLocal|setLocal/.test(code), false);
});

test('no screen writes a local copy of cases or issues', () => {
  for (const file of ['src/App.jsx', 'src/components/ConfidentialVault.jsx', 'src/components/RepOperationsDesk.jsx']) {
    assert.equal(/localStorage/.test(read(file)), false, `${file} must not use localStorage`);
  }
});

test('"View Public" is gated on consent in the UI and the service', () => {
  const desk = read('src/components/RepOperationsDesk.jsx');
  const db = read('src/services/db.js');
  assert.match(desk, /disabled=\{!item\.publicConsent\?\.given\}/);
  assert.match(db, /has already been published/);
  assert.match(db, /has not given consent/);
});

test('write failures are not swallowed in the data layer', () => {
  const db = read('src/services/db.js');
  // Silent catch blocks were the source of "success" messages after failed writes.
  assert.equal(/catch \(_\) \{\s*\}/.test(db), false, 'no empty catch blocks');
  assert.equal(/catch \(_\) \{\s*return/.test(db), false, 'no catch that returns a fake success');
});
