// Tests scripts/set-representative-role.mjs against the Auth emulator (no real key needed).
// Run with: npm run test:emulator
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(root, 'scripts', 'set-representative-role.mjs');
const EMU = 'localhost:9099';
const STUDENT = 'pkd25ec001@gecskp.ac.in';

process.env.FIREBASE_AUTH_EMULATOR_HOST = EMU;
process.env.GCLOUD_PROJECT = 'demo-ece-connect';
if (!getApps().length) initializeApp({ projectId: 'demo-ece-connect' });
const adminAuth = getAuth();

async function createEmulatorUser(email) {
  const res = await fetch(
    `http://${EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'emulator-only-123', returnSecureToken: true })
    }
  );
  assert.equal(res.ok, true, 'emulator signUp should succeed');
  return (await res.json()).localId;
}

function runScript(args) {
  return run(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, FIREBASE_AUTH_EMULATOR_HOST: EMU },
    cwd: root
  }).then(
    (r) => ({ code: 0, stdout: r.stdout, stderr: r.stderr }),
    (e) => ({ code: e.code, stdout: e.stdout || '', stderr: e.stderr || '' })
  );
}

before(async () => {
  // Fresh user each run is not needed: createUser fails if the email exists, so tolerate that.
  try {
    await createEmulatorUser(STUDENT);
  } catch (_) {}
});

test('refuses staff and HoD addresses without contacting Auth', async () => {
  const r = await runScript(['hod.ece@gecskp.ac.in']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /student institutional address/);
});

test('refuses a non-student address such as ece.rep@gecskp.ac.in', async () => {
  const r = await runScript(['ece.rep@gecskp.ac.in']);
  assert.notEqual(r.code, 0);
});

test('grants the representative claim and marks the email verified', async () => {
  const r = await runScript([STUDENT, '--mark-verified']);
  assert.equal(r.code, 0, r.stderr);
  const user = await adminAuth.getUserByEmail(STUDENT);
  assert.deepEqual(user.customClaims, { role: 'representative' });
  assert.equal(user.emailVerified, true);
});

test('revoke removes the representative claim', async () => {
  const r = await runScript([STUDENT, '--revoke']);
  assert.equal(r.code, 0, r.stderr);
  const user = await adminAuth.getUserByEmail(STUDENT);
  assert.equal(user.customClaims?.role, undefined);
});

test('fails cleanly when the account does not exist', async () => {
  const r = await runScript(['pkd26ec075@gecskp.ac.in']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /No Firebase Auth user found/);
});
