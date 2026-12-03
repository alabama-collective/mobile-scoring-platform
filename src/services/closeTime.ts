// EH Round 1 close time (docs/eh-round1-data-design.md, "Key dates"). Staff
// type and read the time in Central time; it is stored in UTC. Daylight saving
// is handled by the browser's own time zone data (Intl), with no library:
// CST is UTC-6, CDT is UTC-5.

export const CENTRAL = 'America/Chicago';

const parts = (ms: number) => {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: CENTRAL,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), mi: get('minute') };
};

// How far Central wall-clock time is from UTC at this moment, in ms.
const centralOffsetMs = (ms: number) => {
  const c = parts(ms);
  return Date.UTC(c.y, c.m - 1, c.d, c.h, c.mi) - Math.floor(ms / 60000) * 60000;
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;

// '2027-01-05', '17:00' (Central) -> '2027-01-05T23:00:00.000Z'.
// Null for a blank or impossible date or time.
export const centralToUtc = (date: string, time: string): string | null => {
  const dm = DATE_RE.exec(date.trim());
  const tm = TIME_RE.exec(time.trim());
  if (!dm || !tm) return null;
  const [y, m, d, h, mi] = [+dm[1], +dm[2], +dm[3], +tm[1], +tm[2]];
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, m - 1, d, h, mi);
  if (new Date(wall).getUTCDate() !== d) return null; // e.g. February 30
  // Guess with the offset at that moment, then correct once near a daylight
  // saving change.
  let ms = wall - centralOffsetMs(wall);
  ms = wall - centralOffsetMs(ms);
  return new Date(ms).toISOString();
};

// '2027-01-05T23:00:00.000Z' -> { date: '2027-01-05', time: '17:00' } (Central).
export const utcToCentral = (iso: string): { date: string; time: string } => {
  const c = parts(Date.parse(iso));
  const two = (n: number) => String(n).padStart(2, '0');
  return { date: `${c.y}-${two(c.m)}-${two(c.d)}`, time: `${two(c.h)}:${two(c.mi)}` };
};

// '2027-01-05T23:00:00.000Z' -> 'Tue, Jan 5, 2027, 5:00 PM CT'.
export const formatCentral = (iso: string): string =>
  `${new Intl.DateTimeFormat('en-US', {
    timeZone: CENTRAL,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso))} CT`;

// The grace period ends the day after the close time, at 11:59 PM Central
// (docs/eh-round1-data-design.md, "Key dates"): Jan 5, 5:00 PM CT gives
// Wed Jan 6, 11:59 PM CT, which is 2027-01-07T05:59:00.000Z.
export const graceEndFor = (closeAtIso: string): string => {
  const { date } = utcToCentral(closeAtIso);
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return centralToUtc(next, '23:59')!;
};
