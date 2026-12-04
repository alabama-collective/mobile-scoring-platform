// EH Round 1 (docs/eh-round1-data-design.md, "Scores follow the judge, not the
// device"). Plain functions with no database, so they can be tested. cloud.ts
// does the reading and writing.
import type { Competition, JudgeScoreSubmission, Round, ScoreBase } from '../types';
import { teamsForJudge } from './booths';
import { isSubmittedScore } from './scoring';

// ---- Two devices, one judge (PIN rounds) ------------------------------------

// A new id for every save.
export const newSaveId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

// The version fields of a save that started from `base` (the version on the
// form). No base, or an older score with no version: version 1 from ''.
export const nextVersion = (base: ScoreBase | null | undefined): { version: number; saveId: string; basedOn: string } => {
  const basedOn = base?.saveId || '';
  return { version: basedOn ? (base?.version ?? 0) + 1 : 1, saveId: newSaveId(), basedOn };
};

// Why the database refused a PIN-round save: 'conflict' when the score it holds
// is not the version this save started from (the judge's other device, or
// staff, saved in between); otherwise 'failed' (for example after the close
// time), as before.
export const refusalKind = (
  server: Pick<JudgeScoreSubmission, 'saveId'> | null | undefined,
  mine: Pick<JudgeScoreSubmission, 'basedOn'>
): 'conflict' | 'failed' => {
  // A save with no version (rounds that aren't PIN rounds) is never a conflict.
  if (mine.basedOn === undefined) return 'failed';
  // What the database holds now: '' for nothing, or an older score with no version.
  const held = server?.saveId || '';
  return held === mine.basedOn ? 'failed' : 'conflict';
};

// ---- Staff "Sign out everywhere" (PIN rounds) --------------------------------

// The admin page's device count: judge id -> number of signed-in devices.
export const devicesByJudge = (judgeIds: string[]): Record<string, number> =>
  judgeIds.reduce<Record<string, number>>((acc, id) => ({ ...acc, [id]: (acc[id] ?? 0) + 1 }), {});

// After staff sign a device out, a PIN-round save from it (the screen saves
// on closing) is dropped. Rounds that aren't PIN rounds, and staff, are
// unaffected.
export const dropAfterStaffSignOut = (
  state: { signedOutByStaff: boolean; isStaff: boolean; pinRounds: Record<string, boolean> },
  sub: Pick<JudgeScoreSubmission, 'roundId'>
): boolean => state.signedOutByStaff && !state.isStaff && !!state.pinRounds[sub.roundId];

// What a floor-board mark holds: that a judge has scored a team, never the score.
export interface StatusRecordFields {
  roundId: string;
  teamId: string;
  judgeId: string;
  uid: string;
}

// One save: the score, and its floor-board mark only when it is submitted.
// The rules refuse a mark for a draft, and that would refuse the score too.
// On a judge's phone the uid is always this device, which the rules require;
// a second device would otherwise keep the first device's uid and be refused.
// Staff correcting a score keep the judge's own uid, as before.
export const scoreWrite = (
  sub: JudgeScoreSubmission,
  who: { isStaff: boolean; uid: string }
): { score: JudgeScoreSubmission; status: StatusRecordFields | null } => {
  const uid = who.isStaff ? sub.uid || who.uid : who.uid;
  const score = { ...sub, uid };
  const status = isSubmittedScore(score)
    ? { roundId: sub.roundId, teamId: sub.teamId, judgeId: sub.judgeId, uid }
    : null;
  return { score, status };
};

// Which scores a judge's phone asks for: one query per live round, always
// naming the round, as the rules need.
// - PIN round with a session for that round: the session's judge, from any device.
// - PIN round with no session: nothing (the rules would refuse).
// - Any other round: the scores this phone saved, as before.
export interface ScoreQuery {
  roundId: string;
  field: 'judgeId' | 'uid';
  value: string;
}
export const judgeScoreQueries = (opts: {
  liveRounds: string[];
  pinRounds: Record<string, boolean>;
  session: { judgeId: string; roundId: string } | null | undefined;
  uid: string;
}): ScoreQuery[] =>
  opts.liveRounds.flatMap((roundId): ScoreQuery[] => {
    if (!opts.pinRounds[roundId]) return [{ roundId, field: 'uid', value: opts.uid }];
    if (opts.session && opts.session.roundId === roundId) return [{ roundId, field: 'judgeId', value: opts.session.judgeId }];
    return [];
  });

// Staff laptop: keep the floor board in step with the scores. A submitted
// score with no mark gets one; a mark whose score is now a draft is removed
// (a judge's phone cannot delete marks). Marks with no score are left alone.
export const statusChanges = (
  subs: JudgeScoreSubmission[],
  markIds: Set<string>
): { add: JudgeScoreSubmission[]; remove: string[] } => ({
  add: subs.filter((s) => isSubmittedScore(s) && !markIds.has(s.id)),
  remove: subs.filter((s) => !isSubmittedScore(s) && markIds.has(s.id)).map((s) => s.id),
});

// The state a PIN-round save gets. Before the judge taps Submit it is a draft.
// Once submitted it stays submitted while every category has a score; an
// emptied category takes it back to draft.
export const nextScoreState = (opts: { submitting: boolean; wasSubmitted: boolean; complete: boolean }) =>
  (opts.submitting || opts.wasSubmitted) && opts.complete ? 'submitted' : 'draft';

// Whether a judge's saved scores have arrived on this device, so the scoring
// screen can open without a blank form a judge could type over. An answer
// from the database itself is up to date. The phone's offline copy counts only
// if it already holds scores for this judge (a device that loaded them
// before), so scoring keeps working offline there.
export const scoresLoaded = (snap: { fromCache: boolean; size: number }): boolean => !snap.fromCache || snap.size > 0;

// ---- The rubric copy the rules check (docs/eh-round1-data-design.md) ------

// The rules check 8 slots, one by one.
export const RUBRIC_SLOTS = 8;

export interface RubricLimits {
  ids: string[];
  max: number[];
}

// A round's rubric as the rules read it: category ids and their points,
// padded to 8 slots. Unused slots get an id that is never a category and max
// 0. Null for a rubric with more than 8 categories, which the rules could not
// check (such a round cannot be a PIN round).
export const rubricLimitsFor = (round: Round): RubricLimits | null => {
  const criteria = round.rubric.criteria;
  if (criteria.length > RUBRIC_SLOTS) return null;
  const ids = criteria.map((c) => c.id);
  const max = criteria.map((c) => c.maxPoints);
  for (let i = criteria.length; i < RUBRIC_SLOTS; i++) {
    ids.push(`_unused${i + 1}`);
    max.push(0);
  }
  return { ids, max };
};

// Whether the stored rubric copy matches the round's rubric.
export const sameLimits = (a: RubricLimits | null | undefined, b: RubricLimits | null | undefined): boolean =>
  !!a && !!b && a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i] && a.max[i] === b.max[i]);

// What the admin page warns about for a PIN round, so a setup step never
// silently blocks judges.
export const pinRoundSetupWarnings = (opts: {
  round: Round;
  storedLimits: RubricLimits | null | undefined;
  closeAt: string | null | undefined;
}): string[] => {
  const warnings: string[] = [];
  const wanted = rubricLimitsFor(opts.round);
  if (!wanted) {
    warnings.push(
      `${opts.round.name} has more than ${RUBRIC_SLOTS} rubric categories. The database can check at most ${RUBRIC_SLOTS}, so it cannot be a PIN round.`
    );
  } else if (!sameLimits(opts.storedLimits, wanted)) {
    warnings.push("Judges can't save scores yet: this round's rubric copy is missing or out of date.");
  }
  if (!opts.closeAt) warnings.push('No close time is set, so judges can save with no deadline. Set "Scores due" below.');
  return warnings;
};

// A PIN-round save keeps only the rubric's categories (a category staff later
// removed would make the rules refuse it), and its total is their sum.
export const scoresForRubric = (round: Round, scores: Record<string, number>) => {
  const kept = Object.fromEntries(
    round.rubric.criteria.filter((c) => scores[c.id] !== undefined).map((c) => [c.id, scores[c.id]])
  );
  const rawTotal = Object.values(kept).reduce((a, v) => a + (v || 0), 0);
  return { scores: kept, rawTotal };
};

// ---- Grace period (docs/eh-round1-data-design.md) ---------------------------

// The judges on the round's list who have not finished when staff press the
// grace button: fewer submitted scores than the teams they judge. Drafts do
// not count as finished. A judge with no teams has nothing to finish.
export const judgesNeedingGrace = (opts: {
  comp: Competition;
  round: Round;
  listIds: string[];
  subs: JudgeScoreSubmission[];
}): { id: string; name: string }[] =>
  opts.comp.judges
    .filter((j) => opts.listIds.includes(j.id))
    .filter((j) => {
      const teams = teamsForJudge(opts.comp, opts.round, j).map((t) => t.id);
      if (teams.length === 0) return false;
      const done = new Set(
        opts.subs
          .filter((s) => s.roundId === opts.round.id && s.judgeId === j.id && isSubmittedScore(s) && teams.includes(s.teamId))
          .map((s) => s.teamId)
      );
      return done.size < teams.length;
    })
    .map((j) => ({ id: j.id, name: j.name }));
