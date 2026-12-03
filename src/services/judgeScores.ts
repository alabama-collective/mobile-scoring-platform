// EH Round 1 (docs/eh-round1-data-design.md, "Scores follow the judge, not the
// device"). Plain functions with no database, so they can be tested. cloud.ts
// does the reading and writing.
import type { JudgeScoreSubmission } from '../types';
import { isSubmittedScore } from './scoring';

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
