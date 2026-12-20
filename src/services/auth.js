// ECE Connect — Authentication Service & Institutional Validation
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendEmailVerification,
  sendPasswordResetEmail,
  onAuthStateChanged,
  updateProfile,
  reload,
  getIdToken
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db, firebaseConfigError, isFirebaseConfigured } from './firebase.js';

const developmentDemoEnabled = import.meta.env?.DEV === true && !isFirebaseConfigured;
const developmentDemoListeners = new Set();
const profileCreationPromises = new Map();
let developmentDemoUser = null;

// Configurable student email regex pattern
// Default institutional student pattern:
// S7 (2023): pkd23ec001@gecskp.ac.in to pkd23ec075@gecskp.ac.in
// S5 (2024): pkd24ec001@gecskp.ac.in to pkd24ec075@gecskp.ac.in
// S3 (2025): pkd25ec001@gecskp.ac.in to pkd25ec075@gecskp.ac.in
// S1 (2026): pkd26ec001@gecskp.ac.in to pkd26ec075@gecskp.ac.in
const rawEnvRegex = typeof import.meta !== 'undefined' && import.meta.env
  ? import.meta.env.VITE_STUDENT_EMAIL_REGEX
  : undefined;

// Sanitize potential double-escaped backslashes from .env files
const sanitizedEnvRegex = rawEnvRegex ? rawEnvRegex.replace(/\\\\/g, '\\') : undefined;

export const STUDENT_EMAIL_REGEX = sanitizedEnvRegex
  ? new RegExp(sanitizedEnvRegex, 'i')
  : /^pkd(2[3-6]|2x)ec0(0[1-9]|[1-6][0-9]|7[0-5])@gecskp\.ac\.in$/i;

// Official representative and departmental emails
export const OFFICIAL_REPRESENTATIVE_EMAIL = 'ece.rep@gecskp.ac.in';
export const OFFICIAL_STAFF_EMAILS = [
  OFFICIAL_REPRESENTATIVE_EMAIL,
  'hod.ece@gecskp.ac.in',
  'staff.ece@gecskp.ac.in'
];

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
 * Checks whether a user has a department staff role.
 */
export function isRepresentativeUser(user) {
  if (!user) return false;
  return user.role === 'representative' || user.role === 'administrator';
}

/**
 * Extracts batch, semester, and academic year information for registered ECE students.
 */
export function getStudentBatchInfo(email) {
  const normalized = normalizeEmail(email);
  const match = normalized.match(/^pkd(2[3-6]|2x)ec0(0[1-9]|[1-6][0-9]|7[0-5])@/i);
  if (!match) return null;
  const batchCode = match[1].toLowerCase();
  const rollSuffix = match[2];
  
  const batchMap = {
    '23': { semester: 'S7', label: 'Semester 7 (Final Year)', batchYear: '2023–2027' },
    '24': { semester: 'S5', label: 'Semester 5 (Third Year)', batchYear: '2024–2028' },
    '25': { semester: 'S3', label: 'Semester 3 (Second Year)', batchYear: '2025–2029' },
    '26': { semester: 'S1', label: 'Semester 1 (First Year)', batchYear: '2026–2030' },
    '2x': { semester: 'UG', label: 'ECE Student', batchYear: 'UG Batch' }
  };

  const info = batchMap[batchCode] || { semester: 'UG', label: 'ECE Student', batchYear: 'UG Batch' };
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
 * Determines if the email is an authorized institutional user (student or staff).
 */
export function isValidInstitutionalEmail(email) {
  const normalized = normalizeEmail(email);
  if (!isInstitutionalDomain(normalized)) return false;
  return validateStudentEmail(normalized) || OFFICIAL_STAFF_EMAILS.includes(normalized);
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
 * Fetches staff access from the UID-keyed role registry.
 */
export async function fetchUserRole(uid) {
  if (!db || !isFirebaseConfigured) {
    throw new Error(firebaseConfigError || 'Firebase is unavailable; role access cannot be verified.');
  }

  const roleSnapshot = await getDoc(doc(db, 'roles', uid));
  const role = roleSnapshot.exists() ? roleSnapshot.data().role : null;
  if (role === 'representative' || role === 'administrator') return role;
  return 'student';
}

function createSessionUser(user, role) {
  const batchInfo = getStudentBatchInfo(user.email);
  const isStaff = role === 'representative' || role === 'administrator';
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName || (isStaff ? 'ECE Department Staff' : extractRollNumber(user.email)),
    rollNumber: isStaff ? 'ECE-STAFF' : extractRollNumber(user.email),
    semester: batchInfo?.semester || null,
    semesterLabel: batchInfo?.label || null,
    batchYear: batchInfo?.batchYear || null,
    role,
    emailVerified: user.emailVerified,
    rawUser: user
  };
}

function makeUnverifiedError(user) {
  const error = new Error('Please verify your institutional email before accessing ECE Connect.');
  error.code = 'auth/email-not-verified';
  error.user = user;
  return error;
}

async function ensureUserProfile(user) {
  if (!db) {
    throw new Error(firebaseConfigError || 'Firebase profile storage is unavailable.');
  }

  const pendingCreation = profileCreationPromises.get(user.uid);
  if (pendingCreation) return pendingCreation;

  const creation = (async () => {
    const profileRef = doc(db, 'users', user.uid);
    const profileSnapshot = await getDoc(profileRef);
    if (profileSnapshot.exists()) return;

    const normalized = normalizeEmail(user.email);
    const batchInfo = getStudentBatchInfo(normalized);
    await setDoc(profileRef, {
      email: normalized,
      displayName: user.displayName || `Student ${extractRollNumber(normalized)}`,
      rollNumber: extractRollNumber(normalized),
      semester: batchInfo?.semester || null,
      batchYear: batchInfo?.batchYear || null,
      role: 'student',
      createdAt: new Date().toISOString()
    });
  })();
  profileCreationPromises.set(user.uid, creation);
  try {
    await creation;
  } finally {
    if (profileCreationPromises.get(user.uid) === creation) {
      profileCreationPromises.delete(user.uid);
    }
  }
}

async function loadVerifiedSessionUser(user) {
  await reload(user);
  await getIdToken(user, true);
  if (!user.emailVerified) throw makeUnverifiedError(user);
  if (!isInstitutionalDomain(user.email)) {
    throw new Error('Access is restricted to verified institutional accounts.');
  }

  const role = await fetchUserRole(user.uid);
  await ensureUserProfile(user);
  return createSessionUser(user, role);
}

function emitDevelopmentDemoUser(user) {
  developmentDemoUser = user;
  developmentDemoListeners.forEach((listener) => listener(user));
}

/**
 * Sign up a new institutional student with Firebase Authentication.
 */
export async function signUpStudent(email, password, fullName) {
  const normalized = normalizeEmail(email);
  const displayName = typeof fullName === 'string' ? fullName.trim() : '';

  if (!isInstitutionalDomain(normalized)) {
    throw new Error('Only official Government Engineering College Sreekrishnapuram Palakkad (GECP) institutional accounts (@gecskp.ac.in) are allowed.');
  }

  if (!validateStudentEmail(normalized)) {
    throw new Error(
      'Invalid Student Email format. Email must match an authorized ECE batch: pkd23ec001-pkd23ec075 (S7), pkd24ec001-pkd24ec075 (S5), pkd25ec001-pkd25ec075 (S3), or pkd26ec001-pkd26ec075 (S1) @gecskp.ac.in.'
    );
  }

  if (!displayName || displayName.length > 120) {
    throw new Error('Please enter a name between 1 and 120 characters.');
  }

  if (!isFirebaseConfigured || !auth) {
    throw new Error(firebaseConfigError || 'Firebase Authentication is unavailable.');
  }

  const userCredential = await createUserWithEmailAndPassword(auth, normalized, password);
  const user = userCredential.user;

  // Set display name & batch info
  const rollNumber = extractRollNumber(normalized);
  await updateProfile(user, { displayName });

  // An unverified account must not receive application access or a profile document.
  try {
    await sendEmailVerification(user);
  } catch (error) {
    const verificationError = new Error(
      'Your account was created, but the verification email could not be sent. Please request a new link before signing in.'
    );
    verificationError.code = 'auth/verification-email-failed';
    verificationError.user = user;
    verificationError.cause = error;
    throw verificationError;
  }

  return user;
}

/**
 * Sign in with an institutional email and password, then load any assigned staff role.
 */
export async function signInUser(email, password) {
  const normalized = normalizeEmail(email);

  if (!isInstitutionalDomain(normalized)) {
    throw new Error('Access is restricted to official Government Engineering College Sreekrishnapuram Palakkad (GECP) accounts (@gecskp.ac.in).');
  }

  if (developmentDemoEnabled && !auth) {
    if (!validateStudentEmail(normalized)) {
      throw new Error('Development demo sign-in is available only for student-format institutional accounts.');
    }

    const roll = extractRollNumber(normalized);
    const batchInfo = getStudentBatchInfo(normalized);
    const studentUser = {
      uid: `dev_student_${roll.toLowerCase()}`,
      email: normalized,
      displayName: `Student ${roll}`,
      rollNumber: roll,
      semester: batchInfo?.semester || null,
      semesterLabel: batchInfo?.label || null,
      batchYear: batchInfo?.batchYear || null,
      role: 'student',
      emailVerified: true
    };
    emitDevelopmentDemoUser(studentUser);
    return studentUser;
  }

  if (!isFirebaseConfigured || !auth) {
    throw new Error(firebaseConfigError || 'Firebase Authentication is unavailable.');
  }

  const userCredential = await signInWithEmailAndPassword(auth, normalized, password);
  return loadVerifiedSessionUser(userCredential.user);
}

/**
 * Refresh the current Firebase user and ID token before trusting email verification.
 */
export async function refreshVerifiedUser(user) {
  if (!user || !auth || auth.currentUser?.uid !== user.uid) {
    throw new Error('The sign-in session is no longer active. Please sign in again.');
  }
  return loadVerifiedSessionUser(user);
}

/**
 * Resend verification email to current user.
 */
export async function resendVerificationEmail(user) {
  if (!user) throw new Error('No active user session.');
  await reload(user);
  if (user.emailVerified) {
    throw new Error('This email is already verified. Return to sign in and continue.');
  }
  await sendEmailVerification(user);
}

/**
 * Send password reset email.
 */
export async function sendPasswordReset(email) {
  const normalized = normalizeEmail(email);
  if (!isValidInstitutionalEmail(normalized)) {
    throw new Error('Please provide a valid @gecskp.ac.in institutional email.');
  }
  if (!isFirebaseConfigured || !auth) {
    throw new Error(firebaseConfigError || 'Firebase Authentication is unavailable.');
  }
  await sendPasswordResetEmail(auth, normalized);
}

/**
 * Sign out user and clear the in-memory development demo session.
 */
export async function signOutUser() {
  if (auth) {
    await signOut(auth);
  }
  if (developmentDemoEnabled) emitDevelopmentDemoUser(null);
}

/**
 * Only publish a Firebase session after refreshing and verifying its email claim.
 */
export function onAuthChange(callback, onError) {
  if (developmentDemoEnabled && !auth) {
    developmentDemoListeners.add(callback);
    callback(developmentDemoUser);
    return () => developmentDemoListeners.delete(callback);
  }

  if (!auth) {
    callback(null);
    if (onError) onError(new Error(firebaseConfigError || 'Firebase Authentication is unavailable.'));
    return () => {};
  }

  let generation = 0;
  const unsub = onAuthStateChanged(auth, async (user) => {
    const currentGeneration = ++generation;
    if (!user) {
      callback(null);
      return;
    }

    try {
      const sessionUser = await loadVerifiedSessionUser(user);
      if (currentGeneration === generation) callback(sessionUser);
    } catch (error) {
      if (currentGeneration !== generation) return;
      callback(null);
      if (error.code === 'auth/email-not-verified') {
        if (onError) onError(error);
      } else {
        console.error('Unable to validate Firebase authentication state.', error);
        if (onError) onError(error);
      }
    }
  });

  return () => {
    generation += 1;
    unsub();
  };
}
