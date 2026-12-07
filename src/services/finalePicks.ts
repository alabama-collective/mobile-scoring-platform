import type { Competition, JudgeScoreSubmission, Round, Team } from '../types';
import { computeTeamSummaries } from './scoring';

// EH Pitch Finale: staff pick a finale round's teams by hand (Round 2's Top
// 10, Round 3's Top 5) from the round before it, ranked by that round's
// totals (the same totals as Live Results). Nothing advances on its own, and
// there is no tie vote: equal totals simply show as equal scores.

export interface PickRow {
  team: Team;
  score: number;
  picked: boolean;
}

export const previousRound = (comp: Competition, round: Round): Round | undefined => {
  const i = comp.rounds.findIndex((r) => r.id === round.id);
  return i > 0 ? comp.rounds[i - 1] : undefined;
};

export const pickList = (comp: Competition, round: Round, subs: JudgeScoreSubmission[]): PickRow[] => {
  const before = previousRound(comp, round);
  if (!before) return [];
  const picked = new Set(round.teamIds ?? []);
  return computeTeamSummaries(
    comp,
    before,
    subs.filter((s) => s.roundId === before.id)
  )
    .map((s) => ({ team: s.team, score: s.finalScore, picked: picked.has(s.team.id) }))
    .sort((a, b) => b.score - a.score);
};
