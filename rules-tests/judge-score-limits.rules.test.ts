// EH Round 1 score rules (docs/eh-round1-data-design.md, "Database rules for
// scores"). In a PIN round the database refuses a category above its points,
// a total that doesn't add up, a submitted score missing a category, a judge
// not on the Round 1 list, and a save after the round's close time. Rounds
// that aren't PIN rounds keep today's rules. Runs against the practice
// database only (npm run test:rules). Practice data only: Judge A, Judge B,
// Judge C, PIN 0000.
//
// Each test first saves a valid score (accepted), then changes one thing
// (refused), so a refusal can only come from the rule under test.
//
// The close time: the rules compare with the database's own clock, which a
// test cannot move, so "before the close time" is one day from now. A fixed
// date (Jan 5, 2027) would make these tests fail after that day. The real
// value is checked in src/test/close-time.test.ts.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { Timestamp, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { withVersion } from './versionedSave';
import { EH_ROUND1_RUBRIC } from '../src/services/ehUpload';
import { rubricLimitsFor } from '../src/services/judgeScores';
import type { Round } from '../src/types';

const COMP = 'competitions/main';
const PIN_ROUND = 'round-1';
const OTHER_ROUND = 'round-2';
const STAFF = { email: 'staff@example.com', firebase: { sign_in_provider: 'password' } };
const DAY_MS = 24 * 60 * 60 * 1000;

// The rubric copy: c1 out of 10, c2 out of 5, then 6 unused slots.
const RUBRIC_COPY = {
  ids: ['c1', 'c2', '_unused3', '_unused4', '_unused5', '_unused6', '_unused7', '_unused8'],
  max: [10, 5, 0, 0, 0, 0, 0, 0],
};

let env: RulesTestEnvironment;
const judgeDb = (uid: string) =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const staffDb = () => env.authenticatedContext('staff-uid', STAFF).firestore();
type Db = ReturnType<typeof judgeDb>;

const score = (over: Record<string, unknown> = {}) => {
  const s = {
    judgeId: 'judge-a',
    judgeName: 'Judge A',
    teamId: 'team-example-1',
    roundId: PIN_ROUND,
    scores: { c1: 8, c2: 5 },
    rawTotal: 13,
    submittedAt: '2026-12-18T15:00:00.000Z',
    uid: 'phone-a',
    state: 'submitted',
    ...over,
  } as Record<string, unknown>;
  s.id = `${s.roundId}__${s.teamId}__${s.judgeId}`;
  return s;
};
// Setup only: each save carries the version fields the app adds (versionedSave.ts).
const save = async (db: Db, s: Record<string, unknown>) => {
  const path = `${COMP}/submissions/${s.id}`;
  return setDoc(doc(db, path), await withVersion(env, path, s));
};
const phoneA = () => judgeDb('phone-a');

// Set up with the rules off, as staff and the PIN sign-in leave things.
const seed = (setup: { rubricCopy?: boolean; closeAtMs?: number | null } = {}) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, COMP), {
      competition: { name: 'Practice competition' },
      liveRounds: { [PIN_ROUND]: true, [OTHER_ROUND]: true },
      pinRounds: { [PIN_ROUND]: true },
      ...(setup.rubricCopy === false ? {} : { rubricLimits: { [PIN_ROUND]: RUBRIC_COPY } }),
    });
    const closeAtMs = setup.closeAtMs === undefined ? Date.now() + DAY_MS : setup.closeAtMs;
    if (closeAtMs !== null) await setDoc(doc(db, `rounds/${PIN_ROUND}`), { closeAt: Timestamp.fromMillis(closeAtMs) });
    // Judges A and B are on the Round 1 list. Judge C is not.
    await setDoc(doc(db, `rounds/${PIN_ROUND}/judges/judge-a`), { pin: '0000' });
    await setDoc(doc(db, `rounds/${PIN_ROUND}/judges/judge-b`), { pin: '0000' });
    const session = (judgeId: string) => ({ judgeId, roundId: PIN_ROUND, startedAt: new Date() });
    await setDoc(doc(db, 'judgeSessions/phone-a'), session('judge-a'));
    await setDoc(doc(db, 'judgeSessions/phone-b'), session('judge-b'));
    // Judge C's phone has a session record (for example, left from before
    // staff removed Judge C from the list).
    await setDoc(doc(db, 'judgeSessions/phone-c'), session('judge-c'));
  });

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8180').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-tac-rules',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

describe('PIN round score rules', () => {
  it('1. a category score above its points is refused', async () => {
    await assertSucceeds(save(phoneA(), score({ scores: { c1: 10, c2: 5 }, rawTotal: 15 })));
    await assertFails(save(phoneA(), score({ scores: { c1: 11, c2: 5 }, rawTotal: 16 })));
    // Also refused: below 0, not a whole number, and a key that is not a category.
    await assertFails(save(phoneA(), score({ scores: { c1: -1, c2: 5 }, rawTotal: 4 })));
    await assertFails(save(phoneA(), score({ scores: { c1: 7.5, c2: 5 }, rawTotal: 12.5 })));
    await assertFails(save(phoneA(), score({ scores: { c1: 8, c2: 5, c9: 0 }, rawTotal: 13 })));
  });

  it("2. a total that doesn't add up is refused; in a draft a missing category counts as 0", async () => {
    await assertSucceeds(save(phoneA(), score({ rawTotal: 13 })));
    await assertFails(save(phoneA(), score({ rawTotal: 14 })));
    await assertSucceeds(save(phoneA(), score({ state: 'draft', scores: { c1: 8 }, rawTotal: 8 })));
    await assertFails(save(phoneA(), score({ state: 'draft', scores: { c1: 8 }, rawTotal: 9 })));
  });

  it('3. a submitted score missing a category is refused, while a draft may be partial', async () => {
    await assertSucceeds(save(phoneA(), score({ state: 'submitted', scores: { c1: 8, c2: 5 }, rawTotal: 13 })));
    await assertFails(save(phoneA(), score({ state: 'submitted', scores: { c1: 8 }, rawTotal: 8 })));
    await assertSucceeds(save(phoneA(), score({ state: 'draft', scores: { c1: 8 }, rawTotal: 8 })));
    await assertSucceeds(save(phoneA(), score({ state: 'draft', scores: {}, rawTotal: 0 })));
  });

  it('4. a score from a judge not on the Round 1 list is refused', async () => {
    await assertSucceeds(save(phoneA(), score()));
    const judgeC = score({ judgeId: 'judge-c', judgeName: 'Judge C', uid: 'phone-c' });
    await assertFails(save(judgeDb('phone-c'), judgeC));
  });

  it("5. a score saved after the round's close time is refused; staff can still correct it", async () => {
    await assertSucceeds(save(phoneA(), score()));
    await env.clearFirestore();
    await seed({ closeAtMs: Date.now() - 60 * 1000 });
    await assertFails(save(phoneA(), score()));
    await assertFails(save(phoneA(), score({ state: 'draft', scores: { c1: 8 }, rawTotal: 8 })));
    // Staff correcting a score after the close time: today's behaviour.
    await assertSucceeds(save(staffDb(), score({ scores: { c1: 9, c2: 5 }, rawTotal: 14 })));
  });

  it('6. a PIN-round score is refused when the round has no rubric copy', async () => {
    await env.clearFirestore();
    await seed({ rubricCopy: false });
    await assertFails(save(phoneA(), score()));
  });

  it('a round with no close time set has no deadline', async () => {
    await env.clearFirestore();
    await seed({ closeAtMs: null });
    await assertSucceeds(save(phoneA(), score()));
  });
});

describe('The EH Round 1 rubric (25, 20, 15, 15 and 25 points)', () => {
  // The rubric copy the EH upload saves (ehCompetitionUpdate).
  const ehCopy = rubricLimitsFor({ rubric: EH_ROUND1_RUBRIC } as Round)!;
  const full = { 'eh-impact': 25, 'eh-innovation': 20, 'eh-venture': 15, 'eh-app': 15, 'eh-design': 25 };
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), COMP), { [`rubricLimits.${PIN_ROUND}`]: ehCopy });
    });
  });

  it('9. full marks (100) are accepted; 26 in a 25-point category is refused', async () => {
    await assertSucceeds(save(phoneA(), score({ scores: full, rawTotal: 100 })));
    await assertFails(save(phoneA(), score({ scores: { ...full, 'eh-impact': 26 }, rawTotal: 101 })));
    await assertFails(save(phoneA(), score({ scores: { ...full, 'eh-innovation': 21 }, rawTotal: 101 })));
    await assertFails(save(phoneA(), score({ scores: { ...full, 'eh-app': 16 }, rawTotal: 101 })));
    // A total that doesn't add up is still refused.
    await assertFails(save(phoneA(), score({ scores: full, rawTotal: 99 })));
  });
});

describe("Rounds that aren't PIN rounds keep today's rules", () => {
  it('7. a round-2 score with a category over 10 and a wrong total is still accepted', async () => {
    const s = score({ roundId: OTHER_ROUND, judgeId: 'finale-judge', judgeName: 'Finale Judge', uid: 'phone-x', scores: { c1: 99 }, rawTotal: 1 });
    delete s.state;
    await assertSucceeds(save(judgeDb('phone-x'), s));
  });
});

describe('The round record that holds the close time', () => {
  it('8. staff set closeAt; a judge can read it but not change it', async () => {
    const closeAt = Timestamp.fromDate(new Date('2027-01-05T23:00:00Z'));
    await assertSucceeds(setDoc(doc(staffDb(), `rounds/${PIN_ROUND}`), { closeAt, updatedAt: serverTimestamp() }));
    await assertSucceeds(getDoc(doc(phoneA(), `rounds/${PIN_ROUND}`)));
    await assertFails(updateDoc(doc(phoneA(), `rounds/${PIN_ROUND}`), { closeAt: Timestamp.fromMillis(Date.now() + 365 * DAY_MS) }));
    // Only closeAt and updatedAt, and closeAt must be a time.
    await assertFails(setDoc(doc(staffDb(), `rounds/${PIN_ROUND}`), { closeAt, pin: '0000' }));
    await assertFails(setDoc(doc(staffDb(), `rounds/${PIN_ROUND}`), { closeAt: '2027-01-05T23:00:00Z' }));
  });
});
