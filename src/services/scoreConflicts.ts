// Two devices, one judge (PIN rounds): a save the database refused because it
// started from an out-of-date version. mine is what this device tried to save
// (the judge's typing, kept so they can apply it again); newer is what the
// database holds. Kept on this device only, so a refresh doesn't lose the
// typing; signing out removes it.
import type { JudgeScoreSubmission } from '../types';

export interface ScoreConflict {
  mine: JudgeScoreSubmission;
  newer: JudgeScoreSubmission | null;
}
export type Conflicts = Record<string, ScoreConflict>;

export const CONFLICTS_KEY = 'tac-score-conflicts';

export function readConflicts(): Conflicts {
  try {
    return typeof localStorage === 'undefined' ? {} : JSON.parse(localStorage.getItem(CONFLICTS_KEY) || '{}');
  } catch {
    return {};
  }
}

export function writeConflicts(conflicts: Conflicts): void {
  try {
    if (Object.keys(conflicts).length) localStorage.setItem(CONFLICTS_KEY, JSON.stringify(conflicts));
    else localStorage.removeItem(CONFLICTS_KEY);
  } catch {
    /* storage full or blocked: the conflict still shows until the page closes */
  }
}

// A refused save joins the kept conflicts. An offline chain is refused save
// by save: keep the latest typing, with the newest answer from the database.
export const withConflict = (conflicts: Conflicts, mine: JudgeScoreSubmission, newer: JudgeScoreSubmission | null): Conflicts => {
  const had = conflicts[mine.id];
  const keep = had && (had.mine.version ?? 0) > (mine.version ?? 0) ? had.mine : mine;
  return { ...conflicts, [mine.id]: { mine: keep, newer } };
};

export const withoutConflict = (conflicts: Conflicts, id: string): Conflicts => {
  const { [id]: _gone, ...rest } = conflicts;
  return rest;
};
