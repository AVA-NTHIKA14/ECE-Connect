// ECE Connect — Authentication Service (Firebase Auth only)
//
// There is no passkey, no localStorage session and no offline/demo login.
// Identity comes from Firebase Auth. The representative role comes ONLY from the
// Firebase custom claim `role: "representative"`, set with the local Admin SDK
// script in scripts/set-representative-role.mjs. A signed-in user without a
// Valid institutional student accounts can use confidential grievances immediately;
// verified email is still required for public-wall actions and representative access.
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendEmailVerification,
  sendPasswordResetEmail,
  onAuthStateChanged,
  updateProfile
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { TERMS_VERSION } from '../config/terms.js';
import { auth, db, isFirebaseConfigured } from './firebase.js';
import { BATCHES, DEFAULT_BATCH, describeBatches } from '../config/academic.js';

// Session copy written by earlier builds. It is removed on startup and never read.
const LEGACY_SESSION_KEY = 'ece_connect_active_auth_user';

export const REPRESENTATIVE_ROLE = 'representative';

// Keep this allowlist aligned with firestore.rules; every accepted student account
// must also be authorized by the database.
export const STUDENT_EMAIL_REGEX = /^pkd(23yy|23|24yy|24|25yy|25|26yy|26)ec0(0[1-9]|[1-6][0-9]|7[0-5])@gecskp\.ac\.in$/i;

/**
 * Normalizes email by trimming whitespace and converting to lowercase.
 */
export function normalizeEmail(email) {
  if (!email || typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

/**
 * Validates whether an email matches the exact institutional student naming pattern.
 */
export function validateStudentEmail(email) {
  const normalized = normalizeEmail(email);
  return STUDENT_EMAIL_REGEX.test(normalized);
}

/**
 * True only for a verified session whose custom claim grants the representative role.
 * The email address alone never grants this role.
 */
export function isRepresentativeUser(user) {
  return Boolean(user && user.role === REPRESENTATIVE_ROLE && user.emailVerified === true);
}

/**
 * Extracts batch, semester, and academic year information for registered ECE students.
 */
export function getStudentBatchInfo(email) {
  const normalized = normalizeEmail(email);
  const match = normalized.match(STUDENT_EMAIL_REGEX);
  if (!match) return null;
  const batchCode = match[1].slice(0, 2).toLowerCase();
  const rollSuffix = match[2];

  const info = BATCHES[batchCode] || DEFAULT_BATCH;
  return {
    ...info,
    batchCode,
    rollNumberSuffix: rollSuffix
  };
}

/**
 * Checks if the email belongs to the institutional domain @gecskp.ac.in
 */
export function isInstitutionalDomain(email) {
  const normalized = normalizeEmail(email);
  return normalized.endsWith('@gecskp.ac.in');
}

/**
 * Determines if the email is an authorized institutional student account.
 * Staff and HoD accounts have no access (decision: no staff accounts for now).
 */
export function isValidInstitutionalEmail(email) {
  const normalized = normalizeEmail(email);
  if (!isInstitutionalDomain(normalized)) return false;
  return validateStudentEmail(normalized);
}

/** True for an authenticated student account, including while email verification is pending. */
export function isStudentAccount(user) {
  return Boolean(user && validateStudentEmail(user.email));
}

/**
 * Extracts student roll number from standardized email.
 */
export function extractRollNumber(email) {
  const normalized = normalizeEmail(email);
  const match = normalized.match(/^([a-z0-9]+)@/);
  return match ? match[1].toUpperCase() : 'STUDENT';
}

/**
 * Builds the in-app user from a Firebase user and its ID-token claims.
 * Pure function: no network or storage access.
 */
export function resolveSessionUser(firebaseUser, claims = {}) {
  if (!firebaseUser) return null;
  const email = normalizeEmail(firebaseUser.email);
  const isRep = claims?.role === REPRESENTATIVE_ROLE;
  const role = isRep ? REPRESENTATIVE_ROLE : 'student';
  const batchInfo = isRep ? null : getStudentBatchInfo(email);
  const rollNumber = isRep ? 'ECE-REP' : extractRollNumber(email);

  return {
    uid: firebaseUser.uid,
    email,
    displayName: firebaseUser.displayName || (isRep ? 'ECE Association Representative' : rollNumber),
    rollNumber,
    semester: batchInfo?.semester || null,
    semesterLabel: batchInfo?.label || null,
    batchYear: batchInfo?.batchYear || null,
    role,
    emailVerified: firebaseUser.emailVerified === true
  };
}

async function readSessionUser(firebaseUser) {
  const { claims } = await firebaseUser.getIdTokenResult();
  return resolveSessionUser(firebaseUser, claims);
}

function requireFirebase() {
  if (!isFirebaseConfigured || !auth) {
    throw new Error('Firebase is not configured. Set the VITE_FIREBASE_* values before signing in.');
  }
}

/**
 * Creates the student's profile document. Called only after the email is verified,
 * because the rules require a verified email for profile writes.
 */
async function ensureStudentProfile(sessionUser) {
  if (!db) return;
  try {
    // Record the Terms version once (the first verified sign-in), not on every sign-in.
    let existing = {};
    try {
      existing = (await getDoc(doc(db, 'users', sessionUser.uid))).data() || {};
    } catch (_) {
      existing = {};
    }
    await setDoc(doc(db, 'users', sessionUser.uid), {
      email: sessionUser.email,
      displayName: sessionUser.displayName,
      rollNumber: sessionUser.rollNumber,
      semester: sessionUser.semester,
      batchYear: sessionUser.batchYear,
      updatedAt: new Date().toISOString(),
      ...(existing.termsVersion ? {} : { termsVersion: TERMS_VERSION, termsRecordedAt: new Date().toISOString() })
    }, { merge: true });
  } catch (err) {
    console.warn('Student profile could not be saved:', err?.code || err?.message);
  }
}

/**
 * Sign up a new institutional student with Firebase Authentication.
 * Confidential grievance access is available immediately; email verification remains
 * required for public-wall actions.
 */
export async function signUpStudent(email, password, fullName) {
  const normalized = normalizeEmail(email);

  if (!isInstitutionalDomain(normalized)) {
    throw new Error('Only official Government Engineering College Sreekrishnapuram Palakkad (GECP) institutional accounts (@gecskp.ac.in) are allowed.');
  }

  if (!validateStudentEmail(normalized)) {
    throw new Error(
      `Invalid Student Email format. Email must match an authorized ECE batch: ${describeBatches()} @gecskp.ac.in.`
    );
  }

  requireFirebase();

  const userCredential = await createUserWithEmailAndPassword(auth, normalized, password);
  const user = userCredential.user;

  const rollNumber = extractRollNumber(normalized);
  const displayName = fullName?.trim() || `Student ${rollNumber}`;
  await updateProfile(user, { displayName });

  try {
    await sendEmailVerification(user);
  } catch (_) {
    // Verification remains available for public-wall access.
  }

  return readSessionUser(user);
}

/**
 * Sign in a student with institutional email and password.
 * Returns the in-app user. Student grievance access is available before verification.
 */
export async function signInUser(email, password) {
  const normalized = normalizeEmail(email);

  if (!isInstitutionalDomain(normalized)) {
    throw new Error('Access is restricted to official Government Engineering College Sreekrishnapuram Palakkad (GECP) accounts (@gecskp.ac.in).');
  }

  if (!validateStudentEmail(normalized)) {
    throw new Error('Invalid Student ID format. Roll email must match an active ECE batch (e.g. pkd24ec023@gecskp.ac.in).');
  }

  requireFirebase();

  const credential = await signInWithEmailAndPassword(auth, normalized, password);
  const sessionUser = await readSessionUser(credential.user);
  if (sessionUser.emailVerified) {
    await ensureStudentProfile(sessionUser);
  }
  return sessionUser;
}

/**
 * Resend the verification email to the currently signed-in user.
 */
export async function resendVerificationEmail() {
  if (!auth?.currentUser) {
    throw new Error('Sign in again to resend the verification email.');
  }
  await sendEmailVerification(auth.currentUser);
}

/**
 * Send password reset email.
 */
export async function sendPasswordReset(email) {
  const normalized = normalizeEmail(email);
  if (!isValidInstitutionalEmail(normalized)) {
    throw new Error('Please provide a valid @gecskp.ac.in institutional email.');
  }
  requireFirebase();
  await sendPasswordResetEmail(auth, normalized);
}

/**
 * Sign out the current Firebase session.
 */
export async function signOutUser() {
  if (!auth) return;
  try {
    await signOut(auth);
  } catch (err) {
    console.warn('Sign-out failed:', err?.code || err?.message);
  }
}

/**
 * Subscribe to Firebase auth state. Valid student accounts remain signed in while
 * email verification is pending; individual Firestore rules gate restricted actions.
 * Returns an unsubscribe function.
 */
export function onAuthChange(callback) {
  try {
    localStorage.removeItem(LEGACY_SESSION_KEY);
  } catch (_) {
    // localStorage may be unavailable (private mode); nothing to clean up then.
  }

  if (!auth) {
    callback(null);
    return () => {};
  }

  // Ignores results from an older auth event that finish after a newer one.
  let latest = 0;

  return onAuthStateChanged(auth, async (firebaseUser) => {
    const ticket = ++latest;

    if (!firebaseUser) {
      callback(null);
      return;
    }

    let sessionUser = null;
    try {
      sessionUser = await readSessionUser(firebaseUser);
    } catch (err) {
      console.warn('Could not read account claims:', err?.code || err?.message);
    }

    if (ticket !== latest) return;
    const allowedSession = sessionUser && (
      isValidInstitutionalEmail(sessionUser.email) || isRepresentativeUser(sessionUser)
    ) ? sessionUser : null;
    callback(allowedSession);
  });
}
