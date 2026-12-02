import type { Competition, Judge } from '../types';
import { isFinaleJudge } from './booths';

// EH Round 1 judge PINs (docs/eh-round1-data-design.md, "Where PINs live").
// A PIN is exactly 4 digits, kept as text so a leading 0 is kept. It is never
// turned into a number.

export const isValidPin = (pin: string): boolean => /^\d{4}$/.test(pin);

export const PIN_HELP = 'A PIN is exactly 4 digits, for example 0427.';

// Keep only digits, at most 4, as staff type.
export const cleanPinInput = (typed: string): string => typed.replace(/\D/g, '').slice(0, 4);

// The judges who can have a PIN: the Round 1 judges on the roster.
export const round1Judges = (comp: Competition): Judge[] => comp.judges.filter((j) => !isFinaleJudge(j));

// The same name twice makes two identical buttons on the sign-in list.
// Spacing and capitals do not make a name different.
export const sameName = (a: string, b: string): boolean => {
  const key = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();
  return key(a) === key(b);
};
