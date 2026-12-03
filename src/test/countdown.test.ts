import { describe, it, expect, afterEach } from 'vitest';
import { clockOffset, countdownFor, deadlineFromRound } from '../services/countdown';

// EH Round 1 countdown (docs/eh-round1-data-design.md, "Countdown"): days
// left only, in Central calendar days from closeAt. Green Dec 18 to 23,
// orange Dec 24 to 29, red Dec 30 to Jan 5, yellow for a judge with grace.
const CLOSE_AT = '2027-01-05T23:00:00.000Z'; // Tue Jan 5, 5:00 PM CT
const GRACE = '2027-01-07T05:59:00.000Z'; // Wed Jan 6, 11:59 PM CT
// A moment given in Central time (CST, UTC-6, all of these dates).
const ct = (date: string, time: string) => Date.parse(`${date}T${time}:00-06:00`);
const at = (date: string, time: string, graceUntil: string | null = null) =>
  countdownFor({ closeAt: CLOSE_AT, graceUntil, nowMs: ct(date, time) });

describe('Countdown colours by Central date', () => {
  it('green from December 18 to 23', () => {
    expect(at('2026-12-18', '09:00')).toMatchObject({ tone: 'green', headline: '18 days left' });
    expect(at('2026-12-23', '23:59')).toMatchObject({ tone: 'green', headline: '13 days left' });
    // Earlier than Dec 18 is green too.
    expect(at('2026-12-10', '12:00')).toMatchObject({ tone: 'green', headline: '26 days left' });
  });

  it('orange from December 24 to 29', () => {
    expect(at('2026-12-24', '00:00')).toMatchObject({ tone: 'orange', headline: '12 days left' });
    expect(at('2026-12-29', '23:59')).toMatchObject({ tone: 'orange', headline: '7 days left' });
  });

  it('red from December 30 to January 5', () => {
    expect(at('2026-12-30', '00:00')).toMatchObject({ tone: 'red', headline: '6 days left' });
    expect(at('2027-01-04', '12:00')).toMatchObject({ tone: 'red', headline: '1 day left' });
  });

  it('on the last day: "Due today by 5:00 PM CT", up to the close time', () => {
    expect(at('2027-01-05', '08:00')).toMatchObject({ tone: 'red', headline: 'Due today by 5:00 PM CT' });
    expect(at('2027-01-05', '16:59')).toMatchObject({ tone: 'red', headline: 'Due today by 5:00 PM CT' });
  });

  it('never shows hours or minutes before the last day', () => {
    for (const d of ['2026-12-18', '2026-12-24', '2026-12-30', '2027-01-04']) {
      expect(at(d, '16:00').headline).toMatch(/^\d+ days? left$/);
    }
  });
});

describe('The note under the box', () => {
  it('is built from closeAt', () => {
    expect(at('2026-12-18', '09:00').note).toBe('Scores are due Tuesday, January 5 at 5:00 PM CT.');
  });
});

describe('After the close time', () => {
  it('a judge without grace: scoring is closed', () => {
    expect(at('2027-01-05', '17:00')).toMatchObject({
      tone: 'closed',
      headline: 'Scoring is closed',
      note: 'Scores were due Tuesday, January 5 at 5:00 PM CT.',
    });
  });

  it('a judge with grace: yellow, extra time until Wed, Jan 6, 11:59 PM CT', () => {
    const extra = {
      tone: 'yellow',
      headline: 'Extra time: due Wed, Jan 6, 11:59 PM CT',
      // Never "Scores are due Jan 5" under a Jan 6 headline.
      note: 'Scores were due Tuesday, January 5 at 5:00 PM CT. The TAC team gave you extra time.',
    };
    expect(at('2027-01-05', '17:00', GRACE)).toMatchObject(extra);
    expect(at('2027-01-06', '23:58', GRACE)).toMatchObject(extra);
  });

  it('after the grace time: closed for everyone', () => {
    expect(at('2027-01-07', '00:00', GRACE)).toMatchObject({ tone: 'closed', headline: 'Scoring is closed' });
  });

  it('grace before the close time changes nothing', () => {
    expect(at('2027-01-04', '12:00', GRACE)).toMatchObject({ tone: 'red', headline: '1 day left' });
  });
});

describe('Central days, not the phone’s', () => {
  const realTZ = process.env.TZ;
  afterEach(() => {
    process.env.TZ = realTZ;
  });

  it('a phone in California at 11:00 PM on Dec 23 is already Dec 24 in Central: orange', () => {
    process.env.TZ = 'America/Los_Angeles';
    const nowMs = Date.parse('2026-12-23T23:00:00-08:00');
    expect(new Date(nowMs).getDate()).toBe(23); // the phone's own date
    expect(countdownFor({ closeAt: CLOSE_AT, nowMs })).toMatchObject({ tone: 'orange', headline: '12 days left' });
  });
});

describe("The database's clock", () => {
  it('clockOffset is how far the database is ahead of the phone', () => {
    expect(clockOffset(1_000_600_000, 1_000_000_000)).toBe(600_000);
    expect(clockOffset(1_000_000_000, 1_000_600_000)).toBe(-600_000);
  });

  it('a phone 10 minutes slow reads 4:55 PM, but the database says 5:05 PM: closed', () => {
    const phone = ct('2027-01-05', '16:55');
    const offset = clockOffset(ct('2027-01-05', '17:05'), phone);
    expect(countdownFor({ closeAt: CLOSE_AT, nowMs: phone }).tone).toBe('red');
    expect(countdownFor({ closeAt: CLOSE_AT, nowMs: phone + offset })).toMatchObject({ tone: 'closed' });
  });
});

describe('From the close time to the end of January 6, checked every 30 minutes', () => {
  const steps: number[] = [];
  for (let t = ct('2027-01-05', '17:00'); t <= ct('2027-01-07', '00:00'); t += 30 * 60 * 1000) steps.push(t);

  it('without grace: always closed, never yellow, never days left or "Due today"', () => {
    for (const nowMs of steps) {
      const c = countdownFor({ closeAt: CLOSE_AT, nowMs });
      expect(c.tone).toBe('closed');
      expect(c.headline).toBe('Scoring is closed');
      expect(`${c.headline} ${c.note}`).not.toMatch(/days? left|Due today|Extra time/);
    }
  });

  it('with grace: yellow until 11:59 PM CT on January 6, then closed', () => {
    for (const nowMs of steps) {
      const c = countdownFor({ closeAt: CLOSE_AT, graceUntil: GRACE, nowMs });
      expect(c.tone).toBe(nowMs < Date.parse(GRACE) ? 'yellow' : 'closed');
      expect(`${c.headline} ${c.note}`).not.toMatch(/days? left|Due today/);
    }
  });
});

describe("Each judge's phone reads only its own grace from the round record", () => {
  const time = (iso: string) => ({ toDate: () => new Date(iso) });
  const round = { closeAt: time(CLOSE_AT), graceUntil: { 'judge-a': time(GRACE) } };

  it('judge A, given grace, gets the grace time', () => {
    expect(deadlineFromRound(round, 'judge-a')).toEqual({ closeAt: CLOSE_AT, graceUntil: GRACE });
  });

  it('judge B, not given grace, gets none', () => {
    expect(deadlineFromRound(round, 'judge-b')).toEqual({ closeAt: CLOSE_AT, graceUntil: null });
  });

  it('an entry that is not a time is ignored', () => {
    expect(deadlineFromRound({ ...round, graceUntil: { 'judge-a': 'tomorrow' } }, 'judge-a').graceUntil).toBeNull();
  });

  it('a round record with no close time or grace', () => {
    expect(deadlineFromRound(undefined, 'judge-a')).toEqual({ closeAt: null, graceUntil: null });
  });
});
