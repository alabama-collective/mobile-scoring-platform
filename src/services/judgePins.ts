import type { Competition, Judge, Round } from '../types';
import { isFinaleJudge, judgesForRound } from './booths';

// EH Round 1 judge PINs (docs/eh-round1-data-design.md, "Where PINs live").
// A PIN is exactly 4 digits, kept as text so a leading 0 is kept. It is never
// turned into a number.

export const isValidPin = (pin: string): boolean => /^\d{4}$/.test(pin);

export const PIN_HELP = 'A PIN is exactly 4 digits, for example 0427.';
// Shown on a judge's device after staff use "Sign out everywhere".
export const SIGNED_OUT_BY_STAFF = 'You were signed out by staff. Sign in again with your PIN.';

// Keep only digits, at most 4, as staff type.
export const cleanPinInput = (typed: string): string => typed.replace(/\D/g, '').slice(0, 4);

// The judges who can have a PIN: the Round 1 judges on the roster.
export const round1Judges = (comp: Competition): Judge[] => comp.judges.filter((j) => !isFinaleJudge(j));

// Which round the judge phones' PIN screen is for (null: no PIN screen, the
// tap-your-name sign-in). Round 1 first, chosen exactly as before the EH
// finale: a live Round 1 PIN round, or a Draft one while no Round 1 round is
// open, never while a finale round is open. Then the EH finale (Rounds 2 and
// 3 marked as PIN rounds), only while no Round 1 round is open: the open
// finale round if it is a PIN round, or, with none open, the first Draft
// finale PIN round, so judges can sign in before it opens.
export const judgePinRound = (comp: Competition, pinRounds: Record<string, boolean> | undefined): Round | undefined => {
  const pins = pinRounds ?? {};
  const finaleOpen = comp.rounds.find((r) => r.roundType === 'finale' && r.status === 'live');
  const round1Open = comp.rounds.some((r) => r.status === 'live' && r.roundType !== 'finale');
  if (!finaleOpen) {
    const isRound1Pin = (r: Round) => r.roundType !== 'finale' && !!pins[r.id];
    const round1 =
      comp.rounds.find((r) => r.status === 'live' && isRound1Pin(r)) ??
      (round1Open ? undefined : comp.rounds.find((r) => r.status === 'draft' && isRound1Pin(r)));
    if (round1) return round1;
  }
  if (round1Open) return undefined;
  if (finaleOpen) return pins[finaleOpen.id] ? finaleOpen : undefined;
  return comp.rounds.find((r) => r.roundType === 'finale' && r.status === 'draft' && !!pins[r.id]);
};

// The names on a PIN round's sign-in list: Round 1's judges, or the finale
// round's own panel.
export const pinSignInJudges = (comp: Competition, round: Round): Judge[] =>
  round.roundType === 'finale' ? judgesForRound(comp, round) : round1Judges(comp);

// The same name twice makes two identical buttons on the sign-in list.
// Spacing and capitals do not make a name different.
export const sameName = (a: string, b: string): boolean => {
  const key = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();
  return key(a) === key(b);
};

// ---- Signing in with a PIN (docs/eh-round1-data-design.md, "Signing in, in two steps")

// 'not-judge-device': this browser is signed in as staff (or anything other
// than a judge's phone). The rules refuse every try from it, so none is sent,
// and it is never reported as a locked name.
export type PinSignInResult = 'ok' | 'wrong' | 'locked' | 'not-judge-device' | 'offline' | 'error';

// Five wrong tries lock a name.
export const MAX_PIN_TRIES = 5;

const errorCode = (e: unknown): string => (e as { code?: string })?.code || '';
// The database refused the write (the rules said no).
export const isRefusedError = (e: unknown): boolean => errorCode(e).includes('permission-denied');
// No connection: the write never reached a decision.
export const isOfflineError = (e: unknown): boolean => {
  const code = errorCode(e);
  return code.includes('unavailable') || code.includes('network') || code.includes('deadline-exceeded');
};

// The two steps, with the database calls passed in so the rule can be tested.
// - saveTry(n): record a try with count n. Resolves if accepted; throws if not.
// - openSession(): open the session (resets the count). Resolves or throws.
//
// The phone cannot read the try count, so it offers count 1, then 2, up to 5;
// only the next count is accepted, and a refused write is not counted.
//
// "locked" is reported in exactly two cases:
// 1. On a judge's device, the database refuses all 5 counts.
// 2. The 5th wrong try: the try saved as count 5 and the session was refused,
//    so the database has just recorded the lock.
//
// clearOwnSession (step 0): remove this phone's own leftover sign-in first.
// A phone that lost track of its sign-in while the database kept it was
// refused a new one with the correct PIN, and each try counted toward the
// lock. With no signal it returns 'offline' before any try is sent.
export const runPinSignIn = async (opts: {
  isJudgeDevice: boolean;
  clearOwnSession?: () => Promise<void>;
  saveTry: (count: number) => Promise<void>;
  openSession: () => Promise<void>;
  onError?: (e: unknown) => void;
}): Promise<PinSignInResult> => {
  if (!opts.isJudgeDevice) return 'not-judge-device';
  try {
    await opts.clearOwnSession?.();
    let saved = 0;
    for (let n = 1; n <= MAX_PIN_TRIES && !saved; n++) {
      try {
        await opts.saveTry(n);
        saved = n;
      } catch (e) {
        if (!isRefusedError(e)) throw e;
      }
    }
    if (!saved) return 'locked';
    try {
      await opts.openSession();
      return 'ok';
    } catch (e) {
      if (!isRefusedError(e)) throw e;
      return saved >= MAX_PIN_TRIES ? 'locked' : 'wrong';
    }
  } catch (e) {
    if (isOfflineError(e)) return 'offline';
    opts.onError?.(e);
    return 'error';
  }
};
