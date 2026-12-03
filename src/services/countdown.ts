// EH Round 1 countdown (docs/eh-round1-data-design.md, "Countdown"). Plain
// functions, so they can be tested. Days left only, never hours or minutes,
// counted in Central calendar days from the round's closeAt. The colours come
// from days left, so they follow closeAt if staff move it; for Jan 5 they are
// green Dec 18 to 23, orange Dec 24 to 29, red Dec 30 to Jan 5. Yellow is a
// judge with grace after the close time.
import { formatCentral, utcToCentral } from './closeTime';

export type CountdownTone = 'green' | 'orange' | 'red' | 'yellow' | 'closed';

export interface Countdown {
  tone: CountdownTone;
  headline: string;
  note: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Which Central calendar day a moment falls on, as a whole day number.
const centralDay = (ms: number) => {
  const [y, m, d] = utcToCentral(new Date(ms).toISOString()).date.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};

// How far the database's clock is ahead of the phone's (ms). Add it to the
// phone's time to get the database's.
export const clockOffset = (serverMs: number, phoneMs: number): number => serverMs - phoneMs;

export const countdownFor = (opts: { closeAt: string; graceUntil?: string | null; nowMs: number }): Countdown => {
  const closeMs = Date.parse(opts.closeAt);
  const due = formatCentral(opts.closeAt, 'long');
  if (opts.nowMs >= closeMs) {
    const graceMs = opts.graceUntil ? Date.parse(opts.graceUntil) : NaN;
    if (opts.nowMs < graceMs) {
      return {
        tone: 'yellow',
        headline: `Extra time: due ${formatCentral(opts.graceUntil!, 'short-no-year')}`,
        // Past tense, so it never reads as a second due date under the
        // extra time.
        note: `Scores were due ${due}. The TAC team gave you extra time.`,
      };
    }
    return { tone: 'closed', headline: 'Scoring is closed', note: `Scores were due ${due}.` };
  }
  const days = centralDay(closeMs) - centralDay(opts.nowMs);
  const headline =
    days <= 0 ? `Due today by ${formatCentral(opts.closeAt, 'time')}` : days === 1 ? '1 day left' : `${days} days left`;
  const tone: CountdownTone = days >= 13 ? 'green' : days >= 7 ? 'orange' : 'red';
  return { tone, headline, note: `Scores are due ${due}.` };
};

// A judge's phone reads the round's record: the close time, and its own
// grace time only (graceUntil is judge id -> time). A value that is not a
// time counts as none, as in firestore.rules.
type TimeLike = { toDate: () => Date };
const isoOf = (t: unknown): string | null =>
  t && typeof (t as TimeLike).toDate === 'function' ? (t as TimeLike).toDate().toISOString() : null;
export const deadlineFromRound = (
  data: Record<string, unknown> | undefined,
  judgeId: string
): { closeAt: string | null; graceUntil: string | null } => ({
  closeAt: isoOf(data?.closeAt),
  graceUntil: isoOf((data?.graceUntil as Record<string, unknown> | undefined)?.[judgeId]),
});
