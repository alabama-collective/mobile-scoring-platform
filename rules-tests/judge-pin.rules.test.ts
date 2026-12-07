// EH Round 1 judge PIN sign in (docs/eh-round1-data-design.md, "Sign-in").
// A phone records each PIN try in pinAttempts/{judgeId}, then opens
// judgeSessions/{uid}. The rules allow the session only when this phone's
// latest guess matches the staff-only PIN, and a sixth try is refused until
// staff unlock the name. Runs against the test database only
// (npm run test:rules). Practice data only: Judge A, Judge B, PIN 0000.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';

const STAFF = { email: 'staff@example.com', firebase: { sign_in_provider: 'password' } };
const ROUND = 'round-1';
const JUDGE_A = 'judge-a';
const JUDGE_B = 'judge-b';
const PHONE_A = 'phone-a';
const PHONE_B = 'phone-b';
const PIN = '0000';
const WRONG_PIN = '1234';

let env: RulesTestEnvironment;
const staffDb = () => env.authenticatedContext('staff-uid', STAFF).firestore();
const judgeDb = (uid: string) =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
type Db = ReturnType<typeof judgeDb>;

// Step 1: the phone records a try. The guess and the new count save together.
const tryPin = (db: Db, judgeId: string, guess: string, count: number, uid: string) =>
  setDoc(doc(db, `pinAttempts/${judgeId}`), { count, guess, uid, at: serverTimestamp() });

// Step 2: the phone opens its session, the try count goes back to 0, and the
// stored guess is cleared.
const signIn = (db: Db, uid: string, judgeId: string) => {
  const b = writeBatch(db);
  b.set(doc(db, `judgeSessions/${uid}`), { judgeId, roundId: ROUND, startedAt: serverTimestamp() });
  b.update(doc(db, `pinAttempts/${judgeId}`), { count: 0, guess: '' });
  return b.commit();
};

// Five wrong tries lock Judge A's name.
const lockJudgeA = async () => {
  const db = judgeDb(PHONE_A);
  for (let count = 1; count <= 5; count++) {
    await assertSucceeds(tryPin(db, JUDGE_A, WRONG_PIN, count, PHONE_A));
  }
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
    await setDoc(doc(db, `rounds/${ROUND}/judges/${JUDGE_A}`), { pin: PIN });
    await setDoc(doc(db, `rounds/${ROUND}/judges/${JUDGE_B}`), { pin: PIN });
  });
});

describe('Judge PIN sign in', () => {
  it('the correct PIN signs in', async () => {
    const db = judgeDb(PHONE_A);
    await assertSucceeds(tryPin(db, JUDGE_A, PIN, 1, PHONE_A));
    await assertSucceeds(signIn(db, PHONE_A, JUDGE_A));
  });

  it('a wrong PIN is refused', async () => {
    const db = judgeDb(PHONE_A);
    // The try itself saves, so it counts toward the lock.
    await assertSucceeds(tryPin(db, JUDGE_A, WRONG_PIN, 1, PHONE_A));
    await assertFails(signIn(db, PHONE_A, JUDGE_A));
  });

  it('a sixth try is refused, even with the correct PIN', async () => {
    await lockJudgeA();
    const db = judgeDb(PHONE_A);
    await assertFails(tryPin(db, JUDGE_A, PIN, 6, PHONE_A));
    await assertFails(signIn(db, PHONE_A, JUDGE_A));
    // The phone cannot unlock the name itself.
    await assertFails(tryPin(db, JUDGE_A, PIN, 0, PHONE_A));
    await assertFails(updateDoc(doc(db, `pinAttempts/${JUDGE_A}`), { count: 0 }));
    // Only Judge A is locked: Judge B still signs in.
    const dbB = judgeDb(PHONE_B);
    await assertSucceeds(tryPin(dbB, JUDGE_B, PIN, 1, PHONE_B));
    await assertSucceeds(signIn(dbB, PHONE_B, JUDGE_B));
  });

  it('a staff unlock resets the count', async () => {
    await lockJudgeA();
    await assertSucceeds(updateDoc(doc(staffDb(), `pinAttempts/${JUDGE_A}`), { count: 0 }));
    const db = judgeDb(PHONE_A);
    await assertSucceeds(tryPin(db, JUDGE_A, PIN, 1, PHONE_A));
    await assertSucceeds(signIn(db, PHONE_A, JUDGE_A));
  });

  // The admin page's Unlock button (unlockJudgePin in src/services/cloud.ts)
  // sets the count to 0 and clears the stored guess, in one write.
  it("the Unlock button's write is allowed for staff only, and the judge can then sign in", async () => {
    await lockJudgeA();
    const unlock = (db: Db) => updateDoc(doc(db, `pinAttempts/${JUDGE_A}`), { count: 0, guess: '' });
    // A judge's phone cannot make the same write.
    await assertFails(unlock(judgeDb(PHONE_A)));
    // Staff can.
    await assertSucceeds(unlock(staffDb()));
    // The name is unlocked: the correct PIN signs in.
    const db = judgeDb(PHONE_A);
    await assertSucceeds(tryPin(db, JUDGE_A, PIN, 1, PHONE_A));
    await assertSucceeds(signIn(db, PHONE_A, JUDGE_A));
  });

  it('staff cannot unlock a name that has no try record', async () => {
    await assertFails(updateDoc(doc(staffDb(), `pinAttempts/${JUDGE_B}`), { count: 0, guess: '' }));
  });

  // The phone cannot read the try count, so the sign-in screen offers count 1,
  // then 2, up to 5 (judgePinSignIn in src/services/cloud.ts). Only the right
  // one is accepted, and a refused write is not counted.
  it('the phone finds the next count by trying 1 to 5, and refused writes cost no tries', async () => {
    const db = judgeDb(PHONE_A);
    const tryNextCount = async (guess: string) => {
      for (let n = 1; n <= 5; n++) {
        try {
          await tryPin(db, JUDGE_A, guess, n, PHONE_A);
          return n;
        } catch {
          /* refused: not the next count */
        }
      }
      return 0; // all refused: the name is locked
    };
    // Three wrong PINs land on counts 1, 2 and 3, despite the refused writes before each.
    expect(await tryNextCount(WRONG_PIN)).toBe(1);
    expect(await tryNextCount(WRONG_PIN)).toBe(2);
    expect(await tryNextCount(WRONG_PIN)).toBe(3);
    // The fourth try, with the right PIN, lands on count 4 and signs in.
    expect(await tryNextCount(PIN)).toBe(4);
    await assertSucceeds(signIn(db, PHONE_A, JUDGE_A));
    // Five wrong tries after that lock the name: a sixth finds no count.
    await assertSucceeds(deleteDoc(doc(db, `judgeSessions/${PHONE_A}`)));
    for (let i = 1; i <= 5; i++) expect(await tryNextCount(WRONG_PIN)).toBe(i);
    expect(await tryNextCount(PIN)).toBe(0);
    await assertFails(signIn(db, PHONE_A, JUDGE_A));
  });

  // EH Round 1 testing: a phone that lost track of its sign-in, while the
  // database kept it. Each sign-in now first clears this phone's own leftover
  // (judgePinSignIn in src/services/cloud.ts). No rules change: these show the
  // rules already allow exactly that, and nothing more.
  describe('a leftover sign-in on this phone', () => {
    const leaveSignedIn = async (uid: string, judgeId: string) => {
      const db = judgeDb(uid);
      await assertSucceeds(tryPin(db, judgeId, PIN, 1, uid));
      await assertSucceeds(signIn(db, uid, judgeId));
    };

    it('the cause: with a leftover, the correct PIN is refused, and the try still counts', async () => {
      await leaveSignedIn(PHONE_A, JUDGE_A);
      const db = judgeDb(PHONE_A);
      await assertSucceeds(tryPin(db, JUDGE_A, PIN, 1, PHONE_A)); // counted
      await assertFails(signIn(db, PHONE_A, JUDGE_A));
    });

    it('the fix: the phone clears its own leftover, then the correct PIN signs in and the count goes back to 0', async () => {
      await leaveSignedIn(PHONE_A, JUDGE_A);
      const db = judgeDb(PHONE_A);
      await assertSucceeds(deleteDoc(doc(db, `judgeSessions/${PHONE_A}`)));
      await assertSucceeds(tryPin(db, JUDGE_A, PIN, 1, PHONE_A));
      await assertSucceeds(signIn(db, PHONE_A, JUDGE_A));
      // Count back to 0: the next try is count 1 again.
      await assertSucceeds(deleteDoc(doc(db, `judgeSessions/${PHONE_A}`)));
      await assertSucceeds(tryPin(db, JUDGE_A, PIN, 1, PHONE_A));
    });

    it('a phone with no leftover may still clear (nothing to delete)', async () => {
      await assertSucceeds(deleteDoc(doc(judgeDb(PHONE_A), `judgeSessions/${PHONE_A}`)));
    });

    it("a phone can never clear another phone's sign-in: not another judge's, nor the same judge's other device", async () => {
      await leaveSignedIn(PHONE_A, JUDGE_A);
      await leaveSignedIn(PHONE_B, JUDGE_B);
      const otherDevice = 'phone-a2'; // Judge A's second device
      await leaveSignedIn(otherDevice, JUDGE_A);
      const db = judgeDb(PHONE_A);
      await assertFails(deleteDoc(doc(db, `judgeSessions/${PHONE_B}`)));
      await assertFails(deleteDoc(doc(db, `judgeSessions/${otherDevice}`)));
      // Staff still can ("Sign out everywhere").
      await assertSucceeds(deleteDoc(doc(staffDb(), `judgeSessions/${PHONE_B}`)));
    });
  });

  it("a second phone cannot take over a correct PIN another phone entered", async () => {
    const dbA = judgeDb(PHONE_A);
    const dbB = judgeDb(PHONE_B);
    // Phone A enters Judge A's correct PIN but has not signed in yet.
    await assertSucceeds(tryPin(dbA, JUDGE_A, PIN, 1, PHONE_A));
    // Phone B tries to record a try under its own ID while keeping A's guess.
    await assertFails(
      updateDoc(doc(dbB, `pinAttempts/${JUDGE_A}`), { count: 2, uid: PHONE_B, at: serverTimestamp() }),
    );
    await assertFails(signIn(dbB, PHONE_B, JUDGE_A));
    // Phone A still signs in with its own guess.
    await assertSucceeds(signIn(dbA, PHONE_A, JUDGE_A));
    // A second device for the same judge can still sign in with the PIN.
    await assertSucceeds(tryPin(dbB, JUDGE_A, PIN, 1, PHONE_B));
    await assertSucceeds(signIn(dbB, PHONE_B, JUDGE_A));
  });
});
