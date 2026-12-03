import { describe, it, expect } from 'vitest';
import { centralToUtc, formatCentral, utcToCentral } from '../services/closeTime';

// EH Round 1 close time (docs/eh-round1-data-design.md, "Key dates"): staff
// type and read it in Central time; it is stored in UTC.

describe('Close time in Central time', () => {
  it("Jan 5, 2027 at 5:00 PM CT is the design's 2027-01-05T23:00:00Z", () => {
    expect(centralToUtc('2027-01-05', '17:00')).toBe('2027-01-05T23:00:00.000Z');
  });

  it('shows the stored time back in Central', () => {
    expect(utcToCentral('2027-01-05T23:00:00.000Z')).toEqual({ date: '2027-01-05', time: '17:00' });
    expect(formatCentral('2027-01-05T23:00:00.000Z')).toBe('Tue, Jan 5, 2027, 5:00 PM CT');
  });

  it('round-trips, including just after midnight', () => {
    for (const [d, t] of [
      ['2027-01-05', '17:00'],
      ['2027-01-06', '23:59'],
      ['2026-12-18', '00:05'],
    ]) {
      expect(utcToCentral(centralToUtc(d, t)!)).toEqual({ date: d, time: t });
    }
  });

  it('uses daylight saving time (CDT, UTC-5) in summer', () => {
    expect(centralToUtc('2027-07-05', '17:00')).toBe('2027-07-05T22:00:00.000Z');
  });

  it('refuses a blank, malformed or impossible date or time', () => {
    expect(centralToUtc('', '17:00')).toBeNull();
    expect(centralToUtc('2027-01-05', '')).toBeNull();
    expect(centralToUtc('01/05/2027', '17:00')).toBeNull();
    expect(centralToUtc('2027-02-30', '10:00')).toBeNull();
    expect(centralToUtc('2027-01-05', '25:00')).toBeNull();
  });
});
