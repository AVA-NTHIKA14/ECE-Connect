// ECE Connect — Cloud Firestore Persistence, Real-time Subscriptions & Offline/Demo Resiliency
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  getDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  increment,
  runTransaction,
  writeBatch
} from 'firebase/firestore';
import { auth, db, firebaseConfigError, isFirebaseConfigured } from './firebase.js';
import { isRepresentativeUser } from './auth.js';
import { sanitizeTitle, sanitizeMultiline, sanitizeRoomOrCode } from '../utils/security.js';

function verifyRepresentative(currentUser) {
  if (!isRepresentativeUser(currentUser)) {
    throw new Error('Access denied: only authorized department staff can perform this operation.');
  }
}

function getPublicStaffLabel(currentUser) {
  return currentUser?.role === 'administrator'
    ? 'ECE Department Administrator'
    : 'ECE Department Representative';
}

// Local storage keys for offline/demo/fallback mode
const STORAGE_PUBLIC_ISSUES = 'ece_connect_public_issues_v1';
const STORAGE_PRIVATE_GRIEVANCES = 'ece_connect_private_grievances_v1';
const STORAGE_VOTES = 'ece_connect_user_votes_v1';
const developmentDemoEnabled = import.meta.env?.DEV === true && !isFirebaseConfigured;

// Reactive internal pub-sub listeners for real-time local updates
const changeListeners = new Set();

export function addChangeListener(cb) {
  changeListeners.add(cb);
  return () => {
    changeListeners.delete(cb);
  };
}

function broadcastChange(type = 'all') {
  changeListeners.forEach((cb) => {
    try {
      cb(type);
    } catch (_) {}
  });
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('ece_connect_data_sync', { detail: { type } }));
    } catch (_) {}
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_PUBLIC_ISSUES || e.key === STORAGE_PRIVATE_GRIEVANCES) {
      broadcastChange(e.key);
    }
  });
}

function getLocal(key, defaultVal = []) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) {
      return defaultVal;
    }
    return JSON.parse(raw);
  } catch {
    return defaultVal;
  }
}

function setLocal(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
    broadcastChange(key);
  } catch (_) {}
}

function getPrivateGrievancesLocal() {
  if (!developmentDemoEnabled) return [];
  return getLocal(STORAGE_PRIVATE_GRIEVANCES, []);
}

function setPrivateGrievancesLocal(grievances) {
  if (!developmentDemoEnabled) return;
  setLocal(STORAGE_PRIVATE_GRIEVANCES, grievances);
}

if (!developmentDemoEnabled && typeof window !== 'undefined') {
  try {
    window.localStorage.removeItem(STORAGE_PRIVATE_GRIEVANCES);
  } catch (error) {
    console.error('Unable to clear the legacy confidential grievance cache.', error);
  }
}

function containsEmailAddress(value) {
  return typeof value === 'string' && value.includes('@');
}

function redactPublicCommentPII(comment) {
  const safeComment = { ...comment };
  delete safeComment.authorEmail;
  if (containsEmailAddress(safeComment.authorName)) {
    safeComment.authorName = 'ECE Student';
  }
  return safeComment;
}

function redactPublicIssuePII(issue) {
  const safeIssue = { ...issue };
  delete safeIssue.authorEmail;
  if (containsEmailAddress(safeIssue.studentName)) {
    safeIssue.studentName = safeIssue.hideIdentity ? 'ECE Student (Anonymous)' : 'ECE Student';
  }
  if (containsEmailAddress(safeIssue.closedBy)) {
    safeIssue.closedBy = 'ECE Department Staff';
  }
  if (Array.isArray(safeIssue.statusHistory)) {
    safeIssue.statusHistory = safeIssue.statusHistory.map((entry) => {
      if (!entry || typeof entry !== 'object' || !containsEmailAddress(entry.updatedBy)) return entry;
      return { ...entry, updatedBy: 'ECE Department Staff' };
    });
  }
  if (Array.isArray(safeIssue.comments)) {
    safeIssue.comments = safeIssue.comments.map(redactPublicCommentPII);
  }
  return safeIssue;
}

if (typeof window !== 'undefined') {
  const cachedIssues = getLocal(STORAGE_PUBLIC_ISSUES, null);
  if (Array.isArray(cachedIssues)) {
    try {
      window.localStorage.setItem(
        STORAGE_PUBLIC_ISSUES,
        JSON.stringify(cachedIssues.map(redactPublicIssuePII))
      );
    } catch (error) {
      console.error('Unable to redact the legacy public issue cache.', error);
    }
  }
}

/**
 * Reconciles remote Firestore snapshot issues with local cache.
 * Preserves local status overrides (e.g. stage updates, closures, local issues).
 */
function mergePublicIssues(firestoreIssues = []) {
  const localIssues = getLocal(STORAGE_PUBLIC_ISSUES, []).map(redactPublicIssuePII);
  const map = new Map();

  firestoreIssues.forEach((item) => {
    const safeItem = redactPublicIssuePII(item);
    map.set(safeItem.id, safeItem);
  });

  localIssues.forEach((localItem) => {
    const existing = map.get(localItem.id);
    if (!existing) {
      map.set(localItem.id, localItem);
    } else {
      const localTime = new Date(localItem.updatedAt || localItem.createdAt || 0).getTime();
      const serverTime = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
      // Keep local version if modified recently or if closed locally
      if (localTime >= serverTime || (localItem.isClosed && !existing.isClosed)) {
        map.set(localItem.id, { ...existing, ...localItem });
      }
    }
  });

  const merged = Array.from(map.values());
  try {
    localStorage.setItem(STORAGE_PUBLIC_ISSUES, JSON.stringify(merged));
  } catch (_) {}
  return merged;
}

/**
 * Reconciles remote Firestore snapshot grievances with local cache.
 */
function mergePrivateGrievances(firestoreGrievances = []) {
  const localGrievances = getPrivateGrievancesLocal();
  const map = new Map();

  firestoreGrievances.forEach((item) => {
    map.set(item.id, item);
  });

  localGrievances.forEach((localItem) => {
    const existing = map.get(localItem.id);
    if (!existing) {
      map.set(localItem.id, localItem);
    } else {
      const localTime = new Date(localItem.updatedAt || localItem.createdAt || 0).getTime();
      const serverTime = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
      if (localTime >= serverTime || (localItem.isClosed && !existing.isClosed)) {
        map.set(localItem.id, { ...existing, ...localItem });
      }
    }
  });

  const merged = Array.from(map.values());
  setPrivateGrievancesLocal(merged);
  return merged;
}

// -------------------------------------------------------------
// PUBLIC COMMUNITY WALL ISSUES
// -------------------------------------------------------------

/**
 * Subscribe to active public issues (isClosed === false).
 */
export function subscribeActivePublicIssues(onData, onError) {
  let lastServerIssues = [];

  const emit = () => {
    const merged = mergePublicIssues(lastServerIssues);
    const active = merged
      .filter((i) => !i.isClosed)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    onData(active);
  };

  // Immediate initial load
  emit();
  const unlistenLocal = addChangeListener(() => emit());

  if (!isFirebaseConfigured || !db) {
    return () => unlistenLocal();
  }

  try {
    const q = query(
      collection(db, 'public_issues'),
      where('isClosed', '==', false)
    );

    const unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        lastServerIssues = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data()
        }));
        emit();
      },
      (error) => {
        emit();
        if (onError) onError(error);
      }
    );

    return () => {
      unlistenLocal();
      unsubFirestore();
    };
  } catch (err) {
    emit();
    if (onError) onError(err);
    return () => unlistenLocal();
  }
}

/**
 * Subscribe to resolved/archived public issues (isClosed === true).
 */
export function subscribeArchivedIssues(onData, onError) {
  let lastServerIssues = [];

  const emit = () => {
    const merged = mergePublicIssues(lastServerIssues);
    const archived = merged
      .filter((i) => i.isClosed)
      .sort((a, b) => new Date(b.closedAt || b.createdAt || 0) - new Date(a.closedAt || a.createdAt || 0));
    onData(archived);
  };

  emit();
  const unlistenLocal = addChangeListener(() => emit());

  if (!isFirebaseConfigured || !db) {
    return () => unlistenLocal();
  }

  try {
    const q = query(
      collection(db, 'public_issues'),
      where('isClosed', '==', true)
    );

    const unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        lastServerIssues = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data()
        }));
        emit();
      },
      (error) => {
        emit();
        if (onError) onError(error);
      }
    );

    return () => {
      unlistenLocal();
      unsubFirestore();
    };
  } catch (err) {
    emit();
    if (onError) onError(err);
    return () => unlistenLocal();
  }
}

/**
 * Subscribe to all public issues (both active and closed) for representative triage.
 */
export function subscribeAllPublicIssues(onData, onError) {
  let lastServerIssues = [];

  const emit = () => {
    const merged = mergePublicIssues(lastServerIssues);
    const sorted = merged.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    onData(sorted);
  };

  emit();
  const unlistenLocal = addChangeListener(() => emit());

  if (!isFirebaseConfigured || !db) {
    return () => unlistenLocal();
  }

  try {
    const q = query(collection(db, 'public_issues'));

    const unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        lastServerIssues = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data()
        }));
        emit();
      },
      (error) => {
        emit();
        if (onError) onError(error);
      }
    );

    return () => {
      unlistenLocal();
      unsubFirestore();
    };
  } catch (err) {
    emit();
    if (onError) onError(err);
    return () => unlistenLocal();
  }
}

/**
 * Create a new public department issue.
 */
export async function createPublicIssue(data, currentUser) {
  if (!currentUser) throw new Error('Authentication required to raise a complaint.');

  const now = new Date().toISOString();
  const isAnonymous = Boolean(data.hideIdentity);
  const submittedName = currentUser.displayName || currentUser.rollNumber || 'ECE Student';
  const studentName = isAnonymous
    ? 'ECE Student (Anonymous)'
    : (containsEmailAddress(submittedName) ? 'ECE Student' : submittedName);

  const cleanTitle = sanitizeTitle(data.title);
  const cleanDescription = sanitizeMultiline(data.description);
  if (!cleanTitle || !cleanDescription) {
    throw new Error('Please provide a valid title and problem description.');
  }

  const issuePayload = {
    title: cleanTitle,
    description: cleanDescription,
    category: data.category || 'lab',
    lab: sanitizeRoomOrCode(data.lab || 'ECE Department Facility'),
    equipmentCode: sanitizeRoomOrCode(data.equipmentCode || 'GENERAL-ASSET').toUpperCase(),
    urgency: data.urgency || 'normal',
    stage: 'reported',
    isClosed: false,
    upvotesCount: 1, // Author automatically supports their own submission
    commentsCount: 0,
    authorUid: currentUser.uid,
    studentName,
    hideIdentity: isAnonymous,
    createdAt: now,
    updatedAt: now,
    assignedRep: 'ece.rep@gecskp.ac.in',
    resolutionNotes: null,
    targetFixDate: null,
    statusHistory: [
      {
        stage: 'reported',
        note: 'Issue officially submitted to the ECE Department Community Wall.',
        updatedBy: isAnonymous
          ? 'Anonymous Student'
          : (containsEmailAddress(currentUser.rollNumber) ? 'ECE Student' : (currentUser.rollNumber || 'ECE Student')),
        updatedAt: now
      }
    ]
  };

  const localId = `PUB-${Date.now().toString(36).toUpperCase()}`;
  const localIssue = { id: localId, ...issuePayload };

  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    if (!developmentDemoEnabled) {
      throw new Error('Firebase is unavailable; the issue was not submitted.');
    }

    const all = getLocal(STORAGE_PUBLIC_ISSUES, []);
    setLocal(STORAGE_PUBLIC_ISSUES, [localIssue, ...all]);
    const userVotes = getLocal(STORAGE_VOTES, {});
    userVotes[`${localId}_${currentUser.uid}`] = true;
    setLocal(STORAGE_VOTES, userVotes);
    return localIssue;
  }

  const issueRef = doc(collection(db, 'public_issues'));
  const voteRef = doc(db, 'public_issues', issueRef.id, 'votes', currentUser.uid);
  const batch = writeBatch(db);
  batch.set(issueRef, issuePayload);
  batch.set(voteRef, { uid: currentUser.uid, votedAt: now });
  await batch.commit();

  const savedIssue = { id: issueRef.id, ...issuePayload };
  const all = getLocal(STORAGE_PUBLIC_ISSUES, []);
  setLocal(STORAGE_PUBLIC_ISSUES, [savedIssue, ...all]);
  const userVotes = getLocal(STORAGE_VOTES, {});
  userVotes[`${issueRef.id}_${currentUser.uid}`] = true;
  setLocal(STORAGE_VOTES, userVotes);
  return savedIssue;
}

/**
 * Toggle +1 Affects Me vote for an issue.
 * Strictly permits 1 active vote per student.
 */
export async function toggleUpvote(issueId, currentUser) {
  if (!currentUser) throw new Error('Please sign in to indicate that this issue affects you.');

  const userVotes = getLocal(STORAGE_VOTES, {});
  const key = `${issueId}_${currentUser.uid}`;
  const hasVoted = Boolean(userVotes[key]);
  const all = getLocal(STORAGE_PUBLIC_ISSUES, []);

  let newCount = 0;
  const updated = all.map((issue) => {
    if (issue.id === issueId) {
      newCount = hasVoted ? Math.max(0, (issue.upvotesCount || 1) - 1) : (issue.upvotesCount || 0) + 1;
      return { ...issue, upvotesCount: newCount };
    }
    return issue;
  });

  if (hasVoted) {
    delete userVotes[key];
  } else {
    userVotes[key] = true;
  }
  setLocal(STORAGE_PUBLIC_ISSUES, updated);
  setLocal(STORAGE_VOTES, userVotes);

  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    return { hasVoted: !hasVoted, count: newCount };
  }

  // Attempt real Firestore transaction if authenticated in Firebase Auth
  try {
    const voteDocRef = doc(db, 'public_issues', issueId, 'votes', currentUser.uid);
    const issueDocRef = doc(db, 'public_issues', issueId);

    return await runTransaction(db, async (transaction) => {
      const voteSnap = await transaction.get(voteDocRef);
      const issueSnap = await transaction.get(issueDocRef);

      if (!issueSnap.exists()) {
        return { hasVoted: !hasVoted, count: newCount };
      }

      const currentCount = issueSnap.data().upvotesCount || 0;

      if (voteSnap.exists()) {
        transaction.delete(voteDocRef);
        transaction.update(issueDocRef, {
          upvotesCount: Math.max(0, currentCount - 1),
          updatedAt: new Date().toISOString()
        });
        return { hasVoted: false, count: Math.max(0, currentCount - 1) };
      } else {
        transaction.set(voteDocRef, {
          uid: currentUser.uid,
          votedAt: new Date().toISOString()
        });
        transaction.update(issueDocRef, {
          upvotesCount: currentCount + 1,
          updatedAt: new Date().toISOString()
        });
        return { hasVoted: true, count: currentCount + 1 };
      }
    });
  } catch (_) {
    return { hasVoted: !hasVoted, count: newCount };
  }
}

/**
 * Check if the current user has upvoted a specific issue.
 */
export async function checkUserVote(issueId, currentUser) {
  if (!currentUser) return false;

  const userVotes = getLocal(STORAGE_VOTES, {});
  const localVoted = Boolean(userVotes[`${issueId}_${currentUser.uid}`]);

  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    return localVoted;
  }

  try {
    const voteSnap = await getDoc(doc(db, 'public_issues', issueId, 'votes', currentUser.uid));
    return voteSnap.exists() || localVoted;
  } catch (_) {
    return localVoted;
  }
}

/**
 * Add a comment or community observation to a public issue.
 */
export async function addPublicComment(issueId, text, currentUser) {
  if (!currentUser) throw new Error('Authentication required to post an observation.');
  const cleanText = sanitizeMultiline(text, 1000);
  if (!cleanText) throw new Error('Comment cannot be empty.');

  const now = new Date().toISOString();
  const submittedName = currentUser.displayName || currentUser.rollNumber || 'ECE Student';
  const commentPayload = {
    id: `c-${Date.now()}`,
    text: cleanText,
    authorUid: currentUser.uid,
    authorName: containsEmailAddress(submittedName) ? 'ECE Student' : submittedName,
    createdAt: now
  };

  const all = getLocal(STORAGE_PUBLIC_ISSUES, []);
  const updated = all.map((issue) => {
    if (issue.id === issueId) {
      const comments = issue.comments || [];
      return {
        ...issue,
        commentsCount: (issue.commentsCount || comments.length) + 1,
        comments: [...comments, commentPayload]
      };
    }
    return issue;
  });
  setLocal(STORAGE_PUBLIC_ISSUES, updated);

  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    return commentPayload;
  }

  try {
    const commentRef = await addDoc(collection(db, 'public_issues', issueId, 'comments'), commentPayload);
    try {
      await updateDoc(doc(db, 'public_issues', issueId), {
        commentsCount: increment(1),
        updatedAt: now
      });
    } catch (_) {}
    return { id: commentRef.id, ...commentPayload };
  } catch (_) {
    return commentPayload;
  }
}

/**
 * Subscribe to comments for a specific issue.
 */
export function subscribeComments(issueId, onData) {
  const emitLocal = () => {
    const all = getLocal(STORAGE_PUBLIC_ISSUES, []);
    const issue = all.find((i) => i.id === issueId);
    onData((issue?.comments || []).map(redactPublicCommentPII));
  };

  emitLocal();
  const unlistenLocal = addChangeListener(() => emitLocal());

  if (!isFirebaseConfigured || !db) {
    return () => unlistenLocal();
  }

  try {
    const q = query(
      collection(db, 'public_issues', issueId, 'comments'),
      orderBy('createdAt', 'asc')
    );

    const unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        const comments = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data()
        })).map(redactPublicCommentPII);
        if (comments.length > 0) {
          onData(comments);
        } else {
          emitLocal();
        }
      },
      (err) => {
        emitLocal();
      }
    );

    return () => {
      unlistenLocal();
      unsubFirestore();
    };
  } catch (err) {
    emitLocal();
    return () => unlistenLocal();
  }
}

// -------------------------------------------------------------
// REPRESENTATIVE TRIAGE, STATUS UPDATES & CLOSURE
// -------------------------------------------------------------

/**
 * Update issue lifecycle stage (Reported -> Acknowledged -> In Progress -> Resolved).
 */
export async function updateIssueStage(issueId, newStage, note, targetFixDate, currentUser) {
  verifyRepresentative(currentUser);

  const cleanNote = note ? sanitizeMultiline(note, 1500) : '';
  const now = new Date().toISOString();
  const historyEntry = {
    stage: newStage,
    note: cleanNote || `Status updated to ${newStage.replace('_', ' ')}.`,
    updatedBy: getPublicStaffLabel(currentUser),
    updatedAt: now
  };

  // Always update local cache immediately
  const all = getLocal(STORAGE_PUBLIC_ISSUES, []);
  let found = false;
  const updated = all.map((issue) => {
    if (issue.id === issueId) {
      found = true;
      return {
        ...issue,
        stage: newStage,
        resolutionNotes: cleanNote || issue.resolutionNotes,
        targetFixDate: targetFixDate || issue.targetFixDate,
        updatedAt: now,
        statusHistory: [...(issue.statusHistory || []), historyEntry]
      };
    }
    return issue;
  });

  if (!found) {
    updated.unshift({
      id: issueId,
      stage: newStage,
      resolutionNotes: cleanNote || '',
      targetFixDate: targetFixDate || null,
      updatedAt: now,
      statusHistory: [historyEntry]
    });
  }

  setLocal(STORAGE_PUBLIC_ISSUES, updated);

  // Attempt Firestore sync safely
  if (isFirebaseConfigured && db) {
    try {
      const issueDocRef = doc(db, 'public_issues', issueId);
      const snap = await getDoc(issueDocRef);
      if (snap.exists()) {
        const existingHistory = snap.data().statusHistory || [];
        await updateDoc(issueDocRef, {
          stage: newStage,
          resolutionNotes: cleanNote || snap.data().resolutionNotes || '',
          targetFixDate: targetFixDate || snap.data().targetFixDate || null,
          updatedAt: now,
          statusHistory: [...existingHistory, historyEntry]
        });
      }
    } catch (_) {
      // Fails gracefully without throwing into UI modal
    }
  }
}

/**
 * Close issue with official CLOSED stamp/token and move to archive.
 * Requires resolution notes.
 */
export async function closeIssueWithToken(issueId, resolutionNotes, currentUser) {
  verifyRepresentative(currentUser);

  const cleanNotes = sanitizeMultiline(resolutionNotes, 1500);
  if (!cleanNotes) {
    throw new Error('Resolution log notes are mandatory before an issue can be formally closed.');
  }

  const now = new Date().toISOString();
  const historyEntry = {
    stage: 'closed',
    note: `[OFFICIALLY CLOSED] ${cleanNotes}`.slice(0, 1500),
    updatedBy: getPublicStaffLabel(currentUser),
    updatedAt: now
  };

  // Always update local cache immediately
  const all = getLocal(STORAGE_PUBLIC_ISSUES, []);
  let found = false;
  const updated = all.map((issue) => {
    if (issue.id === issueId) {
      found = true;
      return {
        ...issue,
        stage: 'closed',
        isClosed: true,
        closedAt: now,
        closedBy: getPublicStaffLabel(currentUser),
        resolutionNotes: cleanNotes,
        updatedAt: now,
        statusHistory: [...(issue.statusHistory || []), historyEntry]
      };
    }
    return issue;
  });

  if (!found) {
    updated.unshift({
      id: issueId,
      stage: 'closed',
      isClosed: true,
      closedAt: now,
      closedBy: getPublicStaffLabel(currentUser),
      resolutionNotes: cleanNotes,
      updatedAt: now,
      statusHistory: [historyEntry]
    });
  }

  setLocal(STORAGE_PUBLIC_ISSUES, updated);

  // Attempt Firestore sync safely
  if (isFirebaseConfigured && db) {
    try {
      const issueDocRef = doc(db, 'public_issues', issueId);
      const snap = await getDoc(issueDocRef);
      if (snap.exists()) {
        const existingHistory = snap.data().statusHistory || [];
        await updateDoc(issueDocRef, {
          stage: 'closed',
          isClosed: true,
          closedAt: now,
          closedBy: getPublicStaffLabel(currentUser),
          resolutionNotes: cleanNotes,
          updatedAt: now,
          statusHistory: [...existingHistory, historyEntry]
        });
      }
    } catch (_) {
      // Fails gracefully without throwing into UI modal
    }
  }
}

// -------------------------------------------------------------
// PRIVATE GRIEVANCES (CONFIDENTIAL VAULT)
// -------------------------------------------------------------

/**
 * Subscribe to confidential grievances accessible to currentUser.
 * Complainant owners see their own; representatives see all.
 */
export function subscribeUserGrievances(currentUser, onData, onError) {
  if (!currentUser) {
    onData([]);
    return () => {};
  }

  const isRep = isRepresentativeUser(currentUser);
  let lastServerGrievances = [];
  const emitLocal = () => {
    const merged = mergePrivateGrievances(lastServerGrievances);
    const filtered = isRep
      ? merged
      : merged.filter(
          (g) => g.authorUid === currentUser.uid || g.authorEmail?.toLowerCase() === currentUser.email?.toLowerCase()
        );
    const sorted = filtered.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    onData(sorted);
  };

  if (!isFirebaseConfigured || !db) {
    if (developmentDemoEnabled) {
      emitLocal();
      const unlistenLocal = addChangeListener(() => emitLocal());
      return () => unlistenLocal();
    }

    onData([]);
    if (onError) {
      onError(new Error(firebaseConfigError || 'Firebase is unavailable; confidential records cannot be loaded.'));
    }
    return () => {};
  }

  try {
    let q;
    if (isRep) {
      q = query(collection(db, 'private_grievances'));
    } else {
      q = query(
        collection(db, 'private_grievances'),
        where('authorUid', '==', currentUser.uid)
      );
    }

    const unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        const serverGrievances = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data()
        }));
        const sorted = serverGrievances.sort(
          (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
        );
        onData(sorted);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
      }
    );

    return () => {
      unsubFirestore();
    };
  } catch (err) {
    onData([]);
    if (onError) onError(err);
    return () => {};
  }
}

/**
 * Create a new confidential private grievance.
 */
export async function createPrivateGrievance(data, currentUser) {
  if (!currentUser) throw new Error('Please sign in to submit a confidential grievance.');

  const cleanTitle = sanitizeTitle(data.title);
  const cleanMessage = sanitizeMultiline(data.initialMessage);
  if (!cleanTitle || !cleanMessage) {
    throw new Error('Please complete the title and message fields.');
  }

  const now = new Date().toISOString();
  const isAnonymous = Boolean(data.isAnonymous);
  const studentName = isAnonymous ? 'Anonymous Student' : (currentUser.displayName || currentUser.rollNumber || 'Student');
  const subjectRoll = isAnonymous ? 'CONFIDENTIAL' : (currentUser.rollNumber || 'STUDENT');

  const grievancePayload = {
    title: cleanTitle,
    category: data.category || 'welfare',
    urgency: data.urgency || 'normal',
    isAnonymous,
    status: 'active',
    stage: 'reported',
    isClosed: false,
    authorUid: currentUser.uid,
    authorEmail: isAnonymous ? 'anonymous@confidential.gecskp' : currentUser.email,
    realAuthorEmail: currentUser.email,
    authorName: studentName,
    subjectRoll,
    semester: isAnonymous ? null : (currentUser.semester || null),
    createdAt: now,
    updatedAt: now,
    assignedRep: 'ece.rep@gecskp.ac.in',
    resolutionNotes: null,
    messagesCount: 1,
    statusHistory: [
      {
        stage: 'reported',
        note: isAnonymous
          ? 'Confidential grievance submitted anonymously.'
          : `Confidential grievance submitted by ${studentName} (${currentUser.rollNumber || ''}).`,
        updatedBy: isAnonymous ? 'Anonymous Student' : (currentUser.rollNumber || currentUser.email),
        updatedAt: now
      }
    ]
  };

  const initialMessage = {
    senderUid: currentUser.uid,
    senderRole: 'student',
    senderLabel: isAnonymous ? 'Anonymous Student (Vault Owner)' : `${studentName} (${currentUser.rollNumber || 'Student'})`,
    content: cleanMessage,
    attachments: data.attachments || [],
    createdAt: now
  };

  const localId = `VAULT-${Date.now().toString(36).toUpperCase()}`;
  const localGrievance = {
    id: localId,
    ...grievancePayload,
    messages: [{ id: `msg-${Date.now()}`, ...initialMessage }]
  };

  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    if (!developmentDemoEnabled) {
      throw new Error('Firebase is unavailable; the confidential grievance was not submitted.');
    }

    const allLocal = getPrivateGrievancesLocal();
    setPrivateGrievancesLocal([localGrievance, ...allLocal]);
    return localGrievance;
  }

  const grievanceRef = doc(collection(db, 'private_grievances'));
  const messageRef = doc(collection(db, 'private_grievances', grievanceRef.id, 'messages'));
  const batch = writeBatch(db);
  batch.set(grievanceRef, grievancePayload);
  batch.set(messageRef, initialMessage);
  await batch.commit();

  const savedGrievance = {
    id: grievanceRef.id,
    ...grievancePayload,
    messages: [{ id: messageRef.id, ...initialMessage }]
  };
  return savedGrievance;
}

/**
 * Subscribe to messages in a confidential grievance.
 */
export function subscribeGrievanceMessages(grievanceId, onData, onError) {
  const emitLocal = () => {
    const all = getPrivateGrievancesLocal();
    const g = all.find((item) => item.id === grievanceId);
    onData(g?.messages || []);
  };

  if (!isFirebaseConfigured || !db) {
    if (developmentDemoEnabled) {
      emitLocal();
      const unlistenLocal = addChangeListener(() => emitLocal());
      return () => unlistenLocal();
    }

    onData([]);
    if (onError) {
      onError(new Error(firebaseConfigError || 'Firebase is unavailable; confidential messages cannot be loaded.'));
    }
    return () => {};
  }

  try {
    const q = query(
      collection(db, 'private_grievances', grievanceId, 'messages'),
      orderBy('createdAt', 'asc')
    );

    const unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        const messages = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data()
        }));
        onData(messages);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
      }
    );

    return () => unsubFirestore();
  } catch (err) {
    onData([]);
    if (onError) onError(err);
    return () => {};
  }
}

/**
 * Send reply message in a confidential grievance thread.
 */
export async function sendGrievanceMessage(
  grievanceId,
  content,
  currentUser,
  attachments = [],
  isAnonymousGrievance = false
) {
  if (!currentUser) throw new Error('Authentication required to send message.');
  const cleanContent = sanitizeMultiline(content, 2000);
  if (!cleanContent) throw new Error('Message cannot be empty.');

  const isRep = isRepresentativeUser(currentUser);
  const isAdministrator = currentUser.role === 'administrator';
  const now = new Date().toISOString();

  const localGrievances = developmentDemoEnabled ? getPrivateGrievancesLocal() : [];
  const currentG = localGrievances.find((g) => g.id === grievanceId);
  const isAnonGrievance = isAnonymousGrievance || currentG?.isAnonymous === true;

  const senderLabel = isRep
    ? (isAdministrator ? 'ECE Department Administrator' : 'ECE Association Representative')
    : (isAnonGrievance ? 'Anonymous Student (Vault Owner)' : `${currentUser.displayName || currentUser.rollNumber} (Student)`);

  const msgPayload = {
    senderUid: currentUser.uid,
    senderRole: isRep ? 'rep' : 'student',
    senderLabel,
    content: cleanContent,
    attachments: attachments || [],
    createdAt: now
  };

  if (developmentDemoEnabled) {
    const updated = localGrievances.map((g) => {
      if (g.id === grievanceId) {
        const msgs = g.messages || [];
        return {
          ...g,
          updatedAt: now,
          messagesCount: (g.messagesCount || msgs.length) + 1,
          messages: [...msgs, { id: `msg-${Date.now()}`, ...msgPayload }]
        };
      }
      return g;
    });
    setPrivateGrievancesLocal(updated);
    return;
  }

  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    throw new Error('Firebase is unavailable; the message was not sent.');
  }

  await addDoc(collection(db, 'private_grievances', grievanceId, 'messages'), msgPayload);
  await updateDoc(doc(db, 'private_grievances', grievanceId), {
    updatedAt: now,
    messagesCount: increment(1)
  });
}

/**
 * Update private grievance lifecycle stage (Reported -> Acknowledged -> In Progress -> Resolved).
 */
export async function updatePrivateGrievanceStage(grievanceId, newStage, note, targetFixDate, currentUser) {
  verifyRepresentative(currentUser);

  const cleanNote = note ? sanitizeMultiline(note, 1500) : '';
  const now = new Date().toISOString();
  const historyEntry = {
    stage: newStage,
    note: cleanNote || `Status updated to ${newStage.replace('_', ' ')}.`,
    updatedBy: currentUser.email,
    updatedAt: now
  };

  if (developmentDemoEnabled) {
    const all = getPrivateGrievancesLocal();
    const updated = all.map((g) => g.id === grievanceId ? {
      ...g,
      stage: newStage,
      status: newStage,
      resolutionNotes: cleanNote || g.resolutionNotes,
      targetFixDate: targetFixDate || g.targetFixDate,
      updatedAt: now,
      statusHistory: [...(g.statusHistory || []), historyEntry]
    } : g);
    setPrivateGrievancesLocal(updated);
    return;
  }

  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    throw new Error('Firebase is unavailable; the confidential grievance was not updated.');
  }

  const gDocRef = doc(db, 'private_grievances', grievanceId);
  const snap = await getDoc(gDocRef);
  if (!snap.exists()) throw new Error('Private grievance not found.');
  const existing = snap.data();
  await updateDoc(gDocRef, {
    stage: newStage,
    status: newStage,
    resolutionNotes: cleanNote || existing.resolutionNotes || '',
    targetFixDate: targetFixDate || existing.targetFixDate || null,
    updatedAt: now,
    statusHistory: [...(existing.statusHistory || []), historyEntry]
  });
}

/**
 * Close a private grievance with official CLOSED token stamp.
 */
export async function closePrivateGrievanceWithToken(grievanceId, resolutionNotes, currentUser) {
  verifyRepresentative(currentUser);

  const cleanNotes = sanitizeMultiline(resolutionNotes, 1500);
  if (!cleanNotes) {
    throw new Error('Resolution log notes are mandatory before a ticket can be closed.');
  }

  const now = new Date().toISOString();
  const historyEntry = {
    stage: 'closed',
    note: `[OFFICIALLY CLOSED] ${cleanNotes}`,
    updatedBy: currentUser.email,
    updatedAt: now
  };

  if (developmentDemoEnabled) {
    const all = getPrivateGrievancesLocal();
    const updated = all.map((g) => g.id === grievanceId ? {
      ...g,
      stage: 'closed',
      status: 'closed',
      isClosed: true,
      closedAt: now,
      closedBy: currentUser.email,
      resolutionNotes: cleanNotes,
      updatedAt: now,
      statusHistory: [...(g.statusHistory || []), historyEntry]
    } : g);
    setPrivateGrievancesLocal(updated);
    return;
  }

  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    throw new Error('Firebase is unavailable; the confidential grievance was not closed.');
  }

  const gDocRef = doc(db, 'private_grievances', grievanceId);
  const snap = await getDoc(gDocRef);
  if (!snap.exists()) throw new Error('Private grievance not found.');
  const existing = snap.data();
  await updateDoc(gDocRef, {
    stage: 'closed',
    status: 'closed',
    isClosed: true,
    closedAt: now,
    closedBy: currentUser.email,
    resolutionNotes: cleanNotes,
    updatedAt: now,
    statusHistory: [...(existing.statusHistory || []), historyEntry]
  });
}

/**
 * Publish / Mark a private grievance to "View Public" (create a public community wall issue).
 * Strictly preserves student anonymity if isAnonymous is true.
 */
export async function publishPrivateGrievanceToPublic(grievanceId, publishData, currentUser) {
  verifyRepresentative(currentUser);

  const now = new Date().toISOString();
  const allPrivate = developmentDemoEnabled ? getPrivateGrievancesLocal() : [];
  let sourceGrievance = developmentDemoEnabled
    ? allPrivate.find((g) => g.id === grievanceId)
    : null;

  if (!developmentDemoEnabled) {
    if (!isFirebaseConfigured || !db || !auth?.currentUser) {
      throw new Error('Firebase is unavailable; the confidential grievance was not published.');
    }
    const snap = await getDoc(doc(db, 'private_grievances', grievanceId));
    if (snap.exists()) sourceGrievance = { id: snap.id, ...snap.data() };
  }

  if (!sourceGrievance) throw new Error('Private grievance not found.');

  const isAnon = Boolean(sourceGrievance.isAnonymous || publishData.forceAnonymous);
  const sourceName = sourceGrievance.authorName || 'ECE Student';
  const studentName = isAnon
    ? 'ECE Student (Anonymous)'
    : (containsEmailAddress(sourceName) ? 'ECE Student' : sourceName);

  const cleanTitle = sanitizeTitle(publishData.title || sourceGrievance.title);
  const cleanDesc = sanitizeMultiline(publishData.description || sourceGrievance.title);
  const cleanLab = sanitizeRoomOrCode(publishData.lab || 'ECE Department Facility');

  const publicPayload = {
    title: cleanTitle,
    description: cleanDesc,
    category: publishData.category || (sourceGrievance.category === 'academics' ? 'academics' : 'facility'),
    lab: cleanLab,
    equipmentCode: 'GENERAL-ASSET',
    urgency: sourceGrievance.urgency || 'normal',
    stage: sourceGrievance.stage || 'in_progress',
    isClosed: Boolean(sourceGrievance.isClosed),
    upvotesCount: 1,
    commentsCount: 0,
    authorUid: sourceGrievance.authorUid || currentUser.uid,
    studentName,
    hideIdentity: isAnon,
    originGrievanceId: grievanceId,
    createdAt: now,
    updatedAt: now,
    assignedRep: 'ece.rep@gecskp.ac.in',
    resolutionNotes: sourceGrievance.resolutionNotes || null,
    targetFixDate: sourceGrievance.targetFixDate || null,
    statusHistory: [
      {
        stage: sourceGrievance.stage || 'in_progress',
        note: `Transferred to Public Community Wall by Department Representative for transparent resolution.`,
        updatedBy: getPublicStaffLabel(currentUser),
        updatedAt: now
      }
    ]
  };

  const auditNote = {
    stage: sourceGrievance.stage || 'in_progress',
    note: `Published to Public Community Wall by ECE Representative.`,
    updatedBy: currentUser.email,
    updatedAt: now
  };

  if (developmentDemoEnabled) {
    const localPubId = `PUB-${Date.now().toString(36).toUpperCase()}`;
    const localPubIssue = { id: localPubId, ...publicPayload };
    const allPub = getLocal(STORAGE_PUBLIC_ISSUES, []);
    setLocal(STORAGE_PUBLIC_ISSUES, [localPubIssue, ...allPub]);
    const updatedPrivate = allPrivate.map((g) => g.id === grievanceId ? {
      ...g,
      isPubliclyViewable: true,
      publicIssueId: localPubId,
      updatedAt: now,
      statusHistory: [...(g.statusHistory || []), auditNote]
    } : g);
    setPrivateGrievancesLocal(updatedPrivate);
    return localPubIssue;
  }

  const pubDocRef = doc(collection(db, 'public_issues'));
  const batch = writeBatch(db);
  batch.set(pubDocRef, publicPayload);
  batch.update(doc(db, 'private_grievances', grievanceId), {
    isPubliclyViewable: true,
    publicIssueId: pubDocRef.id,
    updatedAt: now,
    statusHistory: [...(sourceGrievance.statusHistory || []), auditNote]
  });
  await batch.commit();
  const savedIssue = { id: pubDocRef.id, ...publicPayload };
  const allPub = getLocal(STORAGE_PUBLIC_ISSUES, []);
  setLocal(STORAGE_PUBLIC_ISSUES, [savedIssue, ...allPub]);
  return savedIssue;
}
