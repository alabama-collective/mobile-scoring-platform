import type { BoothDetails, Competition, Judge, Round, Team } from '../types';
import { teamsInRound } from './finalists';

// MSP-47, MSP-38, MSP-48 and Steph's stories B, C and D: who judges what.
// Round 1 has booths. Each Round 1 judge has one booth and scores only the
// teams in it. The finale has its own judge list, with no booth.

export const NO_BOOTH = '';

// The booth list lives on the Round 1 (booth) round, in the "Booths" section
// of Competition Rounds.
export const boothList = (comp: Competition): string[] =>
  comp.rounds.find((r) => r.roundType === 'booth')?.boothCategories ?? [];

// EH Round 1 has no booths: every judge scores every team, in one group named
// "Round 1". When Round 1 is a PIN round, staff screens and the export say
// nothing about booths. Rounds that aren't PIN rounds keep their booths.
export const boothsHidden = (comp: Competition, pinRounds: Record<string, boolean> | undefined): boolean => {
  const round1 = comp.rounds.find((r) => r.roundType === 'booth');
  return !!round1 && !!pinRounds?.[round1.id];
};

export const isFinaleJudge = (judge: Judge): boolean => judge.roster === 'finale';

// EH finale: each finale round has its own panel. A finale judge with no
// rounds set judges every finale round, as before.
export const onFinalePanel = (judge: Judge, round: Round): boolean =>
  isFinaleJudge(judge) && (!judge.roundIds || judge.roundIds.includes(round.id));

// Steph, Oct 20: booths are named "Booth 1" to "Booth 10", with the category
// and the location (for example "Level 2, Bay 14") as separate fields.
export const boothDetails = (comp: Competition, booth: string): BoothDetails =>
  comp.rounds.find((r) => r.roundType === 'booth')?.boothDetails?.[booth] ?? {};

// "Booth 1 · HealthTech & Bio", or just "Booth 1" when it has no category.
export const boothLabel = (comp: Competition, booth: string): string => {
  const { category } = boothDetails(comp, booth);
  return category ? `${booth} · ${category}` : booth;
};

export const setBoothDetails = (comp: Competition, booth: string, details: BoothDetails): Competition => ({
  ...comp,
  rounds: comp.rounds.map((r) =>
    r.roundType === 'booth' ? { ...r, boothDetails: { ...(r.boothDetails ?? {}), [booth]: details } } : r
  ),
});

// The judges who score a round: Round 1 judges for the booth round, the
// finale judge list for the finale.
export const judgesForRound = (comp: Competition, round: Round | undefined): Judge[] =>
  comp.judges.filter((j) => (round?.roundType === 'finale' ? onFinalePanel(j, round) : !isFinaleJudge(j)));

// The teams a judge scores in a round. Round 1: only their booth (none if
// they have no booth). Finale: every team in the finale.
// Wednesday test, Oct 21: the judge sign-in list. Once Round 1 is closed or
// the finale is open, only finale judges can pick a name. Before that, both
// lists show, so a finale judge who arrives early can still sign in.
export const judgesToSignIn = (comp: Competition): Judge[] => {
  const finaleTime = comp.rounds.some(
    (r) => (r.roundType === 'booth' && r.status === 'completed') || (r.roundType === 'finale' && r.status === 'live')
  );
  return finaleTime ? comp.judges.filter(isFinaleJudge) : comp.judges;
};

export const teamsForJudge = (comp: Competition, round: Round, judge: Judge | undefined): Team[] => {
  if (!judge) return [];
  // Story A: the finale has only the booth winners (the finalists), or the
  // teams staff picked for this round; only judges on its panel score it.
  if (round.roundType === 'finale') return onFinalePanel(judge, round) ? teamsInRound(comp, round) : [];
  if (isFinaleJudge(judge) || !judge.boothAssigned) return [];
  return comp.teams.filter((t) => t.boothCategory === judge.boothAssigned);
};

// The judges expected to score a team in a round. Live Results counts a
// score as missing only for these judges.
export const judgesForTeam = (comp: Competition, round: Round | undefined, team: Team): Judge[] =>
  judgesForRound(comp, round).filter(
    (j) => round?.roundType === 'finale' || (!!j.boothAssigned && j.boothAssigned === team.boothCategory)
  );

// The live rounds a judge's screen offers (story D): Round 1 judges only
// Round 1, finale judges only the finale rounds on their panel. With no
// judge picked yet, every live round.
export const liveRoundsForJudge = (comp: Competition, judge: Judge | undefined): Round[] =>
  comp.rounds.filter(
    (r) =>
      r.status === 'live' &&
      (!judge || (r.roundType === 'finale' ? onFinalePanel(judge, r) : !isFinaleJudge(judge)))
  );

// Opening any finale round turns PIN sign-in off on every judge's phone (the
// judge screen follows the finale). So while a PIN round is open, no finale
// round may open: Round 1 judging is never cut off by mistake.
export const finaleOpenBlocked = (comp: Competition, pinRounds: Record<string, boolean> | undefined, roundId: string): boolean =>
  comp.rounds.find((r) => r.id === roundId)?.roundType === 'finale' &&
  comp.rounds.some((r) => r.roundType !== 'finale' && r.status === 'live' && !!pinRounds?.[r.id]);

export const FINALE_OPEN_BLOCKED =
  "Round 1 is open with PIN sign-in. Close Round 1 first: opening a finale round would sign every Round 1 judge's phone out of PIN sign-in.";

// EH finale: one finale round open at a time, so judges on both panels
// always land on the right round. Opening a finale round while another is
// open is refused; Round 1 is never affected.
export const otherFinaleOpen = (comp: Competition, roundId: string): Round | undefined =>
  comp.rounds.find((r) => r.id === roundId)?.roundType === 'finale'
    ? comp.rounds.find((r) => r.roundType === 'finale' && r.status === 'live' && r.id !== roundId)
    : undefined;

export const otherFinaleOpenMessage = (open: Round): string =>
  `Close "${open.name}" first. Only one finale round can be open at a time.`;

export const isJudgeExpected = (comp: Competition, round: Round | undefined, team: Team, judge: Judge): boolean =>
  judgesForTeam(comp, round, team).some((j) => j.id === judge.id);

export interface BoothUsage {
  judges: string[];
  teams: string[];
}

export const boothUsage = (comp: Competition, booth: string): BoothUsage => ({
  judges: comp.judges.filter((j) => !isFinaleJudge(j) && j.boothAssigned === booth).map((j) => j.name),
  teams: comp.teams.filter((t) => t.boothCategory === booth).map((t) => t.name),
});

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// "Booth 1 still has 1 judge (Morgan Hill) and 2 teams (A, B). Move them first."
export const boothInUseMessage = (booth: string, usage: BoothUsage): string | null => {
  const parts: string[] = [];
  if (usage.judges.length) parts.push(`${plural(usage.judges.length, 'judge', 'judges')} (${usage.judges.join(', ')})`);
  if (usage.teams.length) parts.push(`${plural(usage.teams.length, 'team', 'teams')} (${usage.teams.join(', ')})`);
  return parts.length ? `${booth} still has ${parts.join(' and ')}. Move them first.` : null;
};

// Rename a booth everywhere at once: the booth list, its judges and its teams.
export const renameBooth = (comp: Competition, from: string, to: string): Competition => ({
  ...comp,
  rounds: comp.rounds.map((r) =>
    r.roundType === 'booth' && r.boothCategories
      ? {
          ...r,
          boothCategories: r.boothCategories.map((b) => (b === from ? to : b)),
          // The category and location move with the booth.
          ...(r.boothDetails
            ? {
                boothDetails: Object.fromEntries(
                  Object.entries(r.boothDetails).map(([b, d]) => [b === from ? to : b, d])
                ),
              }
            : {}),
        }
      : r
  ),
  judges: comp.judges.map((j) => (!isFinaleJudge(j) && j.boothAssigned === from ? { ...j, boothAssigned: to } : j)),
  teams: comp.teams.map((t) => (t.boothCategory === from ? { ...t, boothCategory: to } : t)),
});
