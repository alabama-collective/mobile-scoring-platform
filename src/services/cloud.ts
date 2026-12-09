// MSP-45: shared database. Keeps every phone and laptop on the same
// competition through Firebase (Cloud Firestore on the free Spark plan).
//
// How it fits together:
// - storageService stays the app's local copy, so screens read data the same
//   way as before and keep working without signal.
// - This file copies local saves up to Firestore (through storageService's
//   hooks) and copies changes from other devices down into the local copy.
// - Judges get an automatic anonymous sign in. Staff sign in with the staff
//   passcode. Floor support viewers sign in with their own Google account
//   (TAC PM, Oct 20). firestore.rules decides what each may read and change,
//   so a hidden button is never the only protection.
import { useSyncExternalStore } from 'react';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  GoogleAuthProvider,
  signInWithPopup,
  onAuthStateChanged,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  deleteField,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { clockOffset, deadlineFromRound } from './countdown';
import { clearAfterStaffSignOut, removedByStaff } from './staffSignOut';
import { entryWatcher } from './entryWatch';
import { readConflicts, withConflict, withoutConflict, writeConflicts, type ScoreConflict } from './scoreConflicts';
import type { Round1Section } from './ehUpload';
import type { EhEntry } from './pitchVideo';
import { cloudSettings, isCloudConfigured, COMPETITION_DOC_ID, STAFF_EMAIL } from '../config/firebase';
import { storageService } from './storageService';
import { INITIAL_COMPETITION } from '../data/seedData';
import type { Competition, JudgeScoreSubmission, Round } from '../types';
import { applyFinaleTimer, setFinaleTimerSender, type FinaleTimer } from './finaleTimer';
import { normalizeEmail, type StatusMark, type ViewerScope } from './floorStatus';
import { isRefusedError, isValidPin, runPinSignIn, type PinSignInResult } from './judgePins';
import {
  devicesByJudge,
  dropAfterStaffSignOut,
  judgeScoreQueries,
  refusalKind,
  rubricLimitsFor,
  sameLimits,
  scoreWrite,
  type RubricLimits,
  scoresLoaded,
  statusChanges,
  type ScoreQuery,
  type StatusRecordFields,
} from './judgeScores';

// 'conflict': refused because the judge's other device (or staff) saved a
// newer version first (PIN rounds). See conflicts.
export type SendState = 'sending' | 'sent' | 'failed' | 'conflict';

export type { ScoreConflict } from './scoreConflicts';

export interface CloudState {
  enabled: boolean;        // false: no Firebase settings, this device only
  signedIn: boolean;
  isStaff: boolean;
  connected: boolean;      // last news from the database came from the server, not the phone's copy
  error?: string;
  sends: Record<string, SendState>; // submission id -> send state on this device
  conflicts: Record<string, ScoreConflict>; // submission id -> refused out-of-date save
  sentSaves?: Record<string, string>; // submission id -> saveId of the last save the database accepted
  // Floor support (TAC PM, Oct 20)
  viewerEmail?: string;               // signed in with Google
  viewerScope?: ViewerScope | null;   // null: checked, not on the approved list
  statusMarks: StatusMark[];          // which scores are in, for the rounds this viewer may see
  viewers: { email: string; scope: ViewerScope }[]; // the approved list, staff only
  // EH Round 1 (docs/eh-round1-data-design.md): rounds where judges sign in
  // with a PIN, and the PINs of the round open on the staff page (judge id ->
  // PIN). PINs stay in memory on the staff page only, never in local storage.
  pinRounds: Record<string, boolean>;
  roundPins: Record<string, string>;
  // Grace period: judge id -> graceUntil (UTC), from the same judge records.
  roundGrace: Record<string, string>;
  // Tab 5, a judge's phone in a PIN round: its round's close time and this
  // judge's own grace time (UTC), read from the round's record.
  pinDeadline: { closeAt: string | null; graceUntil: string | null } | null;
  // Tab 4, the judge screen: the written sections (from the upload) and the
  // teams' entries this phone has opened. An entry is undefined while it
  // loads and null when the team has none. Never college or team size.
  round1Sections: Round1Section[];
  entries: Record<string, EhEntry | null>;
  // How far the database's clock is ahead of this phone's (ms), so the
  // countdown follows the database, not the phone's clock alone.
  clockOffsetMs: number;
  // Staff page only: each judge's PIN try count (judge id -> count). Only the
  // count, never the stored guess, which could be a judge's real PIN.
  pinTries: Record<string, number>;
  // Staff, PIN rounds: how many devices each judge is signed in on (judge id -> count).
  signedInDevices: Record<string, number>;
  // A judge's device: staff removed this device's sign-in ("Sign out everywhere").
  signedOutByStaff: boolean;
  // This phone's PIN session: undefined while checking, null when there is none.
  judgeSession?: JudgeSession | null;
  // The signed-in PIN judge's saved scores have arrived on this device.
  pinScoresReady: boolean;
  // EH Round 1 score rules: the rubric copy the database checks (round id ->
  // ids and points), and each watched round's close time (round id -> UTC,
  // null when none is set).
  rubricLimits: Record<string, RubricLimits>;
  roundCloseAt: Record<string, string | null>;
}

export interface JudgeSession {
  judgeId: string;
  roundId: string;
}

export type { PinSignInResult } from './judgePins';

function readClockOffset(): number {
  try {
    const n = Number(localStorage.getItem('tac-clock-offset-ms'));
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

let state: CloudState = {
  enabled: false,
  signedIn: false,
  isStaff: false,
  connected: false,
  sends: {},
  conflicts: readConflicts(),
  statusMarks: [],
  viewers: [],
  pinRounds: {},
  roundPins: {},
  roundGrace: {},
  pinDeadline: null,
  round1Sections: [],
  entries: {},
  clockOffsetMs: readClockOffset(),
  pinTries: {},
  signedInDevices: {},
  signedOutByStaff: false,
  pinScoresReady: false,
  rubricLimits: {},
  roundCloseAt: {},
};
const listeners = new Set<() => void>();
const setState = (patch: Partial<CloudState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const getCloudState = () => state;
export const subscribeCloud = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useCloudState = () => useSyncExternalStore(subscribeCloud, getCloudState);

let auth: Auth | null = null;
let db: Firestore | null = null;
let user: User | null = null;
let unsubs: Unsubscribe[] = [];

// Judge emails are kept in a staff-only document, so judges' phones never
// receive other judges' addresses.
let judgeEmails: Record<string, string> = {};
let remoteCompetition: Competition | null = null;

const compRef = () => doc(db!, 'competitions', COMPETITION_DOC_ID);
const contactsRef = () => doc(db!, 'competitions', COMPETITION_DOC_ID, 'private', 'contacts');
const submissionsCol = () => collection(db!, 'competitions', COMPETITION_DOC_ID, 'submissions');
const viewersCol = () => collection(db!, 'competitions', COMPETITION_DOC_ID, 'viewers');
const statusCol = (roundId: string) => collection(db!, 'competitions', COMPETITION_DOC_ID, 'rounds', roundId, 'status');
// A judge's PIN, and "this judge is on the round's list". Top level, as in
// firestore.rules, and staff only.
const roundJudgesCol = (roundId: string) => collection(db!, 'rounds', roundId, 'judges');
const pinAttemptRef = (judgeId: string) => doc(db!, 'pinAttempts', judgeId);
const judgeSessionRef = (uid: string) => doc(db!, 'judgeSessions', uid);

// ---- Tab 5: the database's clock -----------------------------------------
// The offset is a property of this phone's clock, so it is kept between
// visits. It is measured when the database stamps something this phone just
// wrote: the sign-in session (startedAt) and each accepted score (savedAt).
const CLOCK_OFFSET_KEY = 'tac-clock-offset-ms';
const MAX_OFFSET_MS = 7 * 24 * 60 * 60 * 1000;
const noteClock = (serverMs: number, phoneMs: number) => {
  const offset = clockOffset(serverMs, phoneMs);
  if (!Number.isFinite(offset) || Math.abs(offset) > MAX_OFFSET_MS) return;
  try {
    localStorage.setItem(CLOCK_OFFSET_KEY, String(Math.round(offset)));
  } catch {
    // Private mode: keep it for this visit only.
  }
  setState({ clockOffsetMs: offset });
};
// When this phone's sign-in was accepted, to measure against startedAt.
let signInAcceptedAt: number | null = null;
// Scores this phone has written that the database has not confirmed yet.
const pendingScoreIds = new Set<string>();
// The judge's round record (close time and grace).
let stopDeadline: (() => void) | null = null;
let deadlineRoundKey: string | null = null;
// A status record says a judge has scored a team, never the score.
const statusRecord = (fields: StatusRecordFields) => ({ ...fields, savedAt: serverTimestamp() });
const isGoogle = (u: User) => u.providerData.some((p) => p.providerId === 'google.com');

const liveRoundsOf = (comp: Competition): Record<string, boolean> =>
  Object.fromEntries(comp.rounds.filter((r) => r.status === 'live').map((r) => [r.id, true]));

const withEmails = (comp: Competition): Competition => ({
  ...comp,
  judges: comp.judges.map((j) => (judgeEmails[j.id] ? { ...j, email: judgeEmails[j.id] } : j)),
});

const plainMessage = (e: unknown): string => {
  const code = (e as { code?: string })?.code || '';
  if (code.includes('permission-denied')) return 'The database refused this change.';
  if (code.includes('unavailable')) return 'No connection to the database.';
  return 'Something went wrong talking to the database.';
};

// --- Sending local changes up ---------------------------------------------

// Typing in the rubric builder saves on every key. Wait until typing pauses
// so a long edit is one write, not hundreds (the free plan allows 20,000 a day).
let pendingCompetition: Competition | null = null;
let pushesInFlight = 0;
let competitionTimer: ReturnType<typeof setTimeout> | null = null;
const COMPETITION_SAVE_DELAY_MS = 800;

// The rubric copy for every round the rules can check (8 categories or fewer).
const allRubricLimits = (comp: Competition): Record<string, RubricLimits> =>
  Object.fromEntries(
    comp.rounds.flatMap((r) => {
      const lim = rubricLimitsFor(r);
      return lim ? [[r.id, lim]] : [];
    })
  );

// The fields a competition save replaces. Judge emails are kept apart, in
// the staff-only contacts record.
const COMPETITION_FIELDS = ['competition', 'liveRounds', 'roundTypes', 'rubricLimits', 'updatedAt'];
const competitionFields = (comp: Competition) => {
  const emails: Record<string, string> = {};
  const judges = comp.judges.map(({ email, ...rest }) => {
    if (email) emails[rest.id] = email;
    return rest;
  });
  return {
    emails,
    fields: {
      competition: { ...comp, judges },
      liveRounds: liveRoundsOf(comp),
      // The database rules use this to keep the finale from Round 1-only viewers.
      roundTypes: Object.fromEntries(comp.rounds.map((r) => [r.id, r.roundType])),
      // EH Round 1: the rubric copy the database checks scores against.
      // Every rubric save (and every other staff save) writes it.
      rubricLimits: allRubricLimits(comp),
      updatedAt: serverTimestamp(),
    },
  };
};

const pushCompetition = async (comp: Competition) => {
  if (!db || !state.isStaff) return;
  const { emails } = competitionFields(comp);
  pushesInFlight++;
  try {
    await setDoc(contactsRef(), { judgeEmails: emails, updatedAt: serverTimestamp() });
    // Only these fields are replaced, so the finale timer (its own field,
    // story F) is never wiped by a competition save.
    await setDoc(compRef(), competitionFields(comp).fields, { mergeFields: COMPETITION_FIELDS });
    setState({ error: undefined });
  } catch (e) {
    setState({ error: plainMessage(e) });
  } finally {
    pushesInFlight--;
  }
};

// Two staff at once (EH Dec 16 hand entry): adding, fixing or removing a team
// or judge reads the latest shared record and applies only that change, in a
// transaction, so one person's save never wipes out another's. The database
// retries it by itself if the record changed meanwhile. If it can't run (for
// example, no connection), the whole record is sent as before, which waits
// for the connection.
let changesInFlight = 0;
const changeCompetition = (change: (comp: Competition) => Competition) => {
  if (!db || !state.isStaff) return;
  // An edit still waiting to be sent must keep this change too.
  if (pendingCompetition) pendingCompetition = change(pendingCompetition);
  const database = db;
  pushesInFlight++;
  changesInFlight++;
  runTransaction(database, async (tx) => {
    const snap = await tx.get(compRef());
    if (!snap.exists()) throw new Error('no competition record');
    const next = change(snap.data().competition as Competition);
    tx.set(compRef(), competitionFields(next).fields, { mergeFields: COMPETITION_FIELDS });
    return next;
  })
    .then(async (next) => {
      const { emails } = competitionFields(next);
      // Only the emails this change knows; the others stay as they are.
      if (Object.keys(emails).length) await setDoc(contactsRef(), { judgeEmails: emails }, { merge: true });
      setState({ error: undefined });
    })
    .catch(() => queueCompetition(storageService.getCompetition()))
    .finally(() => {
      pushesInFlight--;
      changesInFlight--;
      // The latest copy the listener has, with everyone's changes, once
      // nothing of ours is still on its way. (The listener also brings this
      // change, so an older copy shows only for a moment.)
      if (!changesInFlight) applyCompetition();
    });
};

const flushCompetition = () => {
  if (competitionTimer) clearTimeout(competitionTimer);
  competitionTimer = null;
  const comp = pendingCompetition;
  pendingCompetition = null;
  if (comp) void pushCompetition(comp);
};

const queueCompetition = (comp: Competition) => {
  // Only staff may change the competition; on a judge's phone this is a no-op
  // (and the database would refuse it anyway).
  if (!state.isStaff) return;
  pendingCompetition = comp;
  if (competitionTimer) clearTimeout(competitionTimer);
  competitionTimer = setTimeout(flushCompetition, COMPETITION_SAVE_DELAY_MS);
};

// Scores saved before the sign in finished (for example, first launch with no
// signal) wait here and are sent once the phone is signed in.
const UNSENT_KEY = 'tac_unsent_submissions_v1';
const readUnsent = (): JudgeScoreSubmission[] => {
  try {
    return JSON.parse(localStorage.getItem(UNSENT_KEY) || '[]');
  } catch {
    return [];
  }
};
const writeUnsent = (subs: JudgeScoreSubmission[]) => {
  try {
    localStorage.setItem(UNSENT_KEY, JSON.stringify(subs));
  } catch {
    /* storage full or blocked: the score is still in the local copy */
  }
};

// ---- Two devices, one judge (PIN rounds) ------------------------------------
// A refused out-of-date save is kept on this device, so a refresh doesn't lose
// the judge's typing. Signing out removes it.
const pushConflict = (sub: JudgeScoreSubmission, newer: JudgeScoreSubmission | null) => {
  const conflicts = withConflict(state.conflicts, sub, newer);
  writeConflicts(conflicts);
  setState({ sends: { ...state.sends, [sub.id]: 'conflict' }, conflicts });
};
export const clearConflict = (id: string) => {
  if (!state.conflicts[id]) return;
  const conflicts = withoutConflict(state.conflicts, id);
  writeConflicts(conflicts);
  setState({ conflicts });
};

// Why a save was refused. PIN-round saves carry basedOn: read the score fresh
// from the database to tell a newer version (conflict) from any other refusal.
const onSaveRefused = async (sub: JudgeScoreSubmission, e: unknown) => {
  if (db && isRefusedError(e) && sub.basedOn !== undefined) {
    try {
      const snap = await getDocFromServer(doc(submissionsCol(), sub.id));
      const newer = snap.exists() ? withoutSavedAt(snap.data()) : null;
      if (refusalKind(newer, sub) === 'conflict') return pushConflict(sub, newer);
    } catch {
      /* can't tell: show it as not saved, as before */
    }
  }
  setState({ sends: { ...state.sends, [sub.id]: 'failed' }, error: plainMessage(e) });
};

const pushSubmission = (sub: JudgeScoreSubmission) => {
  // Signed out by staff: typing left on the screen is dropped, never sent, and
  // leaves this device's copy (the screen saves it on closing).
  if (dropAfterStaffSignOut(state, sub)) {
    storageService.removeRoundSubmissions([sub.roundId]);
    return;
  }
  if (!db || !user) {
    writeUnsent([...readUnsent().filter((s) => s.id !== sub.id), sub]);
    setState({ sends: { ...state.sends, [sub.id]: 'sending' } });
    return;
  }
  // On staff, the judge's own sign in stays on the record when staff correct
  // a score. On a judge's phone, this device (EH Round 1: a judge's second
  // device must save under its own sign in). See scoreWrite.
  const { score, status } = scoreWrite(sub, { isStaff: state.isStaff, uid: user.uid });
  setState({ sends: { ...state.sends, [sub.id]: 'sending' } });
  // With the offline cache the write is kept on the phone straight away;
  // the promise settles when the database has accepted or refused it, so
  // 'sent' means the database has it.
  // A submitted score and its status record are saved together, so the floor
  // support board never shows a score as in before the database has it. A
  // draft has no status record: it never counts as in.
  const batch = writeBatch(db);
  batch.set(doc(submissionsCol(), sub.id), { ...score, savedAt: serverTimestamp() });
  if (status) batch.set(doc(statusCol(sub.roundId), sub.id), statusRecord(status));
  batch
    .commit()
    .then(() =>
      setState({
        sends: { ...state.sends, [sub.id]: 'sent' },
        ...(sub.saveId ? { sentSaves: { ...state.sentSaves, [sub.id]: sub.saveId } } : {}),
      })
    )
    .catch((e) => void onSaveRefused(sub, e));
};

const flushUnsent = () => {
  const unsent = readUnsent();
  if (!unsent.length) return;
  writeUnsent([]);
  unsent.forEach(pushSubmission);
};

// --- Receiving changes from other devices ---------------------------------

const applyCompetition = () => {
  // Staff edits not yet sent are newer than anything the database has, so
  // never let an older copy overwrite them mid-typing.
  if (pendingCompetition || pushesInFlight > 0) return;
  if (remoteCompetition) storageService.applyRemoteCompetition(withEmails(remoteCompetition));
};

// Staff laptop: make sure every submitted score has its status record, for
// example a score saved before the floor support board existed, and remove the
// record of a score that went back to draft (a judge's phone cannot). Reads
// one small list per round and writes only what changed.
let reconcileTimer: ReturnType<typeof setTimeout> | null = null;
const reconcileStatus = (subs: JudgeScoreSubmission[]) => {
  if (reconcileTimer) clearTimeout(reconcileTimer);
  reconcileTimer = setTimeout(async () => {
    if (!db || !state.isStaff) return;
    try {
      for (const roundId of [...new Set(subs.map((s) => s.roundId))]) {
        const have = new Set((await getDocs(statusCol(roundId))).docs.map((d) => d.id));
        const { add, remove } = statusChanges(
          subs.filter((s) => s.roundId === roundId),
          have
        );
        const ops = [
          ...add.map((s) => (b: ReturnType<typeof writeBatch>) =>
            b.set(
              doc(statusCol(roundId), s.id),
              statusRecord({ roundId: s.roundId, teamId: s.teamId, judgeId: s.judgeId, uid: s.uid || '' })
            )
          ),
          ...remove.map((id) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(statusCol(roundId), id))),
        ];
        for (let i = 0; i < ops.length; i += 400) {
          const batch = writeBatch(db);
          ops.slice(i, i + 400).forEach((op) => op(batch));
          await batch.commit();
        }
      }
    } catch (e) {
      setState({ error: plainMessage(e) });
    }
  }, 2000);
};

// Floor support: the board's status records, one list per round this person may see.
let statusUnsubs = new Map<string, Unsubscribe>();
let marksByRound: Record<string, StatusMark[]> = {};
const stopStatus = () => {
  statusUnsubs.forEach((f) => f());
  statusUnsubs = new Map();
  marksByRound = {};
  setState({ statusMarks: [] });
};
const watchStatus = (comp: Competition | null, scope: ViewerScope | null | undefined) => {
  const roundIds = !comp || !scope ? [] : comp.rounds.filter((r) => scope === 'all' || r.roundType === 'booth').map((r) => r.id);
  statusUnsubs.forEach((f, id) => {
    if (!roundIds.includes(id)) {
      f();
      statusUnsubs.delete(id);
      delete marksByRound[id];
    }
  });
  roundIds
    .filter((id) => !statusUnsubs.has(id))
    .forEach((roundId) =>
      statusUnsubs.set(
        roundId,
        onSnapshot(
          statusCol(roundId),
          (snap) => {
            marksByRound[roundId] = snap.docs.map((d) => {
              const { teamId, judgeId } = d.data() as StatusMark;
              return { roundId, teamId, judgeId };
            });
            setState({ statusMarks: Object.values(marksByRound).flat() });
          },
          (e) => setState({ error: plainMessage(e) })
        )
      )
    );
};

// Staff opening the status link see the board with their staff sign in, for
// every round. Only while the status page is open.
let staffStatusOn = false;
export const staffWatchStatus = (on: boolean) => {
  staffStatusOn = on;
  if (state.viewerEmail) return;
  if (on && state.isStaff) watchStatus(remoteCompetition, 'all');
  else if (!on) stopStatus();
};

const listenViewer = (u: User) => {
  const email = normalizeEmail(u.email || '');
  setState({ viewerEmail: email, viewerScope: undefined });
  unsubs.push(
    onSnapshot(
      doc(viewersCol(), email),
      (snap) => {
        const scope = snap.exists() ? ((snap.data().scope as ViewerScope) ?? null) : null;
        setState({ viewerScope: scope });
        watchStatus(remoteCompetition, scope);
      },
      // Not on the list: the database refuses to read the entry.
      () => {
        setState({ viewerScope: null });
        stopStatus();
      }
    )
  );
};

// --- A judge's phone: which scores it reads ---------------------------------
// EH Round 1 (docs/eh-round1-data-design.md): one listener per live round,
// always naming the round, as the rules need. In a PIN round the phone reads
// the signed-in judge's scores, whichever device saved them; in any other
// round, the scores this phone saved (see judgeScoreQueries). The results are
// merged into the local copy.
let judgeUid: string | null = null;
let scoreQueryUnsubs = new Map<string, Unsubscribe>();
let scoresByQuery: Record<string, JudgeScoreSubmission[]> = {};
const queryKey = (q: ScoreQuery) => `${q.roundId}|${q.field}|${q.value}`;
const withoutSavedAt = (data: Record<string, unknown>) => {
  const { savedAt: _savedAt, ...rest } = data;
  return rest as unknown as JudgeScoreSubmission;
};

const applyJudgeScores = () => {
  const merged = new Map<string, JudgeScoreSubmission>();
  Object.values(scoresByQuery)
    .flat()
    .forEach((s) => merged.set(s.id, s));
  storageService.applyRemoteSubmissions([...merged.values()]);
};

const stopJudgeScores = () => {
  scoreQueryUnsubs.forEach((f) => f());
  scoreQueryUnsubs = new Map();
  scoresByQuery = {};
};

// session: the session to read for. The session listener passes the new one
// before announcing it, so the scores query starts first.
const refreshJudgeScores = (session: JudgeSession | null | undefined = state.judgeSession) => {
  if (!db || !judgeUid) return;
  const liveRounds = (remoteCompetition?.rounds ?? []).filter((r) => r.status === 'live').map((r) => r.id);
  const wanted = judgeScoreQueries({
    liveRounds,
    pinRounds: state.pinRounds,
    session,
    uid: judgeUid,
  });
  // No PIN judge to read for: nothing has loaded.
  if (!wanted.some((q) => q.field === 'judgeId') && state.pinScoresReady) setState({ pinScoresReady: false });
  const keys = new Set(wanted.map(queryKey));
  let dropped = false;
  scoreQueryUnsubs.forEach((stop, k) => {
    if (keys.has(k)) return;
    stop();
    scoreQueryUnsubs.delete(k);
    delete scoresByQuery[k];
    dropped = true;
  });
  // A signed-out judge's scores leave this phone's copy straight away.
  if (dropped) applyJudgeScores();
  wanted.forEach((q) => {
    const k = queryKey(q);
    if (scoreQueryUnsubs.has(k)) return;
    const pinJudge = q.field === 'judgeId';
    // A new PIN judge: the scoring screen waits until their scores arrive.
    if (pinJudge) setState({ pinScoresReady: false });
    scoreQueryUnsubs.set(
      k,
      onSnapshot(
        query(submissionsCol(), where('roundId', '==', q.roundId), where(q.field, '==', q.value)),
        // To tell the phone's offline copy from the database's own answer.
        { includeMetadataChanges: true },
        (snap) => {
          // A score this phone wrote, now confirmed: the database's savedAt
          // measures the phone's clock.
          const phoneNow = Date.now();
          for (const d of snap.docs) {
            if (d.metadata.hasPendingWrites) pendingScoreIds.add(d.id);
            else if (pendingScoreIds.delete(d.id)) {
              const saved = d.data().savedAt as Timestamp | undefined;
              if (saved?.toMillis) noteClock(saved.toMillis(), phoneNow);
            }
          }
          scoresByQuery[k] = snap.docs.map((d) => withoutSavedAt(d.data()));
          // The scores go into the local copy first, so the screen finds them
          // when it opens.
          applyJudgeScores();
          if (pinJudge && !state.pinScoresReady && scoresLoaded({ fromCache: snap.metadata.fromCache, size: snap.size })) {
            setState({ pinScoresReady: true });
          }
        },
        (e) => setState({ error: plainMessage(e) })
      )
    );
  });
};

// A signed-in PIN judge's phone reads its round's record: the close time and
// its own grace time, for the countdown.
const watchDeadline = (session: JudgeSession | null | undefined) => {
  const key = session ? `${session.roundId}/${session.judgeId}` : null;
  if (key === deadlineRoundKey) return;
  stopDeadline?.();
  stopDeadline = null;
  deadlineRoundKey = key;
  if (!db || !session) {
    setState({ pinDeadline: null });
    return;
  }
  stopDeadline = onSnapshot(
    doc(db, 'rounds', session.roundId),
    (snap) => {
      setState({ pinDeadline: deadlineFromRound(snap.data(), session.judgeId) });
    },
    () => setState({ pinDeadline: null })
  );
};

// EH Round 1: a judge's phone watches its own PIN session, so it stays
// signed in after a refresh and knows when sign-out has finished.
let stopSessionWatch: Unsubscribe | null = null;
let sessionWatchBroken = false;
const watchSession = (uid: string) => {
  stopSessionWatch?.();
  sessionWatchBroken = false;
  stopSessionWatch = onSnapshot(
    judgeSessionRef(uid),
    (snap) => {
      const d = snap.data();
      const session = snap.exists() && d ? { judgeId: String(d.judgeId), roundId: String(d.roundId) } : null;
      // The database stamped this session as this phone's sign-in was
      // accepted: measure the phone's clock against it.
      const started = d?.startedAt as Timestamp | undefined;
      if (signInAcceptedAt !== null && started?.toMillis && !snap.metadata.hasPendingWrites) {
        noteClock(started.toMillis(), signInAcceptedAt);
        signInAcceptedAt = null;
      }
      // Start reading this judge's scores before the session is announced
      // (which opens the scoring screen).
      // A session that was there and is now gone, without this device
      // signing out: staff removed it.
      const staffRemoved = removedByStaff({
        hadSession: !!state.judgeSession,
        hasSession: !!session,
        selfSignOut,
        pendingWrite: snap.metadata.hasPendingWrites,
      });
      if (!session) selfSignOut = false;
      if (staffRemoved) onSignedOutByStaff();
      refreshJudgeScores(session);
      watchDeadline(session);
      setState({ judgeSession: session, ...(session ? { signedOutByStaff: false } : {}) });
    },
    () => {
      // The watch has stopped (for example a suspended tab that lost
      // its connection). The sign-in may still be on the database:
      // the next PIN sign-in clears it and starts the watch again.
      sessionWatchBroken = true;
      refreshJudgeScores(null);
      watchDeadline(null);
      setState({ judgeSession: null });
    }
  );
};

const listen = (u: User) => {
  unsubs.forEach((f) => f());
  unsubs = [];
  stopJudgeScores();
  watchDeadline(null);
  judgeUid = null;
  stopStatus();
  const staff = u.email === STAFF_EMAIL;
  const viewer = isGoogle(u);

  unsubs.push(
    onSnapshot(
      compRef(),
      { includeMetadataChanges: true },
      (snap) => {
        setState({ connected: !snap.metadata.fromCache });
        if (snap.metadata.hasPendingWrites) return; // our own change, already in the local copy
        if (snap.exists()) {
          remoteCompetition = snap.data().competition as Competition;
          applyCompetition();
          setState({
            pinRounds: (snap.data().pinRounds as Record<string, boolean>) ?? {},
            rubricLimits: (snap.data().rubricLimits as Record<string, RubricLimits>) ?? {},
            round1Sections: Array.isArray(snap.data().round1Sections) ? (snap.data().round1Sections as Round1Section[]) : [],
          });
          // Staff laptop: a PIN round's rubric copy missing or out of date is
          // written straight away, so a setup step never blocks judges.
          if (staff) void syncRubricLimits(remoteCompetition, state.rubricLimits);
          refreshJudgeScores();
          // Story F: the finale timer. The start time is the database's own
          // clock, so every phone counts down from the same moment.
          const ft = snap.data().finaleTimer;
          applyFinaleTimer(
            ft
              ? {
                  status: ft.status,
                  remainingMs: ft.remainingMs,
                  startedAtMs: ft.startedAt?.toMillis?.() ?? ft.startedAtMs,
                }
              : null
          );
          if (viewer) watchStatus(remoteCompetition, state.viewerScope);
          else if (staff && staffStatusOn) watchStatus(remoteCompetition, 'all');
        } else if (staff && !snap.metadata.fromCache) {
          // First staff sign in on an empty database: start from the app's
          // clean defaults, never from whatever an old browser still holds
          // (it could be out of date, or hold details since removed).
          const fresh: Competition = JSON.parse(JSON.stringify(INITIAL_COMPETITION));
          storageService.applyRemoteCompetition(fresh);
          void pushCompetition(fresh);
        }
      },
      (e) => setState({ error: plainMessage(e) })
    )
  );

  // EH Round 1: a judge's phone watches its own PIN session (watchSession).
  if (!staff && !viewer) {
    setState({ judgeSession: undefined });
    watchSession(u.uid);
    unsubs.push(() => {
      stopSessionWatch?.();
      stopSessionWatch = null;
    });
  } else {
    setState({ judgeSession: null });
  }

  if (viewer) {
    // Floor support never asks for scores; the database would refuse anyway.
    listenViewer(u);
    return;
  }

  if (staff) {
    unsubs.push(
      onSnapshot(
        viewersCol(),
        (snap) =>
          setState({
            viewers: snap.docs
              .map((d) => ({ email: d.id, scope: d.data().scope as ViewerScope }))
              .sort((a, b) => a.email.localeCompare(b.email)),
          }),
        (e) => setState({ error: plainMessage(e) })
      )
    );
    unsubs.push(
      onSnapshot(
        contactsRef(),
        (snap) => {
          judgeEmails = (snap.data()?.judgeEmails as Record<string, string>) || {};
          applyCompetition();
        },
        (e) => setState({ error: plainMessage(e) })
      )
    );
  }

  // A judge's phone asks only for its own scores, round by round.
  if (!staff) {
    judgeUid = u.uid;
    refreshJudgeScores();
    return;
  }

  // Staff see every score.
  unsubs.push(
    onSnapshot(
      submissionsCol(),
      (snap) => {
        const remote = snap.docs.map((d) => withoutSavedAt(d.data()));
        storageService.applyRemoteSubmissions(remote);
        reconcileStatus(remote);
      },
      (e) => setState({ error: plainMessage(e) })
    )
  );
};

// --- Start up and staff sign in -------------------------------------------

export const startCloud = (): void => {
  if (db || !isCloudConfigured()) return;
  const app = initializeApp(cloudSettings.config);
  auth = getAuth(app);
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    ignoreUndefinedProperties: true,
  });
  if (cloudSettings.useEmulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  storageService.setCloudHooks({
    onCompetitionSaved: queueCompetition,
    onSubmissionSaved: pushSubmission,
    onCompetitionChange: changeCompetition,
  });
  setState({ enabled: true });

  onAuthStateChanged(auth, (u) => {
    user = u;
    if (!u) {
      unsubs.forEach((f) => f());
      unsubs = [];
      stopStatus();
      stopJudgeScores();
      judgeUid = null;
      setState({
        signedIn: false,
        isStaff: false,
        viewerEmail: undefined,
        viewerScope: undefined,
        viewers: [],
        pinRounds: {},
        roundPins: {},
        roundGrace: {},
        pinDeadline: null,
        round1Sections: [],
        entries: {},
        pinTries: {},
        signedInDevices: {},
        judgeSession: undefined,
        pinScoresReady: false,
        rubricLimits: {},
        roundCloseAt: {},
      });
      signInAnonymously(auth!).catch((e) => setState({ error: plainMessage(e) }));
      return;
    }
    setState({
      signedIn: true,
      isStaff: u.email === STAFF_EMAIL,
      viewerEmail: isGoogle(u) ? normalizeEmail(u.email || '') : undefined,
      error: undefined,
    });
    // Story F: only staff send the finale timer (the database refuses anyone else).
    setFinaleTimerSender(
      u.email === STAFF_EMAIL
        ? (t: FinaleTimer) => {
            updateDoc(compRef(), {
              finaleTimer: {
                status: t.status,
                remainingMs: t.remainingMs,
                startedAtMs: t.startedAtMs ?? null,
                startedAt: t.status === 'running' ? serverTimestamp() : null,
              },
            }).catch((e) => setState({ error: plainMessage(e) }));
          }
        : null
    );
    listen(u);
    flushUnsent();
  });

  window.addEventListener('beforeunload', flushCompetition);
};

export const staffSignIn = async (passcode: string): Promise<{ ok: true } | { ok: false; message: string }> => {
  if (!auth) return { ok: false, message: 'The shared database is not set up on this device.' };
  try {
    await signInWithEmailAndPassword(auth, STAFF_EMAIL, passcode);
    return { ok: true };
  } catch (e) {
    const code = (e as { code?: string })?.code || '';
    if (code.includes('network')) return { ok: false, message: 'No connection. Try again when the phone has signal.' };
    if (code.includes('too-many-requests')) return { ok: false, message: 'Too many tries. Wait a minute, then try again.' };
    return { ok: false, message: 'That passcode is not right.' };
  }
};

export const staffSignOut = async (): Promise<void> => {
  flushCompetition();
  if (auth) await signOut(auth);
};

// ---- Floor support (TAC PM, Oct 20) ------------------------------------------

export const viewerSignIn = async (): Promise<{ ok: true } | { ok: false; message: string }> => {
  if (!auth) return { ok: false, message: 'The shared database is not set up on this device.' };
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    return { ok: true };
  } catch (e) {
    const code = (e as { code?: string })?.code || '';
    if (code.includes('popup-closed') || code.includes('cancelled-popup')) return { ok: false, message: 'Sign in was closed before it finished.' };
    if (code.includes('popup-blocked')) return { ok: false, message: 'The sign in window was blocked. Allow pop-ups for this site, then try again.' };
    if (code.includes('network')) return { ok: false, message: 'No connection. Try again when the phone has signal.' };
    return { ok: false, message: 'Google sign in did not work. Try again.' };
  }
};

export const viewerSignOut = async (): Promise<void> => {
  if (auth) await signOut(auth);
};

// Staff: add or change someone on the approved list. The email is the key, in lower case.
export const saveViewer = async (email: string, scope: ViewerScope): Promise<boolean> => {
  if (!db || !state.isStaff) return false;
  try {
    await setDoc(doc(viewersCol(), normalizeEmail(email)), { scope, addedAt: serverTimestamp() });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

export const removeViewer = async (email: string): Promise<boolean> => {
  if (!db || !state.isStaff) return false;
  try {
    await deleteDoc(doc(viewersCol(), normalizeEmail(email)));
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// ---- EH Round 1 judge PINs (docs/eh-round1-data-design.md, "Sign-in") ------

// Staff page only: the PINs of one round, while its section is open. Returns
// the function that stops listening.
export const watchRoundPins = (roundId: string): (() => void) => {
  if (!db || !state.isStaff) return () => {};
  const stop = onSnapshot(
    roundJudgesCol(roundId),
    (snap) =>
      setState({
        roundPins: Object.fromEntries(
          snap.docs.map((d) => [d.id, String(d.data().pin ?? '')])
        ),
      }),
    (e) => setState({ error: plainMessage(e) })
  );
  return () => {
    stop();
    setState({ roundPins: {} });
  };
};

// ---- Staff "Sign out everywhere" (PIN rounds) --------------------------------

// Staff page only: how many devices each judge is signed in on, for one round.
// Returns the function that stops listening.
export const watchSignedInDevices = (roundId: string): (() => void) => {
  if (!db || !state.isStaff) return () => {};
  const stop = onSnapshot(
    query(collection(db, 'judgeSessions'), where('roundId', '==', roundId)),
    (snap) => setState({ signedInDevices: devicesByJudge(snap.docs.map((d) => String(d.data().judgeId))) }),
    (e) => setState({ error: plainMessage(e) })
  );
  return () => {
    stop();
    setState({ signedInDevices: {} });
  };
};

// Removes every sign-in of one judge, on every device and in any round.
// Returns how many it removed, or null if the database refused.
export const signOutJudgeEverywhere = async (judgeId: string): Promise<number | null> => {
  if (!db || !state.isStaff) return null;
  try {
    const snap = await getDocs(query(collection(db, 'judgeSessions'), where('judgeId', '==', judgeId)));
    for (let i = 0; i < snap.docs.length; i += 400) {
      const b = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
      await b.commit();
    }
    return snap.size;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return null;
  }
};

// A judge's device: its own sign-out ("Not you?", Sign out, or a new PIN
// sign-in) sets this first, so a session that disappears without it was
// removed by staff.
let selfSignOut = false;

// Signed out by staff: this device is not trusted. The judge's PIN-round
// scores leave its copy, as on a normal sign-out, and so does any kept typing.
// Unsaved typing on the screen is dropped (see pushSubmission).
const onSignedOutByStaff = () => {
  clearAfterStaffSignOut(state.pinRounds);
  setState({ signedOutByStaff: true, conflicts: {} });
};

// Staff page only: every judge's try count, so staff can see who is locked.
// Keeps only the count. Returns the function that stops listening.
export const watchPinTries = (): (() => void) => {
  if (!db || !state.isStaff) return () => {};
  const stop = onSnapshot(
    collection(db, 'pinAttempts'),
    (snap) =>
      setState({
        pinTries: Object.fromEntries(snap.docs.map((d) => [d.id, Number(d.data().count ?? 0)])),
      }),
    (e) => setState({ error: plainMessage(e) })
  );
  return () => {
    stop();
    setState({ pinTries: {} });
  };
};

// Staff: unlock a name. The count goes back to 0 and the stored guess is
// cleared, the only change the staff unlock rule allows.
export const unlockJudgePin = async (judgeId: string): Promise<boolean> => {
  if (!db || !state.isStaff) return false;
  try {
    await updateDoc(pinAttemptRef(judgeId), { count: 0, guess: '' });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// Staff: give a judge a PIN, or change it. This record also puts the judge
// on the round's list. The PIN is always text, so a leading 0 is kept.
export const saveJudgePin = async (roundId: string, judgeId: string, name: string, pin: string): Promise<boolean> => {
  if (!db || !state.isStaff || !isValidPin(pin)) return false;
  try {
    await setDoc(doc(roundJudgesCol(roundId), judgeId), { pin: String(pin), name, updatedAt: serverTimestamp() });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// ---- Tab 4: the teams' entries (pitch video and written summary) ------------

// The judge screen asks for the open team and the next one, never every
// team at once (an entry can be up to 900 KB). Entries stay in the phone's
// offline copy once opened. Only a device with a PIN sign-in may read them;
// a refused read goes back to "Loading" (src/services/entryWatch.ts).
// Returns the function that stops listening.
const watchEntry = entryWatcher(
  (id, onData, onRefused) =>
    db
      ? onSnapshot(
          doc(db, 'entries', id),
          (snap) => onData(snap.exists() ? (snap.data() as EhEntry) : null),
          onRefused
        )
      : () => {},
  (id, entry) => {
    const { [id]: _old, ...rest } = state.entries;
    setState({ entries: entry === undefined ? rest : { ...rest, [id]: entry } });
  }
);
export const watchEntries = (teamIds: string[]): (() => void) => (db ? watchEntry(teamIds) : () => {});

// Staff: a team's video link, challenge and written sections from the Teams
// pencil (EH Round 1). Creates the entry for a team entered by hand, or fixes
// one, during judging too. Only entries/{teamId} is written, with exactly
// these four keys: the team id, the competition record, scores, "score is
// in" marks and finale picks are never touched, so scores stay with the
// team. Judges' phones listen to the entry, so they see it without
// reloading. firestore.rules already lets staff (and only staff) create and
// update these keys. Returns null when saved, or why it wasn't.
export const saveEntry = async (
  teamId: string,
  entry: { challenge: string; youtubeUrl: string; sections: Record<string, string> }
): Promise<string | null> => {
  if (!db || !state.isStaff) return 'Sign in as staff to change a team\'s video or written sections.';
  try {
    await setDoc(doc(db, 'entries', teamId), {
      challenge: entry.challenge,
      youtubeUrl: entry.youtubeUrl,
      sections: entry.sections,
      updatedAt: serverTimestamp(),
    });
    return null;
  } catch (e) {
    return plainMessage(e);
  }
};

// Staff: EH Round 1 hand entry, "Set up Round 1 for hand entry": the written
// section headings, in order, when there are none (the upload used to write
// them). Only this field of the competition document changes.
export const saveRound1Sections = async (sections: Round1Section[]): Promise<boolean> => {
  if (!db || !state.isStaff) return false;
  try {
    await updateDoc(compRef(), { round1Sections: sections });
    setState({ round1Sections: sections });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// ---- Grace period ------------------------------------------------------------

// Staff: give these judges until untilIso, in one save on the round's record
// (graceUntil: judge id -> time), where judges' phones can read it.
export const startGrace = async (roundId: string, judgeIds: string[], untilIso: string): Promise<boolean> => {
  if (!db || !state.isStaff || judgeIds.length === 0) return false;
  try {
    const until = Timestamp.fromMillis(Date.parse(untilIso));
    await updateDoc(doc(db, 'rounds', roundId), {
      ...Object.fromEntries(judgeIds.map((id) => [`graceUntil.${id}`, until])),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// Staff: end the grace period early for these judges, in one save.
export const endGrace = async (roundId: string, judgeIds: string[]): Promise<boolean> => {
  if (!db || !state.isStaff || judgeIds.length === 0) return false;
  try {
    await updateDoc(doc(db, 'rounds', roundId), {
      ...Object.fromEntries(judgeIds.map((id) => [`graceUntil.${id}`, deleteField()])),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// ---- EH Round 1 score rules: rubric copy and close time --------------------

// Staff: write one round's rubric copy now. Called when staff turn on PIN
// sign-in or open the round; rubric saves write it with the competition.
export const writeRubricLimits = async (round: Round): Promise<boolean> => {
  if (!db || !state.isStaff) return false;
  const lim = rubricLimitsFor(round);
  if (!lim) return false;
  try {
    await setDoc(compRef(), { rubricLimits: { [round.id]: lim } }, { merge: true });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// Staff laptop: write every PIN round's rubric copy that is missing or does
// not match its rubric.
const syncRubricLimits = async (comp: Competition | null, stored: Record<string, RubricLimits>) => {
  if (!comp || !state.isStaff) return;
  for (const r of comp.rounds) {
    if (!state.pinRounds[r.id]) continue;
    const lim = rubricLimitsFor(r);
    if (lim && !sameLimits(stored[r.id], lim)) await writeRubricLimits(r);
  }
};

// Staff page: a round's close time, from the round's own record. Returns the
// function that stops listening.
export const watchRoundRecord = (roundId: string): (() => void) => {
  if (!db || !state.isStaff) return () => {};
  const stop = onSnapshot(
    doc(db, 'rounds', roundId),
    (snap) => {
      const at = snap.data()?.closeAt as Timestamp | undefined;
      // The grace period, stored on the same record: judge id -> time.
      const grace = (snap.data()?.graceUntil ?? {}) as Record<string, Timestamp>;
      setState({
        roundCloseAt: { ...state.roundCloseAt, [roundId]: at?.toDate ? at.toDate().toISOString() : null },
        roundGrace: Object.fromEntries(
          Object.entries(grace).flatMap(([id, t]) => (t?.toDate ? [[id, t.toDate().toISOString()]] : []))
        ),
      });
    },
    (e) => setState({ error: plainMessage(e) })
  );
  return () => {
    stop();
    setState({ roundGrace: {} });
  };
};

// Staff: set a round's close time (UTC), stored once on the round's record.
export const setRoundCloseAt = async (roundId: string, iso: string): Promise<boolean> => {
  if (!db || !state.isStaff) return false;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  try {
    await setDoc(doc(db, 'rounds', roundId), { closeAt: Timestamp.fromMillis(ms), updatedAt: serverTimestamp() });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// Staff: mark a round as a PIN round, or not. Its own field on the competition
// record, so a competition save never wipes it.
export const setPinRound = async (roundId: string, on: boolean): Promise<boolean> => {
  if (!db || !state.isStaff) return false;
  try {
    await setDoc(compRef(), { pinRounds: { [roundId]: on } }, { merge: true });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};

// ---- EH Round 1 judge PIN sign in (docs/eh-round1-data-design.md) ---------

// Signing in, in two steps (the rule is runPinSignIn in judgePins.ts). Both
// steps use a transaction with writes only, so a try made with no signal is
// refused straight away, never queued and sent later.
//
// A browser signed in as staff is not a judge's phone: the rules refuse
// every try from it, so it sends none (runPinSignIn returns
// 'not-judge-device'), and it never reports a locked name.
export const judgePinSignIn = async (judgeId: string, roundId: string, pin: string): Promise<PinSignInResult> => {
  if (!db || !user || !isValidPin(pin)) return 'error';
  const uid = user.uid;
  const isJudgeDevice = user.isAnonymous && !state.isStaff;
  const result = await runPinSignIn({
    isJudgeDevice,
    // The reset in step 2 needs this phone to have no session yet. Cleared
    // every time, not only when this phone knows of one: a phone that lost
    // track of its sign-in (the database kept it) was refused the correct PIN.
    // Only this phone's own record (judgeSessions/{its own ID}); the rules
    // refuse any other. A transaction, so with no signal it fails at once.
    clearOwnSession: async () => {
      if (state.judgeSession) selfSignOut = true;
      await runTransaction(db!, async (t) => {
        t.delete(judgeSessionRef(uid));
      });
    },
    saveTry: (n) =>
      runTransaction(db!, async (t) => {
        t.set(pinAttemptRef(judgeId), { count: n, guess: String(pin), uid, at: serverTimestamp() });
      }),
    openSession: async () => {
      await runTransaction(db!, async (t) => {
        t.set(judgeSessionRef(uid), { judgeId, roundId, startedAt: serverTimestamp() });
        t.update(pinAttemptRef(judgeId), { count: 0, guess: '' });
      });
      signInAcceptedAt = Date.now();
    },
    onError: (e) => setState({ error: plainMessage(e) }),
  });
  // Signed in, but this phone's watch on its sign-in had stopped: start it
  // again, so the scoring screen opens without a refresh.
  if (result === 'ok' && sessionWatchBroken && user) watchSession(user.uid);
  return result;
};

// Signing out deletes this phone's session. The judge returns to the name list.
export const judgePinSignOut = async (): Promise<boolean> => {
  if (!db || !user) return false;
  try {
    selfSignOut = true;
    await deleteDoc(judgeSessionRef(user.uid));
    // The judge's PIN-round scores leave this phone's copy, so the next
    // person on the phone cannot see them.
    storageService.removeRoundSubmissions(Object.keys(state.pinRounds).filter((id) => state.pinRounds[id]));
    // And so does any typing kept from a refused out-of-date save.
    writeConflicts({});
    setState({ conflicts: {} });
    return true;
  } catch (e) {
    setState({ error: plainMessage(e) });
    return false;
  }
};
