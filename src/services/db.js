// ECE Connect — Firestore data layer (the only source of truth).
//
// Rules of this module:
// - No localStorage copies and no merging of local and server data.
// - A write reports success only after Firestore confirms it. Failures throw an Error
//   with a message the UI can show. Nothing is swallowed.
// - Names, emails, UIDs and roll numbers are never written to public documents.
//   Ownership is kept in public_issue_owners / private_grievance_owners.
import {
  collection,
  doc,
  getDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  increment,
  runTransaction,
  writeBatch,
  updateDoc
} from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from './firebase.js';
import { isRepresentativeUser } from './auth.js';
import { sanitizeTitle, sanitizeMultiline, sanitizeRoomOrCode } from '../utils/security.js';

// Fixed label for representative actions. The representative's email is never stored.
export const REP_LABEL = 'ECE Representative';

// -------------------------------------------------------------
// Guards
// -------------------------------------------------------------

function requireDatabase() {
  if (!isFirebaseConfigured || !db) {
    throw new Error('ECE Connect is not connected to its database. Please try again later.');
  }
}

function requireSignedIn(currentUser) {
  requireDatabase();
  if (!currentUser || !auth?.currentUser) {
    throw new Error('Please sign in with your institutional student account to do this.');
  }
}

function verifyRepresentative(currentUser) {
  if (!isRepresentativeUser(currentUser)) {
    throw new Error('Access Denied: Only the official ECE Department Representative is authorized to perform this operation.');
  }
  requireDatabase();
}

const byNewest = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);

// Firestore errors are shown as plain sentences. Raw codes are not shown to students.
function friendlyError(err, fallback) {
  if (err?.code === 'permission-denied') {
    return 'Your account is not authorized to do this. Sign in with an eligible institutional student account and try again.';
  }
  if (err?.code === 'unavailable' || err?.code === 'deadline-exceeded') {
    return 'The server could not be reached. Check your connection and try again.';
  }
  return fallback;
}

async function commit(promise, fallback) {
  try {
    return await promise;
  } catch (err) {
    throw new Error(friendlyError(err, fallback));
  }
}

// -------------------------------------------------------------
// PUBLIC COMMUNITY WALL
// -------------------------------------------------------------

function subscribeIssues(constraints, sortKey, onData, onError) {
  const q = query(collection(db, 'public_issues'), ...constraints);
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      items.sort((a, b) => new Date(sortKey(b) || 0) - new Date(sortKey(a) || 0));
      onData(items);
    },
    (err) => {
      if (onError) onError(friendlyError(err, 'The community wall could not be loaded.'));
    }
  );
}

/** Open issues only. Closed issues leave the wall as soon as the server records the closure. */
export function subscribeActivePublicIssues(onData, onError) {
  if (!isFirebaseConfigured || !db) {
    onData([]);
    return () => {};
  }
  return subscribeIssues([where('isClosed', '==', false)], (i) => i.createdAt, onData, onError);
}

/** Resolved and closed issues for the archive. */
export function subscribeArchivedIssues(onData, onError) {
  if (!isFirebaseConfigured || !db) {
    onData([]);
    return () => {};
  }
  return subscribeIssues([where('isClosed', '==', true)], (i) => i.closedAt || i.createdAt, onData, onError);
}

/** Every public issue, for the representative's triage view. */
export function subscribeAllPublicIssues(onData, onError) {
  if (!isFirebaseConfigured || !db) {
    onData([]);
    return () => {};
  }
  return subscribeIssues([], (i) => i.createdAt, onData, onError);
}

/**
 * Submit a complaint. The issue, its owner record and the author's own vote are written
 * in one batch, so either all of them are saved or none are.
 */
export async function createPublicIssue(data, currentUser) {
  requireSignedIn(currentUser);

  const cleanTitle = sanitizeTitle(data.title);
  const cleanDescription = sanitizeMultiline(data.description);
  if (!cleanTitle || !cleanDescription) {
    throw new Error('Please provide a valid title and problem description.');
  }
  const isOtherCategory = data.category === 'other';
  const cleanCategoryNote = isOtherCategory ? sanitizeTitle(data.categoryNote, 60) : '';
  if (isOtherCategory && !cleanCategoryNote) {
    throw new Error('Please describe the category in up to 60 characters.');
  }

  const now = new Date().toISOString();
  const issuePayload = {
    title: cleanTitle,
    description: cleanDescription,
    category: data.category || 'lab',
    ...(isOtherCategory ? { categoryNote: cleanCategoryNote } : {}),
    lab: sanitizeRoomOrCode(data.lab || 'ECE Department Facility'),
    equipmentCode: sanitizeRoomOrCode(data.equipmentCode || 'GENERAL-ASSET').toUpperCase(),
    urgency: data.urgency || 'normal',
    hideIdentity: Boolean(data.hideIdentity),
    stage: 'reported',
    isClosed: false,
    upvotesCount: 1, // the author's own vote, written in the same batch
    commentsCount: 0,
    createdAt: now,
    updatedAt: now,
    resolutionNotes: null,
    targetFixDate: null,
    statusHistory: [
      {
        stage: 'reported',
        note: 'Issue officially submitted to the ECE Department Community Wall.',
        updatedBy: 'ECE Student',
        updatedAt: now
      }
    ]
  };

  const issueRef = doc(collection(db, 'public_issues'));
  const batch = writeBatch(db);
  batch.set(issueRef, issuePayload);
  batch.set(doc(db, 'public_issue_owners', issueRef.id), { ownerUid: currentUser.uid, createdAt: now });
  batch.set(doc(db, 'public_issues', issueRef.id, 'votes', currentUser.uid), { uid: currentUser.uid, votedAt: now });

  await commit(batch.commit(), 'Your complaint could not be saved. Please try again.');
  return { id: issueRef.id, ...issuePayload };
}

/**
 * Toggle the "+1 Affects Me" vote. The vote document and the counter change in one
 * transaction. The rules reject any change where the two do not match.
 */
export async function toggleUpvote(issueId, currentUser) {
  requireSignedIn(currentUser);

  const issueRef = doc(db, 'public_issues', issueId);
  const voteRef = doc(db, 'public_issues', issueId, 'votes', currentUser.uid);
  const now = new Date().toISOString();

  return commit(
    runTransaction(db, async (transaction) => {
      const issueSnap = await transaction.get(issueRef);
      const voteSnap = await transaction.get(voteRef);

      if (!issueSnap.exists()) throw new Error('This issue no longer exists.');
      const issue = issueSnap.data();
      if (issue.isClosed) throw new Error('This issue is closed, so its votes can no longer change.');

      const count = issue.upvotesCount || 0;
      if (voteSnap.exists()) {
        transaction.delete(voteRef);
        transaction.update(issueRef, { upvotesCount: Math.max(0, count - 1), updatedAt: now });
        return { hasVoted: false, count: Math.max(0, count - 1) };
      }

      transaction.set(voteRef, { uid: currentUser.uid, votedAt: now });
      transaction.update(issueRef, { upvotesCount: count + 1, updatedAt: now });
      return { hasVoted: true, count: count + 1 };
    }),
    'Your vote could not be recorded. Please try again.'
  );
}

/** Whether the current student has voted on this issue (their own vote document only). */
export async function checkUserVote(issueId, currentUser) {
  if (!currentUser || !isFirebaseConfigured || !db) return false;
  const snap = await commit(
    getDoc(doc(db, 'public_issues', issueId, 'votes', currentUser.uid)),
    'Your vote status could not be loaded.'
  );
  return snap.exists();
}

/**
 * Post a comment. The comment and the count change are written in one batch.
 * The comment stores no author fields, so comments do not reveal who wrote them.
 */
export async function addPublicComment(issueId, text, currentUser) {
  requireSignedIn(currentUser);
  const cleanText = sanitizeMultiline(text, 1000);
  if (!cleanText) throw new Error('Comment cannot be empty.');

  const now = new Date().toISOString();
  const commentRef = doc(collection(db, 'public_issues', issueId, 'comments'));
  const batch = writeBatch(db);
  batch.set(commentRef, { text: cleanText, createdAt: now });
  batch.update(doc(db, 'public_issues', issueId), {
    commentsCount: increment(1),
    lastCommentId: commentRef.id,
    updatedAt: now
  });

  await commit(batch.commit(), 'Your comment could not be posted. Please try again.');
  return { id: commentRef.id, text: cleanText, createdAt: now };
}

/** Live comments for one issue, oldest first. */
export function subscribeComments(issueId, onData, onError) {
  if (!isFirebaseConfigured || !db || !issueId) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'public_issues', issueId, 'comments'), orderBy('createdAt', 'asc'));
  return onSnapshot(
    q,
    (snapshot) => onData(snapshot.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => {
      if (onError) onError(friendlyError(err, 'Comments could not be loaded.'));
    }
  );
}

// -------------------------------------------------------------
// REPRESENTATIVE TRIAGE ON PUBLIC ISSUES
// -------------------------------------------------------------

async function readExisting(ref, notFoundMessage) {
  const snap = await commit(getDoc(ref), 'The record could not be loaded. Please try again.');
  if (!snap.exists()) throw new Error(notFoundMessage);
  return snap.data();
}

/** Representative: move an issue to a new stage with a history entry. */
export async function updateIssueStage(issueId, newStage, note, targetFixDate, currentUser) {
  verifyRepresentative(currentUser);

  const cleanNote = note ? sanitizeMultiline(note, 1500) : '';
  const now = new Date().toISOString();
  const issueRef = doc(db, 'public_issues', issueId);
  const existing = await readExisting(issueRef, 'This issue no longer exists.');

  const historyEntry = {
    stage: newStage,
    note: cleanNote || `Status updated to ${newStage.replace('_', ' ')}.`,
    updatedBy: REP_LABEL,
    updatedAt: now
  };

  await commit(
    updateDoc(issueRef, {
      stage: newStage,
      resolutionNotes: cleanNote || existing.resolutionNotes || null,
      targetFixDate: targetFixDate || existing.targetFixDate || null,
      updatedAt: now,
      statusHistory: [...(existing.statusHistory || []), historyEntry]
    }),
    'The stage could not be updated. Please try again.'
  );
}

/** Representative: close an issue. Resolution notes are required. */
export async function closeIssueWithToken(issueId, resolutionNotes, currentUser) {
  verifyRepresentative(currentUser);

  const cleanNotes = sanitizeMultiline(resolutionNotes, 1500);
  if (!cleanNotes) {
    throw new Error('Resolution log notes are mandatory before an issue can be formally closed.');
  }

  const now = new Date().toISOString();
  const issueRef = doc(db, 'public_issues', issueId);
  const existing = await readExisting(issueRef, 'This issue no longer exists.');

  await commit(
    updateDoc(issueRef, {
      stage: 'closed',
      isClosed: true,
      closedAt: now,
      closedBy: REP_LABEL,
      resolutionNotes: cleanNotes,
      updatedAt: now,
      statusHistory: [
        ...(existing.statusHistory || []),
        { stage: 'closed', note: `[OFFICIALLY CLOSED] ${cleanNotes}`, updatedBy: REP_LABEL, updatedAt: now }
      ]
    }),
    'The issue could not be closed. Please try again.'
  );
}

// -------------------------------------------------------------
// OWNER-SCOPED LISTS
// A student sees only records they own: the ownership record is queried by UID
// (allowed by the rules), then each target record is subscribed to by ID.
// -------------------------------------------------------------

function subscribeOwnedDocs(ownerQuery, targetCollection, onData, onError) {
  const docsById = new Map();
  const docUnsubs = new Map();
  const emit = () => onData(Array.from(docsById.values()).sort(byNewest));
  const fail = (err) => {
    if (onError) onError(friendlyError(err, 'Your records could not be loaded.'));
  };

  const unsubOwners = onSnapshot(
    ownerQuery,
    (snapshot) => {
      const wanted = new Set(snapshot.docs.map((d) => d.id));

      for (const [id, unsub] of Array.from(docUnsubs.entries())) {
        if (!wanted.has(id)) {
          unsub();
          docUnsubs.delete(id);
          docsById.delete(id);
        }
      }

      for (const id of wanted) {
        if (docUnsubs.has(id)) continue;
        docUnsubs.set(
          id,
          onSnapshot(
            doc(db, targetCollection, id),
            (snap) => {
              if (snap.exists()) docsById.set(id, { id: snap.id, ...snap.data() });
              else docsById.delete(id);
              emit();
            },
            fail
          )
        );
      }
      emit();
    },
    fail
  );

  return () => {
    unsubOwners();
    docUnsubs.forEach((unsub) => unsub());
    docUnsubs.clear();
  };
}

/** Public issues the current student reported, open and closed. */
export function subscribeOwnedPublicIssues(currentUser, onData, onError) {
  if (!currentUser || !isFirebaseConfigured || !db) {
    onData([]);
    return () => {};
  }
  return subscribeOwnedDocs(
    query(collection(db, 'public_issue_owners'), where('ownerUid', '==', currentUser.uid)),
    'public_issues',
    onData,
    onError
  );
}

// -------------------------------------------------------------
// PRIVATE GRIEVANCES (CONFIDENTIAL VAULT)
// -------------------------------------------------------------

/** Representative: every case, plus the roll number of NON-anonymous cases only. */
function subscribeAllGrievancesForRep(onData, onError) {
  let grievances = [];
  let rolls = new Map();
  const fail = (err) => {
    if (onError) onError(friendlyError(err, 'Confidential cases could not be loaded.'));
  };

  const emit = () =>
    onData(
      grievances
        .map((g) => {
          const owner = rolls.get(g.id);
          return owner ? { ...g, subjectRoll: owner.roll, semester: owner.semester } : g;
        })
        .sort(byNewest)
    );

  const unsubAll = onSnapshot(
    collection(db, 'private_grievances'),
    (snapshot) => {
      grievances = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      emit();
    },
    fail
  );

  const unsubRolls = onSnapshot(
    query(collection(db, 'private_grievance_owners'), where('isAnonymous', '==', false)),
    (snapshot) => {
      rolls = new Map(snapshot.docs.map((d) => [d.id, d.data()]));
      emit();
    },
    fail
  );

  return () => {
    unsubAll();
    unsubRolls();
  };
}

/**
 * Cases visible to currentUser. Students: their own cases (with their own roll shown to
 * themselves). Representative: all cases.
 */
export function subscribeUserGrievances(currentUser, onData, onError) {
  if (!currentUser || !isFirebaseConfigured || !db) {
    onData([]);
    return () => {};
  }

  if (isRepresentativeUser(currentUser)) {
    return subscribeAllGrievancesForRep(onData, onError);
  }

  return subscribeOwnedDocs(
    query(collection(db, 'private_grievance_owners'), where('ownerUid', '==', currentUser.uid)),
    'private_grievances',
    (list) =>
      onData(
        list.map((g) => ({
          ...g,
          subjectRoll: currentUser.rollNumber || null,
          semester: currentUser.semester || null
        }))
      ),
    onError
  );
}

/**
 * Create a confidential case. The case, its owner record and the first message are
 * written in one batch.
 */
export async function createPrivateGrievance(data, currentUser) {
  requireSignedIn(currentUser);

  const cleanTitle = sanitizeTitle(data.title);
  const cleanMessage = sanitizeMultiline(data.initialMessage);
  if (!cleanTitle || !cleanMessage) {
    throw new Error('Please complete the title and message fields.');
  }
  const now = new Date().toISOString();
  const isAnonymous = Boolean(data.isAnonymous);
  const isOther = data.category === 'other';
  const cleanNote = isOther ? sanitizeTitle(data.categoryNote) : '';
  if (isOther && (!cleanNote || cleanNote.length > 60)) {
    throw new Error('Describe the category in up to 60 characters.');
  }
  const subjectLabel = isAnonymous ? 'Anonymous Student' : 'Student';

  const caseRef = doc(collection(db, 'private_grievances'));
  const messageRef = doc(collection(db, 'private_grievances', caseRef.id, 'messages'));
  if (data.attachments && data.attachments.length > 0) {
    throw new Error('Attachments are not available yet. Please submit the case without files.');
  }

  const casePayload = {
    title: cleanTitle,
    category: data.category || 'welfare',
    ...(isOther ? { categoryNote: cleanNote } : {}),
    urgency: data.urgency || 'normal',
    isAnonymous,
    status: 'active',
    stage: 'reported',
    isClosed: false,
    subjectLabel,
    createdAt: now,
    updatedAt: now,
    resolutionNotes: null,
    messagesCount: 1,
    lastMessageId: messageRef.id,
    statusHistory: [
      {
        stage: 'reported',
        note: isAnonymous ? 'Confidential grievance submitted anonymously.' : 'Confidential grievance submitted.',
        updatedBy: subjectLabel,
        updatedAt: now
      }
    ]
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'private_grievance_owners', caseRef.id), {
    ownerUid: currentUser.uid,
    isAnonymous,
    roll: isAnonymous ? null : (currentUser.rollNumber || null),
    semester: isAnonymous ? null : (currentUser.semester || null),
    createdAt: now
  });
  batch.set(caseRef, casePayload);
  batch.set(messageRef, {
    senderRole: 'student',
    senderLabel: isAnonymous ? 'Anonymous Student (Vault Owner)' : 'Student',
    content: cleanMessage,
    attachments: [],
    createdAt: now
  });

  await commit(batch.commit(), 'Your confidential case could not be saved. Please try again.');
  return { id: caseRef.id, ...casePayload };
}

/** Live messages for one case, oldest first. */
export function subscribeGrievanceMessages(grievanceId, onData, onError) {
  if (!isFirebaseConfigured || !db || !grievanceId) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'private_grievances', grievanceId, 'messages'), orderBy('createdAt', 'asc'));
  return onSnapshot(
    q,
    (snapshot) => onData(snapshot.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => {
      if (onError) onError(friendlyError(err, 'Messages could not be loaded.'));
    }
  );
}

/**
 * Send a message in a case. The sender label is fixed by role, and the case counter and
 * the message are written in one batch.
 */
export async function sendGrievanceMessage(grievanceId, content, currentUser, attachments = []) {
  requireSignedIn(currentUser);
  const cleanContent = sanitizeMultiline(content, 2000);
  if (!cleanContent) throw new Error('Message cannot be empty.');
  if (attachments && attachments.length > 0) throw new Error('Attachments are not available yet.');

  const now = new Date().toISOString();
  let senderRole;
  let senderLabel;

  if (isRepresentativeUser(currentUser)) {
    senderRole = 'rep';
    senderLabel = REP_LABEL;
  } else {
    const caseData = await readExisting(
      doc(db, 'private_grievances', grievanceId),
      'This case no longer exists.'
    );
    senderRole = 'student';
    senderLabel = caseData.isAnonymous ? 'Anonymous Student (Vault Owner)' : 'Student';
  }

  const messageRef = doc(collection(db, 'private_grievances', grievanceId, 'messages'));
  const batch = writeBatch(db);
  batch.set(messageRef, { senderRole, senderLabel, content: cleanContent, attachments: [], createdAt: now });
  batch.update(doc(db, 'private_grievances', grievanceId), {
    messagesCount: increment(1),
    lastMessageId: messageRef.id,
    updatedAt: now
  });

  await commit(batch.commit(), 'Your message could not be sent. Please try again.');
}

/** Student: record or change consent for "View Public". Allowed only until the case is published. */
export async function setPublicConsent(grievanceId, given, currentUser) {
  requireSignedIn(currentUser);
  const now = new Date().toISOString();
  await commit(
    updateDoc(doc(db, 'private_grievances', grievanceId), {
      publicConsent: { given: Boolean(given), recordedAt: now },
      updatedAt: now
    }),
    'Your consent choice could not be saved. Please try again.'
  );
}

/** Representative: update the stage of a case. */
export async function updatePrivateGrievanceStage(grievanceId, newStage, note, targetFixDate, currentUser) {
  verifyRepresentative(currentUser);

  const cleanNote = note ? sanitizeMultiline(note, 1500) : '';
  const now = new Date().toISOString();
  const caseRef = doc(db, 'private_grievances', grievanceId);
  const existing = await readExisting(caseRef, 'This case no longer exists.');

  await commit(
    updateDoc(caseRef, {
      stage: newStage,
      status: newStage,
      resolutionNotes: cleanNote || existing.resolutionNotes || null,
      targetFixDate: targetFixDate || existing.targetFixDate || null,
      updatedAt: now,
      statusHistory: [
        ...(existing.statusHistory || []),
        {
          stage: newStage,
          note: cleanNote || `Status updated to ${newStage.replace('_', ' ')}.`,
          updatedBy: REP_LABEL,
          updatedAt: now
        }
      ]
    }),
    'The stage could not be updated. Please try again.'
  );
}

/** Representative: close a case. Resolution notes are required. */
export async function closePrivateGrievanceWithToken(grievanceId, resolutionNotes, currentUser) {
  verifyRepresentative(currentUser);

  const cleanNotes = sanitizeMultiline(resolutionNotes, 1500);
  if (!cleanNotes) {
    throw new Error('Resolution log notes are mandatory before a ticket can be closed.');
  }

  const now = new Date().toISOString();
  const caseRef = doc(db, 'private_grievances', grievanceId);
  const existing = await readExisting(caseRef, 'This case no longer exists.');

  await commit(
    updateDoc(caseRef, {
      stage: 'closed',
      status: 'closed',
      isClosed: true,
      closedAt: now,
      closedBy: REP_LABEL,
      resolutionNotes: cleanNotes,
      updatedAt: now,
      statusHistory: [
        ...(existing.statusHistory || []),
        { stage: 'closed', note: `[OFFICIALLY CLOSED] ${cleanNotes}`, updatedBy: REP_LABEL, updatedAt: now }
      ]
    }),
    'The case could not be closed. Please try again.'
  );
}

/**
 * Representative: "View Public". Publishes an anonymised issue to the wall.
 * Allowed only when the student has given consent, and only once per case.
 * The rules check both conditions: the case update and the new issue are one batch.
 */
export async function publishPrivateGrievanceToPublic(grievanceId, publishData, currentUser) {
  verifyRepresentative(currentUser);

  const now = new Date().toISOString();
  const caseRef = doc(db, 'private_grievances', grievanceId);
  const existing = await readExisting(caseRef, 'This case no longer exists.');

  if (existing.publicIssueId) {
    throw new Error('This case has already been published to the wall.');
  }
  if (!existing.publicConsent?.given) {
    throw new Error('The student has not given consent for this case to be shown publicly.');
  }

  const cleanTitle = sanitizeTitle(publishData.title || existing.title);
  const cleanDesc = sanitizeMultiline(publishData.description || existing.title);
  if (!cleanTitle || !cleanDesc) {
    throw new Error('Title and description are required to publish this issue publicly.');
  }

  const issueRef = doc(collection(db, 'public_issues'));
  const issuePayload = {
    title: cleanTitle,
    description: cleanDesc,
    category: publishData.category || (existing.category === 'academics' ? 'academics' : 'facility'),
    lab: sanitizeRoomOrCode(publishData.lab || 'ECE Department Facility'),
    equipmentCode: 'GENERAL-ASSET',
    urgency: existing.urgency || 'normal',
    hideIdentity: true, // published cases are always shown without identity
    stage: existing.stage || 'reported',
    isClosed: Boolean(existing.isClosed),
    upvotesCount: 0,
    commentsCount: 0,
    createdAt: now,
    updatedAt: now,
    resolutionNotes: null,
    targetFixDate: null,
    statusHistory: [
      {
        stage: existing.stage || 'reported',
        note: 'Published to the public wall by the ECE Representative with the student\'s consent.',
        updatedBy: REP_LABEL,
        updatedAt: now
      }
    ],
    sourceCaseId: grievanceId,
    publishedFromCase: true
  };

  const batch = writeBatch(db);
  batch.set(issueRef, issuePayload);
  batch.update(caseRef, {
    publicIssueId: issueRef.id,
    isPubliclyViewable: true,
    updatedAt: now,
    statusHistory: [
      ...(existing.statusHistory || []),
      { stage: existing.stage || 'reported', note: 'Published to the public wall.', updatedBy: REP_LABEL, updatedAt: now }
    ]
  });

  await commit(batch.commit(), 'The issue could not be published. Please try again.');
  return { id: issueRef.id, ...issuePayload };
}
