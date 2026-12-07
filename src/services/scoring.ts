import type { Competition, JudgeScoreSubmission, Round, TeamScoreSummary } from '../types';
import { boothList, judgesForTeam } from './booths';
import { isInRegion } from './regions';
import { teamsInRound } from './finalists';
import { formatCentral } from './closeTime';

// The Give Classic bonus (MSP-35). TAC PM, Oct 20 (final): 5 points, added
// once to the Round 1 booth total of every team whose team lead's school is in
// the winning region, the same whether the booth has one judge or two. It is
// part of the booth total from the start, before any judge scores, and counts
// in rankings, ties and booth winners. No winning region: no bonus. The
// finale gets no bonus.
export const GIVE_CLASSIC_BONUS = 5;

// EH Round 1 (docs/eh-round1-data-design.md): only submitted scores count, on
// Live Results, in totals, the export and the floor board. A score with no
// state is an older score, and counts as submitted, as the rules assume.
export const isSubmittedScore = (s: JudgeScoreSubmission): boolean => (s.state ?? 'submitted') === 'submitted';

// The results calculation used by Live Results AND by the scores export script
// (scripts/scores.ts), so the exported totals always match the screen exactly.
//
// Story H (TAC PM, Oct 16): a team's total is the SUM of its judges' scores,
// plus the Give Classic bonus once. In Round 1 each booth has its own winner,
// so teams are ranked within their booth. The finale ranks every team together.
export const computeTeamSummaries = (
  comp: Competition,
  round: Round,
  allSubs: JudgeScoreSubmission[]
): TeamScoreSummary[] => {
  // Story A: the finale scores only its finalists.
  const summaries: TeamScoreSummary[] = teamsInRound(comp, round).map((team) => {
    // MSP-48: in Round 1 only the judges at the team's booth score it.
    const totalRequired = judgesForTeam(comp, round, team).length;
    const teamSubs = allSubs.filter((s) => s.teamId === team.id && isSubmittedScore(s));
    const subCount = teamSubs.length;
    const allDone = subCount >= totalRequired && totalRequired > 0;

    const judgesTotal = teamSubs.reduce((acc, s) => acc + s.rawTotal, 0);
    const avg = subCount > 0 ? Number((judgesTotal / subCount).toFixed(2)) : 0;

    // MSP-35: 5 once per team in the winning region, Round 1 only.
    const regionalBonus = round.roundType === 'booth' && isInRegion(team, comp.winningRegion) ? GIVE_CLASSIC_BONUS : 0;

    const finalScore = judgesTotal + regionalBonus;

    return {
      team,
      roundId: round.id,
      judgeScores: teamSubs,
      submissionCount: subCount,
      totalSubmissionsRequired: totalRequired,
      allJudgesSubmitted: allDone,
      judgesTotal,
      averageScore: avg,
      regionalBonus,
      finalScore,
    };
  });

  if (round.roundType === 'booth') {
    // Booths in the order of the booth list, teams with no booth last.
    const order = boothList(comp);
    const boothIndex = (b: string) => {
      const i = order.indexOf(b);
      return i === -1 ? order.length : i;
    };
    summaries.sort(
      (a, b) =>
        boothIndex(a.team.boothCategory) - boothIndex(b.team.boothCategory) ||
        a.team.boothCategory.localeCompare(b.team.boothCategory) ||
        b.finalScore - a.finalScore
    );
    let booth: string | null = null;
    let rank = 0;
    summaries.forEach((s) => {
      if (s.team.boothCategory !== booth) {
        booth = s.team.boothCategory;
        rank = 0;
      }
      s.rank = ++rank;
    });
  } else {
    summaries.sort((a, b) => b.finalScore - a.finalScore);
    summaries.forEach((s, idx) => {
      s.rank = idx + 1;
    });
  }

  return summaries;
};

// The export's results columns (scripts/scores.ts). With booths hidden (EH
// Round 1 a PIN round), "Group" and "Total" instead of the booth wording.
export const resultsHeader = (hideBooths: boolean): string[] => [
  'Round', 'Round status', 'Rank', 'Team', 'School', 'Region', hideBooths ? 'Group' : 'Booth', 'Scores in', 'Judges',
  'Judges total', 'Give Classic bonus', hideBooths ? 'Total' : 'Total (booth total in Round 1)', 'Results confirmed by', 'Confirmed at',
];

// The export's scores-by-judge rows (scripts/scores.ts): one row per judge,
// team and category, submitted scores only. Drafts stay in the full backup.
// "Saved at (database, CT)" is the database's own clock (savedAt), shown in
// Central time: the trustworthy time for "was it in before the deadline?".
// "Submitted at" and "Updated at" come from the judge's phone clock.
export const SCORE_ROWS_HEADER = [
  'Round', 'Team', 'Judge', 'Criterion', 'Points', 'Max points', 'Judge total', 'Worked well', 'Could improve', 'Submitted at', 'Updated at',
  'Saved at (database, CT)',
];
export const exportScoreRows = (
  comp: Competition,
  subs: JudgeScoreSubmission[],
  // Score id -> the database's savedAt (UTC). Blank for a score without one.
  savedAt: Record<string, string> = {}
): unknown[][] => {
  const teamName = (id: string) => comp.teams.find((t) => t.id === id)?.name ?? id;
  const rows: unknown[][] = [];
  for (const round of comp.rounds) {
    for (const sub of subs.filter((s) => s.roundId === round.id && isSubmittedScore(s))) {
      for (const c of round.rubric.criteria) {
        rows.push([
          round.name, teamName(sub.teamId), sub.judgeName, c.title, sub.scores[c.id] ?? '', c.maxPoints,
          sub.rawTotal, sub.feedbackWorkedWell ?? '', sub.feedbackCouldImprove ?? '', sub.submittedAt, sub.updatedAt ?? '',
          savedAt[sub.id] ? formatCentral(savedAt[sub.id]) : '',
        ]);
      }
    }
  }
  return rows;
};

// Score id -> the database's savedAt as UTC text, from the score records'
// savedAt (a Firestore Timestamp). Records without one are left out.
export const savedAtById = (
  docs: { id: string; savedAt?: { toDate?: () => Date } | null }[]
): Record<string, string> =>
  Object.fromEntries(
    docs.flatMap((d) => (typeof d.savedAt?.toDate === 'function' ? [[d.id, d.savedAt.toDate().toISOString()]] : []))
  );
