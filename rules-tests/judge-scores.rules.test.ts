// EH Round 1 (docs/eh-round1-data-design.md, "Scores follow the judge, not
// the device"): in a round with a PIN list, a judge's phone can only save and
// read scores for the judge its PIN session belongs to. Every other round
// keeps the per-phone rule. Runs against the test database only
// (npm run test:rules). Practice data only: Judge A, Judge B, PIN 0000.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { withVersion } from './versionedSave';

const COMP = 'competitions/main';
const PIN_ROUND = 'round-1'; // EH Round 1: has a PIN list
const OTHER_ROUND = 'round-2'; // a booth or finale round: no PIN list
const JUDGE_A = 'judge-a';
const JUDGE_B = 'judge-b';
const PHONE_A = 'phone-a'; // Judge A's phone
const PHONE_B = 'phone-b'; // Judge B's phone
const PHONE_C = 'phone-c'; // Judge A's second device
const PHONE_X = 'phone-x'; // no PIN session

let env: RulesTestEnvironment;
const judgeDb = (uid: string) =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
type Db = ReturnType<typeof judgeDb>;

const score = (over: Record<string, unknown> = {}) => {
  const s = {
    judgeId: JUDGE_A,
    judgeName: 'Judge A',
    teamId: 'team-example-1',
    roundId: PIN_ROUND,
    scores: { c1: 8 },
    rawTotal: 8,
    submittedAt: '2026-12-18T15:00:00.000Z',
    uid: PHONE_A,
    state: 'draft',
    ...over,
  } as Record<string, unknown>;
  s.id = `${s.roundId}__${s.teamId}__${s.judgeId}`;
  return s;
};
const scorePath = (s: Record<string, unknown>) => `${COMP}/submissions/${s.id}`;
// Setup only: each save carries the version fields the app adds (versionedSave.ts).
const save = async (db: Db, s: Record<string, unknown>) => setDoc(doc(db, scorePath(s)), await withVersion(env, scorePath(s), s));
const scoresOf = (db: Db, judgeId: string, roundId = PIN_ROUND) =>
  getDocs(
    query(collection(db, `${COMP}/submissions`), where('roundId', '==', roundId), where('judgeId', '==', judgeId)),
  );

// The phone saves a score and marks it "in" on the floor board together.
const saveWithStatus = async (db: Db, s: Record<string, unknown>) => {
  const b = writeBatch(db);
  b.set(doc(db, scorePath(s)), await withVersion(env, scorePath(s), s));
  b.set(doc(db, `${COMP}/rounds/${s.roundId}/status/${s.id}`), {
    roundId: s.roundId,
    teamId: s.teamId,
    judgeId: s.judgeId,
    uid: s.uid,
    savedAt: serverTimestamp(),
  });
  return b.commit();
};

beforeAll(async () => {
  // Its own test database (firebase.rules-test.json, port 8180), so clearing it
  // between tests never touches the preview's practice data on port 8080.
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8180').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-tac-rules',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, COMP), {
      competition: { name: 'Practice competition' },
      liveRounds: { [PIN_ROUND]: true, [OTHER_ROUND]: true },
      pinRounds: { [PIN_ROUND]: true },
      // The rubric copy a PIN round needs (judge-score-limits.rules.test.ts):
      // c1 out of 10, as the scores below use. Setup only.
      rubricLimits: {
        [PIN_ROUND]: {
          ids: ['c1', '_unused2', '_unused3', '_unused4', '_unused5', '_unused6', '_unused7', '_unused8'],
          max: [10, 0, 0, 0, 0, 0, 0, 0],
        },
      },
    });
    await setDoc(doc(db, `rounds/${PIN_ROUND}/judges/${JUDGE_A}`), { pin: '0000' });
    await setDoc(doc(db, `rounds/${PIN_ROUND}/judges/${JUDGE_B}`), { pin: '0000' });
    // Sessions as the PIN sign in leaves them (judge-pin.rules.test.ts).
    const session = (judgeId: string) => ({ judgeId, roundId: PIN_ROUND, startedAt: new Date() });
    await setDoc(doc(db, `judgeSessions/${PHONE_A}`), session(JUDGE_A));
    await setDoc(doc(db, `judgeSessions/${PHONE_B}`), session(JUDGE_B));
    await setDoc(doc(db, `judgeSessions/${PHONE_C}`), session(JUDGE_A));
  });
});

describe('Scores in a round with a PIN list follow the signed in judge', () => {
  it("a judge's phone can save a draft for its own judge, change it, and submit it", async () => {
    const db = judgeDb(PHONE_A);
    await assertSucceeds(save(db, score()));
    await assertSucceeds(save(db, score({ scores: { c1: 9 }, rawTotal: 9 })));
    await assertSucceeds(save(db, score({ state: 'submitted' })));
  });

  it("a judge's phone cannot save a score for another judge", async () => {
    await assertFails(save(judgeDb(PHONE_A), score({ judgeId: JUDGE_B, judgeName: 'Judge B' })));
  });

  it('a phone with no PIN session cannot save any score', async () => {
    await assertFails(save(judgeDb(PHONE_X), score({ uid: PHONE_X })));
  });

  it("a judge's phone cannot change a score another judge saved", async () => {
    const theirs = score({ judgeId: JUDGE_B, judgeName: 'Judge B', uid: PHONE_B });
    await assertSucceeds(save(judgeDb(PHONE_B), theirs));
    await assertFails(save(judgeDb(PHONE_A), { ...theirs, uid: PHONE_A, rawTotal: 0, scores: {} }));
  });

  it('a score must say whether it is a draft or submitted', async () => {
    const { state: _drop, ...noState } = score();
    await assertFails(save(judgeDb(PHONE_A), noState));
    await assertFails(save(judgeDb(PHONE_A), score({ state: 'final' })));
  });

  it("a judge's phone can read its own judge's scores", async () => {
    const db = judgeDb(PHONE_A);
    const mine = score();
    await assertSucceeds(save(db, mine));
    await assertSucceeds(getDoc(doc(db, scorePath(mine))));
    await assertSucceeds(scoresOf(db, JUDGE_A));
  });

  it("a judge's phone cannot read another judge's scores", async () => {
    const theirs = score({ judgeId: JUDGE_B, judgeName: 'Judge B', uid: PHONE_B });
    await assertSucceeds(save(judgeDb(PHONE_B), theirs));
    const db = judgeDb(PHONE_A);
    await assertFails(getDoc(doc(db, scorePath(theirs))));
    await assertFails(scoresOf(db, JUDGE_B));
    await assertFails(getDocs(collection(db, `${COMP}/submissions`)));
  });

  it("a judge's second device can read and change a score the first device saved", async () => {
    const s = score();
    await assertSucceeds(save(judgeDb(PHONE_A), s));
    const db = judgeDb(PHONE_C);
    await assertSucceeds(getDoc(doc(db, scorePath(s))));
    await assertSucceeds(scoresOf(db, JUDGE_A));
    await assertSucceeds(save(db, { ...s, uid: PHONE_C, scores: { c1: 10 }, rawTotal: 10 }));
  });

  it('after signing out, the phone can no longer save or read the scores', async () => {
    const db = judgeDb(PHONE_A);
    const s = score();
    await assertSucceeds(save(db, s));
    await assertFails(deleteDoc(doc(db, `judgeSessions/${PHONE_B}`)));
    await assertSucceeds(deleteDoc(doc(db, `judgeSessions/${PHONE_A}`)));
    await assertFails(save(db, { ...s, rawTotal: 9, scores: { c1: 9 } }));
    await assertFails(getDoc(doc(db, scorePath(s))));
    await assertFails(scoresOf(db, JUDGE_A));
  });

  it('a draft is never marked "in" on the floor board; a submitted score is', async () => {
    const db = judgeDb(PHONE_A);
    await assertFails(saveWithStatus(db, score()));
    await assertSucceeds(saveWithStatus(db, score({ state: 'submitted' })));
  });
});

describe('Rounds without a PIN list keep the per-phone rule', () => {
  it('a phone with no PIN session can save and read its own score', async () => {
    const db = judgeDb(PHONE_X);
    const s = score({ roundId: OTHER_ROUND, judgeId: 'finale-judge', judgeName: 'Finale Judge', uid: PHONE_X });
    delete s.state;
    await assertSucceeds(save(db, s));
    await assertSucceeds(getDoc(doc(db, scorePath(s))));
    await assertFails(getDoc(doc(judgeDb(PHONE_B), scorePath(s))));
  });

  it("a phone signed in to EH Round 1 can still score another round", async () => {
    const s = score({ roundId: OTHER_ROUND, uid: PHONE_A, state: 'submitted' });
    await assertSucceeds(save(judgeDb(PHONE_A), s));
    // Judge A's second device does not own it: in this round the phone does.
    await assertFails(save(judgeDb(PHONE_C), { ...s, uid: PHONE_C }));
  });
});
