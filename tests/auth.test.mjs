// Phase 1 regression tests: authentication and roles.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  resolveSessionUser,
  isRepresentativeUser,
  validateStudentEmail,
  signInUser,
  onAuthChange
} from '../src/services/auth.js';

// The representative is a student with an institutional email (decision from the owner).
const REP_STUDENT_EMAIL = 'pkd25ec001@gecskp.ac.in';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const verifiedRep = { uid: 'rep1', email: REP_STUDENT_EMAIL, emailVerified: true, displayName: null };
const verifiedStudent = { uid: 's1', email: 'pkd24ec023@gecskp.ac.in', emailVerified: true, displayName: null };

test('representative role comes only from the role:"representative" claim', () => {
  const rep = resolveSessionUser(verifiedRep, { role: 'representative' });
  assert.equal(rep.role, 'representative');
  assert.equal(isRepresentativeUser(rep), true);
});

test('a rep student email WITHOUT the claim is a plain student session (no email-based grant)', () => {
  const user = resolveSessionUser(verifiedRep, {});
  assert.equal(user.role, 'student');
  assert.equal(isRepresentativeUser(user), false);
});

test('a forged role field on a user object does not grant representative access when unverified', () => {
  const forged = { ...resolveSessionUser(verifiedRep, {}), role: 'representative', emailVerified: false };
  assert.equal(isRepresentativeUser(forged), false);
});

test('representative claim on an unverified account is not enough', () => {
  const unverified = { ...verifiedRep, emailVerified: false };
  const user = resolveSessionUser(unverified, { role: 'representative' });
  assert.equal(user.emailVerified, false);
  assert.equal(isRepresentativeUser(user), false);
});

test('isRepresentativeUser rejects null, undefined and students', () => {
  assert.equal(isRepresentativeUser(null), false);
  assert.equal(isRepresentativeUser(undefined), false);
  assert.equal(isRepresentativeUser(resolveSessionUser(verifiedStudent, {})), false);
});

test('resolveSessionUser reports unverified emails as unverified', () => {
  const user = resolveSessionUser({ ...verifiedStudent, emailVerified: false }, {});
  assert.equal(user.emailVerified, false);
});

test('resolveSessionUser never exposes the Firebase object or a passkey', () => {
  const user = resolveSessionUser(verifiedRep, { role: 'representative' });
  assert.equal('rawUser' in user, false);
  assert.equal('passkey' in user, false);
});

test('student email pattern accepts only the batch roll format', () => {
  assert.equal(validateStudentEmail('pkd23ec001@gecskp.ac.in'), true);
  assert.equal(validateStudentEmail('PKD26EC075@gecskp.ac.in'), true);
  assert.equal(validateStudentEmail('pkd23ec076@gecskp.ac.in'), false);
  assert.equal(validateStudentEmail('pkd2xec001@gecskp.ac.in'), false);
  assert.equal(validateStudentEmail('ece.rep@gecskp.ac.in'), false);
  assert.equal(validateStudentEmail(REP_STUDENT_EMAIL), true);
});

test('signing in without Firebase configured fails and creates no demo session', async () => {
  await assert.rejects(signInUser('pkd24ec023@gecskp.ac.in', 'password123'), /not configured/i);
});

test('onAuthChange reports signed-out when Firebase is not configured', async () => {
  const seen = [];
  const unsubscribe = onAuthChange((user) => seen.push(user));
  assert.deepEqual(seen, [null]);
  assert.equal(typeof unsubscribe, 'function');
  unsubscribe();
});

test('passkey, account auto-creation and local session code are gone from source', () => {
  const auth = read('src/services/auth.js');
  const modal = read('src/components/AuthModal.jsx');
  const envExample = read('.env.example');

  for (const source of [auth, modal, envExample]) {
    assert.equal(/VITE_REP_PASSKEY/.test(source), false, 'VITE_REP_PASSKEY must not appear');
    assert.equal(/ecerep@2026/.test(source), false, 'the exposed passkey must not appear');
  }
  assert.equal(/rep_gecskp_association_officer|local_student_/.test(auth), false, 'offline demo identities must be removed');
  assert.equal(/localStorage\.setItem/.test(auth), false, 'auth must not write a local session');
  assert.equal(/createUserWithEmailAndPassword\(auth, normalized, trimmed\)/.test(auth), false, 'no rep auto-creation');
  assert.equal(/repPasskey/.test(modal), false, 'the passkey field must be removed from the UI');
});

test('Firestore rules require a verified email and the claim-only representative role', () => {
  const rules = read('firestore.rules');
  assert.equal(/sign_in_provider/.test(rules), false, 'the password-provider bypass must be removed');
  assert.equal(/\/roles\//.test(rules), false, 'the roles/ document fallback must be removed');
  assert.match(rules, /email_verified\s*==\s*true/);
  assert.match(rules, /token\.role\s*==\s*'representative'/);
});

test('Storage is closed to everyone (no uploads exist yet)', () => {
  const rules = read('storage.rules');
  assert.match(rules, /allow read, write: if false;/);
  assert.equal(/allow (read|write)[^;]*request\.auth/.test(rules), false, 'no path may be opened by auth');
});
