import React, { useState, useEffect, useRef } from 'react';
import { formatCentral } from '../services/closeTime';
import { countdownFor, type Countdown, type CountdownTone } from '../services/countdown';
import { PitchPanels } from './PitchPanels';
import { TAC_INBOX, TacEmail } from './JudgeShell';
import { useWideScreen } from '../hooks/useWideScreen';
import type { EhEntry } from '../services/pitchVideo';
import type { Round1Section } from '../services/ehUpload';
import { Competition, Round, JudgeScoreSubmission } from '../types';
import { useCloudState, clearConflict } from '../services/cloud';
import { isSubmittedScore } from '../services/scoring';
import { nextScoreState, scoresForRubric } from '../services/judgeScores';
import type { ScoreConflict } from '../services/scoreConflicts';
import { storageService, DATA_CHANGED_EVENT, submissionId } from '../services/storageService';
import { JudgeBandStrip } from './JudgeBandStrip';
import { JudgeFinaleTimer } from './FinaleTimer';
import { judgesForRound, teamsForJudge, isFinaleJudge, boothLabel } from '../services/booths';
import {
  CheckCircle2,
  UserCheck,
  Send,
  MessageSquare,
  History,
  ArrowRight,
  AlertTriangle,
  Plus,
  Minus,
  LogOut,
} from 'lucide-react';

interface JudgeScoringPortalProps {
  competition: Competition;
  activeRound: Round;
  onScoreSubmitted?: () => void;
  // MSP-46: set when the judge picked their name on the start screen flow.
  // The name then shows in the judge header, not as a dropdown here.
  lockedJudgeId?: string;
  // EH Round 1, PIN rounds only: delete this device's session and go back to
  // the name list. Same as "Not you?" in the header.
  onSignOut?: () => void;
  // EH Round 1 (docs/eh-round1-data-design.md): in a PIN round, scores follow
  // the signed-in judge, drafts save by themselves, and only submitted scores
  // count. Other rounds keep the Submit / Update Score flow.
  pinRound?: boolean;
  // PIN rounds: gives App a "save now" to call before signing out.
  registerFlush?: (flush: (() => void) | null) => void;
  // Tab 5, PIN rounds: the round's close time and this judge's grace time
  // (UTC), and how far the database's clock is ahead of this phone's.
  deadline?: { closeAt: string | null; graceUntil: string | null } | null;
  clockOffsetMs?: number;
  // Tab 4, PIN rounds: the written sections, the entries this phone has
  // (undefined while loading, null if a team has none), and a way to ask for
  // the open and next teams' entries.
  pitch?: {
    sections: Round1Section[];
    entries: Record<string, EhEntry | null>;
    watch: (teamIds: string[]) => () => void;
  };
}

// The countdown box's colours (docs/eh-round1-data-design.md, "Countdown").
const TONE_CLASS: Record<CountdownTone, string> = {
  green: 'bg-green-950 border-green-600 text-green-200',
  orange: 'bg-orange-950 border-orange-500 text-orange-200',
  red: 'bg-red-950 border-red-500 text-red-200',
  yellow: 'bg-yellow-300 border-yellow-500 text-tac-ink-950',
  closed: 'bg-tac-ink-950 border-tac-ink-600 text-tac-stone-300',
};

// Days left, by the database's clock (worked out in the portal, which
// re-checks every 30 seconds).
const CountdownBox: React.FC<{ countdown: Countdown }> = ({ countdown: c }) => {
  return (
    <div
      role="status"
      aria-label="Scoring deadline"
      data-tone={c.tone}
      className={`rounded-sm border-2 px-4 py-3 text-center ${TONE_CLASS[c.tone]}`}
    >
      <p className="font-display text-2xl font-bold">{c.headline}</p>
      <p className="text-xs mt-1 opacity-90">{c.note}</p>
    </div>
  );
};

// Drafts save this long after the judge stops typing.
export const AUTOSAVE_DELAY_MS = 2000;

// Two devices, one judge (PIN rounds): this device's save was refused because
// the other device saved a newer version first. Lists only what differs
// between the judge's typing and the saved score, to apply again or drop.
interface ScoreStart {
  scores: Record<string, number>;
  worked: string;
  improve: string;
}
interface ConflictChanges {
  criteria: Round['rubric']['criteria'];
  worked: boolean;
  improve: boolean;
}
// What the judge changed and the saved score doesn't already have: changed
// since the form was loaded (when known: lost on a refresh, and then every
// difference counts), and different from the newer score.
export const myChanges = (
  conflict: ScoreConflict,
  criteria: Round['rubric']['criteria'],
  start: ScoreStart | undefined
): ConflictChanges => {
  const { mine, newer } = conflict;
  const changed = (a: unknown, from: unknown, saved: unknown) => (start ? a !== from : true) && a !== saved;
  return {
    criteria: criteria.filter((c) => changed(mine.scores[c.id], start?.scores[c.id], newer?.scores[c.id])),
    worked: changed(mine.feedbackWorkedWell || '', start?.worked, newer?.feedbackWorkedWell || ''),
    improve: changed(mine.feedbackCouldImprove || '', start?.improve, newer?.feedbackCouldImprove || ''),
  };
};

const ConflictBox: React.FC<{
  conflict: ScoreConflict;
  changes: ConflictChanges;
  maxPossible: number;
  onUseMine: () => void;
  onKeepSaved: () => void;
}> = ({ conflict, changes, maxPossible, onUseMine, onKeepSaved }) => {
  const { mine, newer } = conflict;
  const show = (v: number | undefined) => (v === undefined ? '-' : String(v));
  const lines = [
    ...changes.criteria.map((c) => `${c.title}: yours ${show(mine.scores[c.id])}, saved ${show(newer?.scores[c.id])}`),
    ...(changes.worked ? [`One thing that worked well: yours "${mine.feedbackWorkedWell || ''}", saved "${newer?.feedbackWorkedWell || ''}"`] : []),
    ...(changes.improve
      ? [`One thing that would make it stronger: yours "${mine.feedbackCouldImprove || ''}", saved "${newer?.feedbackCouldImprove || ''}"`]
      : []),
  ];
  const newerState = newer ? (isSubmittedScore(newer) ? 'Submitted' : 'Draft') : null;
  return (
    <div role="alert" aria-label="Changed on your other device" className="bg-red-950 border border-red-700 rounded-sm p-3 space-y-2 text-xs text-red-100">
      <p className="font-bold text-sm text-white">Changed on your other device.</p>
      <p>
        {newer
          ? `We loaded the newer score (${newerState}, ${newer.rawTotal}/${maxPossible}). Your changes below weren't saved.`
          : "We loaded the saved score (nothing saved yet). Your changes below weren't saved."}
      </p>
      <div aria-label="Your changes (not saved)" className="bg-red-900/40 rounded-xs p-2">
        <p className="font-semibold text-red-200 mb-1">Your changes (not saved)</p>
        {lines.length ? (
          <ul className="list-disc pl-4 space-y-0.5">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        ) : (
          <p>Your changes match the saved score.</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onUseMine} className="px-3 py-1.5 bg-tac-gold-700 hover:bg-tac-gold-600 text-tac-ink-900 font-bold rounded-xs">
          Use my changes
        </button>
        <button type="button" onClick={onKeepSaved} className="px-3 py-1.5 border border-red-600 text-red-100 hover:text-white rounded-xs">
          Keep the saved score
        </button>
      </div>
    </div>
  );
};

export const JudgeScoringPortal: React.FC<JudgeScoringPortalProps> = ({
  competition,
  activeRound,
  onScoreSubmitted,
  lockedJudgeId,
  onSignOut,
  pinRound = false,
  registerFlush,
  deadline = null,
  clockOffsetMs = 0,
  pitch,
}) => {
  // Tab 4 (Steph's Canva layout): laptop or narrow screen, PIN rounds only.
  const wide = useWideScreen() && pinRound;
  // Steph's story D: the Round 1 judge list for Round 1, the finale list for the finale.
  const judges = judgesForRound(competition, activeRound);

  // Active Judge state
  const [selectedJudgeId, setSelectedJudgeId] = useState<string>(() => {
    return localStorage.getItem('tac_current_judge_id') || judges[0]?.id || '';
  });

  // Tab 5, PIN rounds: the countdown, by the database's clock. Re-checked
  // every 30 seconds, so it changes at midnight CT and at the close time
  // without a reload. After the close time a judge without grace (or whose
  // grace has ended) can no longer score: the database would refuse it.
  const closeAt = pinRound ? deadline?.closeAt ?? null : null;
  const [phoneNow, setPhoneNow] = useState(() => Date.now());
  useEffect(() => {
    if (!closeAt) return undefined;
    const t = window.setInterval(() => setPhoneNow(Date.now()), 30000);
    // A sleeping phone pauses the 30-second check: check again on waking.
    const onShown = () => {
      if (document.visibilityState !== 'hidden') setPhoneNow(Date.now());
    };
    document.addEventListener('visibilitychange', onShown);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onShown);
    };
  }, [closeAt]);
  const closedAt = (nowMs: number) =>
    !!closeAt &&
    countdownFor({ closeAt, graceUntil: deadline?.graceUntil ?? null, nowMs: nowMs + clockOffsetMs }).tone === 'closed';
  const countdown = closeAt
    ? countdownFor({ closeAt, graceUntil: deadline?.graceUntil ?? null, nowMs: phoneNow + clockOffsetMs })
    : null;
  const scoringClosed = countdown?.tone === 'closed';
  // EH Round 1 testing, step 3.4: saving and typing check the clock at that
  // moment, not at the last 30-second check, so a phone that slept across the
  // close time never sends a score the database would refuse.
  const closedRef = useRef<() => boolean>(() => false);
  closedRef.current = () => {
    if (scoringClosed) return true;
    const now = Date.now();
    if (!closedAt(now)) return false;
    setPhoneNow(now); // show the closed screen straight away
    return true;
  };

  // EH finale (hand-picked teams): the team's Round 1 group ("Round 1") means
  // nothing here, so it isn't shown. Booths still show everywhere else.
  const showGroup = !(activeRound.roundType === 'finale' && activeRound.teamIds);

  const effectiveJudgeId = lockedJudgeId ?? selectedJudgeId;
  // EH finale: a judge signed in to a finale round that isn't on its panel is
  // never quietly scored as the panel's first judge.
  const offPanel = lockedJudgeId !== undefined && activeRound.roundType === 'finale' && !judges.some((j) => j.id === lockedJudgeId);
  const currentJudge = offPanel ? undefined : judges.find((j) => j.id === effectiveJudgeId) || judges[0];

  // MSP-48 and story C: a Round 1 judge sees only the teams at their booth.
  const teams = teamsForJudge(competition, activeRound, currentJudge);

  // Active Team state (MSP-21)
  const [selectedTeamId, setSelectedTeamId] = useState<string>(teams[0]?.id || '');
  const selectedTeam = teams.find((t) => t.id === selectedTeamId) || teams[0];
  const currentTeamIndex = teams.findIndex((t) => t.id === selectedTeam?.id);
  const nextTeam = currentTeamIndex >= 0 && currentTeamIndex < teams.length - 1 ? teams[currentTeamIndex + 1] : null;

  // The open team is scrolled into view in the team strip, centred where it
  // can be. Only the strip scrolls, never the page.
  const stripRef = useRef<HTMLDivElement | null>(null);
  const stripButtons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    const strip = stripRef.current;
    const button = selectedTeam ? stripButtons.current.get(selectedTeam.id) : undefined;
    if (!strip || !button) return;
    const s = strip.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    let left = strip.scrollLeft + (b.left - s.left) - (strip.clientWidth - b.width) / 2;
    const most = strip.scrollWidth - strip.clientWidth;
    if (most > 0) left = Math.min(left, most);
    left = Math.max(0, Math.round(left));
    if (left === strip.scrollLeft) return;
    if (typeof strip.scrollTo === 'function') strip.scrollTo({ left, behavior: 'smooth' });
    else strip.scrollLeft = left;
  }, [selectedTeam?.id]);

  // Tab 4: the open team's entry, and the next one so switching is instant.
  const watchPitch = pitch?.watch;
  useEffect(() => {
    if (!pinRound || !watchPitch) return undefined;
    return watchPitch([selectedTeam?.id, nextTeam?.id].filter((x): x is string => !!x));
  }, [pinRound, watchPitch, selectedTeam?.id, nextTeam?.id]);

  // Scoring Form State
  const [scores, setScores] = useState<Record<string, number>>({});
  // Wednesday test, step 2.3: a wrong entry is refused with a message, never
  // quietly changed, and a blank category stops the score from being sent.
  const [entryNotes, setEntryNotes] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [feedbackWorked, setFeedbackWorked] = useState('');
  const [feedbackImprove, setFeedbackImprove] = useState('');
  const [submissionReceipt, setSubmissionReceipt] = useState<JudgeScoreSubmission | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [viewingHistory, setViewingHistory] = useState(false);
  // The scores as last submitted for this team, so the bottom bar can tell
  // "sent" apart from "changed since you sent it".
  const [submittedScores, setSubmittedScores] = useState<Record<string, number> | null>(null);

  // The judge's saved score for the open team, from this device's copy.
  const savedForTeam = (teamId: string | undefined) =>
    !currentJudge || !teamId
      ? undefined
      : storageService
          .getAllSubmissions()
          .find((s) => s.judgeId === currentJudge.id && s.teamId === teamId && s.roundId === activeRound.id);

  // Put a saved score (or a blank form) on screen. Used on opening a team and,
  // in PIN rounds, when that team's saved score changes (see below).
  // Two devices: what the form was last loaded with (a saved score, or
  // nothing). The judge's own saves don't change it, so it marks what the
  // judge changed since, across a chain of saves made offline.
  const startRef = useRef<ScoreStart>({ scores: {}, worked: '', improve: '' });
  const startBySave = useRef(new Map<string, ScoreStart>());
  const fillForm = (existing: JudgeScoreSubmission | undefined) => {
    startRef.current = {
      scores: existing?.scores ?? {},
      worked: existing?.feedbackWorkedWell || '',
      improve: existing?.feedbackCouldImprove || '',
    };
    setEntryNotes({});
    setFormError('');
    if (existing) {
      setScores(existing.scores);
      setFeedbackWorked(existing.feedbackWorkedWell || '');
      setFeedbackImprove(existing.feedbackCouldImprove || '');
      setSubmissionReceipt(existing);
      setSubmittedScores(existing.scores);
      setIsEditing(true);
    } else {
      setScores({});
      setFeedbackWorked('');
      setFeedbackImprove('');
      setSubmissionReceipt(null);
      setSubmittedScores(null);
      setIsEditing(false);
    }
  };

  // Load existing submission if judge already scored this team (MSP-24)
  useEffect(() => {
    if (!currentJudge || !selectedTeam || !activeRound) return;
    fillForm(savedForTeam(selectedTeam.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTeamId, effectiveJudgeId, activeRound.id]);

  // ---- EH Round 1 auto-save (PIN rounds only) --------------------------------
  // A change marks the form changed and restarts the 2-second timer. Leaving
  // the team, signing out or closing the screen saves straight away. Loading a
  // team's saved score is never a change.
  const changedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [waiting, setWaiting] = useState(false); // changed, not yet handed to the database
  const [backToDraft, setBackToDraft] = useState(false);
  // The judge's other device moved this score from Submitted back to Draft.
  const [otherBackToDraft, setOtherBackToDraft] = useState(false);
  // The latest form, for a save made by the timer or on leaving.
  const formRef = useRef({ scores, feedbackWorked, feedbackImprove, receipt: submissionReceipt, teamId: selectedTeam?.id });
  formRef.current = { scores, feedbackWorked, feedbackImprove, receipt: submissionReceipt, teamId: selectedTeam?.id };

  const saveNow = (submitting: boolean) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    // Scoring closed: nothing is sent (the database would refuse it).
    if (closedRef.current()) {
      changedRef.current = false;
      setWaiting(false);
      return;
    }
    const f = formRef.current;
    const team = teams.find((t) => t.id === f.teamId);
    if (!currentJudge || !team) return;
    const complete = activeRound.rubric.criteria.every((c) => f.scores[c.id] !== undefined);
    const wasSubmitted = f.receipt?.state === 'submitted';
    const state = nextScoreState({ submitting, wasSubmitted, complete });
    const receipt = storageService.submitJudgeScore({
      judgeId: currentJudge.id,
      judgeName: currentJudge.name,
      teamId: team.id,
      roundId: activeRound.id,
      scores: f.scores,
      feedbackWorkedWell: f.feedbackWorked.trim(),
      feedbackCouldImprove: f.feedbackImprove.trim(),
      state,
    }, {
      // Two devices: the save starts from the version on this form, so the
      // database refuses it if the other device saved a newer one first.
      base: f.receipt ? { saveId: f.receipt.saveId, version: f.receipt.version } : null,
    });
    changedRef.current = false;
    setOtherBackToDraft(false);
    if (receipt.saveId) startBySave.current.set(receipt.saveId, startRef.current);
    setWaiting(false);
    setBackToDraft(wasSubmitted && state === 'draft');
    // Leaving a team: the next team's screen loads its own score.
    if (team.id === selectedTeamId || (!selectedTeamId && team.id === teams[0]?.id)) {
      setSubmissionReceipt(receipt);
      setSubmittedScores(receipt.scores);
      setIsEditing(true);
    }
    if (onScoreSubmitted) onScoreSubmitted();
  };
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;
  const saveIfChanged = () => {
    if (changedRef.current) saveNowRef.current(false);
  };

  const markChanged = () => {
    if (!pinRound || closedRef.current()) return;
    changedRef.current = true;
    setWaiting(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => saveNowRef.current(false), AUTOSAVE_DELAY_MS);
  };

  // EH Round 1: the open team follows new data. Scores that arrive after the
  // screen opened (a judge's second device just signed in), or a change made on
  // the judge's other device, fill the form, but only when this screen has
  // nothing unsaved: the judge's own typing is never replaced. The phone's own
  // save coming back changes nothing on screen.
  const followSavedRef = useRef(() => {});
  followSavedRef.current = () => {
    if (changedRef.current) return;
    const f = formRef.current;
    const existing = savedForTeam(f.teamId);
    if (!existing) return;
    // Versioned scores: the same saved version is already on screen.
    if (existing.saveId && existing.saveId === f.receipt?.saveId) return;
    const same = (a: Record<string, number>, b: Record<string, number>) =>
      Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
    const onScreen =
      same(existing.scores, f.scores) &&
      (existing.feedbackWorkedWell || '') === f.feedbackWorked.trim() &&
      (existing.feedbackCouldImprove || '') === f.feedbackImprove.trim() &&
      (existing.state ?? 'submitted') === (f.receipt?.state ?? (f.receipt ? 'submitted' : undefined));
    if (onScreen && (!existing.saveId || existing.saveId === f.receipt?.saveId)) return;
    // Never quietly back to Draft: say so when the other device did it.
    setOtherBackToDraft(f.receipt?.state === 'submitted' && existing.state === 'draft');
    fillForm(existing);
  };
  useEffect(() => {
    if (!pinRound) return undefined;
    const onChanged = () => followSavedRef.current();
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
  }, [pinRound]);

  // Sign out and "Not you?" save first (App calls this), and so does closing
  // the screen.
  useEffect(() => {
    if (!pinRound) return undefined;
    registerFlush?.(saveIfChanged);
    return () => {
      registerFlush?.(null);
      saveIfChanged();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinRound]);

  // Every way of moving to another team goes through here.
  const goToTeam = (id: string) => {
    if (pinRound) saveIfChanged();
    setBackToDraft(false);
    setOtherBackToDraft(false);
    setSelectedTeamId(id);
  };

  const handleJudgeChange = (id: string) => {
    setSelectedJudgeId(id);
    localStorage.setItem('tac_current_judge_id', id);
  };

  const clearNote = (criterionId: string) => {
    setEntryNotes(({ [criterionId]: _gone, ...rest }) => rest);
    setFormError('');
  };

  const handleScoreAdjust = (criterionId: string, delta: number, maxPoints: number) => {
    clearNote(criterionId);
    markChanged();
    setScores((prev) => {
      const current = prev[criterionId] ?? 0;
      const next = Math.max(0, Math.min(maxPoints, current + delta));
      return { ...prev, [criterionId]: next };
    });
  };

  const handleScoreDirect = (criterionId: string, val: number) => {
    clearNote(criterionId);
    markChanged();
    setScores((prev) => ({ ...prev, [criterionId]: val }));
  };

  // Typed entry: a whole number from 0 to the category's maximum. Wednesday
  // test, Oct 21: anything else sets the category to 0 with a warning. Keeping
  // the old value was easy to miss (typing 15 on a 10-point category left 1).
  // Emptying the box leaves the category blank.
  const handleScoreTyped = (criterionId: string, raw: string, maxPoints: number) => {
    const typed = raw.trim();
    if (typed === '') {
      clearNote(criterionId);
      markChanged();
      setScores(({ [criterionId]: _gone, ...rest }) => rest);
      return;
    }
    const val = /^\d+$/.test(typed) ? parseInt(typed, 10) : NaN;
    if (Number.isNaN(val) || val > maxPoints) {
      markChanged();
      setScores((prev) => ({ ...prev, [criterionId]: 0 }));
      setEntryNotes((prev) => ({
        ...prev,
        [criterionId]: `${typed} is not a score, so this is now 0. Type a whole number from 0 to ${maxPoints}.`,
      }));
      return;
    }
    handleScoreDirect(criterionId, val);
  };

  const blankCategories = activeRound.rubric.criteria.filter((c) => scores[c.id] === undefined);

  const rawTotal = activeRound.rubric.criteria.reduce(
    (acc, c) => acc + (scores[c.id] ?? 0),
    0
  );

  const maxPossible = activeRound.rubric.criteria.reduce((acc, c) => acc + c.maxPoints, 0);

  // Steph, Oct 20: judges never see the Give Classic bonus, a school or a
  // region. The judge's total is their own score only; staff screens add the
  // bonus once per team.
  const finalTally = rawTotal;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentJudge || !selectedTeam || scoringClosed) return;
    if (blankCategories.length) {
      setFormError(
        `Not sent. Give a score for every category first: ${blankCategories.map((c) => c.title).join(', ')}.`
      );
      return;
    }

    // PIN rounds: Submit saves as submitted straight away.
    if (pinRound) {
      saveNow(true);
      return;
    }

    const receipt = storageService.submitJudgeScore({
      judgeId: currentJudge.id,
      judgeName: currentJudge.name,
      teamId: selectedTeam.id,
      roundId: activeRound.id,
      scores,
      feedbackWorkedWell: feedbackWorked.trim(),
      feedbackCouldImprove: feedbackImprove.trim(),
    });

    setSubmissionReceipt(receipt);
    setSubmittedScores(scores);
    setIsEditing(true);
    if (onScoreSubmitted) onScoreSubmitted();
  };

  // MSP-45: whether this phone's last saved score has reached the shared database.
  const cloud = useCloudState();
  const sendState = submissionReceipt ? cloud.sends[submissionReceipt.id] : undefined;

  // Two devices, one judge (PIN rounds): this device's save was refused
  // because the other device saved a newer version first. The form shows the
  // newer score; the judge's typing is kept to apply again.
  const openSubId = currentJudge && selectedTeam ? submissionId(activeRound.id, selectedTeam.id, currentJudge.id) : '';
  const conflict = pinRound && openSubId ? cloud.conflicts?.[openSubId] : undefined;
  const conflictNewerId = conflict ? conflict.newer?.saveId ?? '' : null;
  useEffect(() => {
    if (!conflict || changedRef.current) return;
    // Load the newer score if the database's answer hasn't reached the form yet.
    if ((formRef.current.receipt?.saveId ?? '') !== conflictNewerId) {
      setOtherBackToDraft(false);
      fillForm(conflict.newer ?? undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conflictNewerId, !!conflict]);
  // A save the database accepted is the new starting point: changes made
  // after it are the judge's own, not yet saved.
  const acceptedSaveId = submissionReceipt ? cloud.sentSaves?.[submissionReceipt.id] : undefined;
  useEffect(() => {
    // Only this exact save, never an earlier one of the same score.
    if (!pinRound || !submissionReceipt?.saveId || acceptedSaveId !== submissionReceipt.saveId) return;
    startRef.current = {
      scores: submissionReceipt.scores,
      worked: submissionReceipt.feedbackWorkedWell || '',
      improve: submissionReceipt.feedbackCouldImprove || '',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinRound, acceptedSaveId, submissionReceipt?.saveId]);
  const conflictChanges = conflict
    ? myChanges(conflict, activeRound.rubric.criteria, conflict.mine.saveId ? startBySave.current.get(conflict.mine.saveId) : undefined)
    : null;
  // Only what the judge changed goes back in; the newer score keeps the rest.
  const applyMyChanges = () => {
    if (!conflict || !conflictChanges) return;
    const next = { ...scores };
    for (const c of conflictChanges.criteria) {
      const v = conflict.mine.scores[c.id];
      if (v === undefined) delete next[c.id];
      else next[c.id] = v;
    }
    setScores(scoresForRubric(activeRound, next).scores);
    if (conflictChanges.worked) setFeedbackWorked(conflict.mine.feedbackWorkedWell || '');
    if (conflictChanges.improve) setFeedbackImprove(conflict.mine.feedbackCouldImprove || '');
    clearConflict(openSubId);
    markChanged();
  };
  const keepSavedScore = () => clearConflict(openSubId);
  // Approved by Steph (Oct 13): a refused score must never look like a success.
  const refused = cloud.enabled && sendState === 'failed';
  const changedSinceSubmit =
    !!submittedScores &&
    activeRound.rubric.criteria.some((c) => (scores[c.id] ?? 0) !== (submittedScores[c.id] ?? 0));
  // EH Round 1: "Saved" only once the database has accepted the save. A score
  // loaded from the database (no send from this screen) is already saved.
  const pinSubmitted = submissionReceipt?.state === 'submitted';
  const pinBarStatus: { tone: 'ok' | 'wait' | 'bad'; text: string } | null =
    waiting || sendState === 'sending'
      ? {
          tone: 'wait',
          text: cloud.connected ? 'Saving…' : 'Saving… No connection. It saves by itself when the connection is back.',
        }
      : conflict && sendState === 'conflict'
      ? { tone: 'bad', text: 'Changed on your other device' }
      : !submissionReceipt
      ? null
      : sendState === 'failed'
      ? { tone: 'bad', text: `Not saved. Contact the TAC team at ${TAC_INBOX}.` }
      : scoringClosed && !pinSubmitted
      ? // After the close time a draft is never counted: no green check.
        { tone: 'wait', text: 'Draft: not submitted' }
      : {
          tone: 'ok',
          text: pinSubmitted ? `Saved: Submitted, ${submissionReceipt.rawTotal}/${maxPossible}` : 'Saved: Draft',
        };

  // MSP-23: what the bottom bar says, right where the judge just tapped.
  const barStatus: { tone: 'ok' | 'wait' | 'bad'; text: string } | null = pinRound ? pinBarStatus : !submissionReceipt
    ? null
    : changedSinceSubmit
    ? { tone: 'wait', text: 'Changed. Tap Update Score to send the change.' }
    : refused
    ? { tone: 'bad', text: 'Not saved. Show this screen to staff.' }
    : cloud.enabled && sendState === 'sending'
    ? { tone: 'wait', text: 'Saved on this device, sending...' }
    : { tone: 'ok', text: `${cloud.enabled ? 'Sent to staff' : 'Saved'}: ${submissionReceipt.rawTotal}/${maxPossible}` };

  // MSP-22: jump from the scorecard to a criterion
  const jumpTo = (criterionId: string) =>
    document.getElementById(`criterion-${criterionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const mySubmissions = storageService
    .getAllSubmissions()
    .filter((s) => s.judgeId === currentJudge?.id && s.roundId === activeRound.id);
  // The thumb stepper (MSP-10): minus, the typed score, plus. Shared by the
  // full form and the PIN rounds' compact Rubric band.
  const renderStepper = (criterion: Round['rubric']['criteria'][number], currentScore: number) => (
        <div className="flex items-center space-x-1.5 bg-tac-ink-950 p-1 rounded-xs border border-tac-ink-700">
          <button
            type="button"
            onClick={() => handleScoreAdjust(criterion.id, -1, criterion.maxPoints)}
            disabled={currentScore <= 0}
            className="w-8 h-8 rounded-xs bg-tac-ink-800 hover:bg-tac-ink-700 disabled:opacity-30 disabled:cursor-not-allowed text-white flex items-center justify-center transition-colors active:scale-95"
            aria-label="Decrease score"
          >
            <Minus className="w-4 h-4" />
          </button>

          <div className="w-12 text-center">
            {/* Typed entry (MSP-10). Text + numeric keypad rather than type="number",
                which changes value on scroll-wheel and shows spinners. */}
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={scores[criterion.id] ?? ''}
              placeholder="-"
              onFocus={(e) => e.target.select()}
              onChange={(e) => handleScoreTyped(criterion.id, e.target.value, criterion.maxPoints)}
              onKeyDown={(e) => {
                // Enter (phone "Go") must not submit the whole score sheet
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              aria-label={`Score for ${criterion.title}, 0 to ${criterion.maxPoints}`}
              className="w-full font-display font-black text-base text-tac-gold-400 text-center bg-transparent border-b border-tac-ink-600 hover:border-tac-gold-700 focus:border-tac-gold-500 focus:outline-none rounded-none p-0 leading-tight"
            />
            <span className="text-[9px] text-tac-stone-500 uppercase block -mt-0.5">
              /{criterion.maxPoints}
            </span>
          </div>

          <button
            type="button"
            onClick={() => handleScoreAdjust(criterion.id, 1, criterion.maxPoints)}
            disabled={currentScore >= criterion.maxPoints}
            className="w-8 h-8 rounded-xs bg-tac-gold-700 hover:bg-tac-gold-600 disabled:opacity-30 disabled:cursor-not-allowed text-tac-ink-900 flex items-center justify-center transition-colors active:scale-95 shadow-tac-xs"
            aria-label="Increase score"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
  );

  // "X of N scored": submitted scores only (a draft is not scored yet).
  const myScored = mySubmissions.filter(isSubmittedScore);
  const notSubmitted = teams.filter((t) => !myScored.some((s) => s.teamId === t.id)).length;

  if (!selectedTeam) {
    const noBooth = activeRound.roundType === 'booth' && !!currentJudge && !isFinaleJudge(currentJudge) && !currentJudge.boothAssigned;
    return (
      <div className="max-w-xl mx-auto bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-6 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-tac-gold-500 mx-auto" />
        <h2 className="font-display font-bold text-lg text-white">
          {offPanel
            ? "You aren't on this round's judge panel"
            : !currentJudge
            ? 'No judges have been added for this round yet'
            : noBooth
            ? pinRound
              ? 'Ask staff to finish setting you up for this round'
              : 'Ask staff to assign you a booth'
            : activeRound.roundType === 'booth'
            ? `No teams are in ${currentJudge.boothAssigned} yet`
            : activeRound.teamIds
            ? 'No teams are in this round yet'
            : 'No teams are in the finale yet'}
        </h2>
        <p className="text-sm text-tac-stone-300">
          This screen updates by itself as soon as staff make the change. You can leave it open.
        </p>
      </div>
    );
  }

  return (
    <div className={`${pinRound ? 'max-w-6xl' : 'max-w-xl'} mx-auto space-y-3.5 pb-20`}>
      {/* Tab 5, PIN rounds only: the countdown and "X of N scored". */}
      {countdown && <CountdownBox countdown={countdown} />}
      {pinRound && (
        <p aria-label="Teams scored" className="text-center text-sm font-semibold text-tac-stone-200">
          {myScored.length} of {teams.length} scored
        </p>
      )}

      {/* Top Bar: Judge Identity Selector & Submissions Pill (MSP-29) */}
      <div className="bg-tac-ink-800 rounded-sm border border-tac-ink-700 p-3 flex flex-wrap items-center justify-between gap-2 shadow-tac-xs">
        {lockedJudgeId === undefined && (
        <div className="flex items-center space-x-2 min-w-0 flex-1">
          <UserCheck className="w-4 h-4 shrink-0 text-tac-gold-500" />
          <span className="text-xs text-tac-stone-400">Judge:</span>
          <select
            value={currentJudge?.id}
            onChange={(e) => handleJudgeChange(e.target.value)}
            className="min-w-0 max-w-full bg-tac-ink-950 border border-tac-ink-600 text-tac-gold-400 font-semibold text-xs rounded-xs px-2 py-1 focus:outline-none focus:border-tac-gold-700"
          >
            {judges.map((j) => (
              <option key={j.id} value={j.id}>
                {j.name} {j.boothAssigned ? `(${j.boothAssigned})` : ''}
              </option>
            ))}
          </select>
        </div>
        )}

        {/* My Submissions Counter button (MSP-24) */}
        <button
          onClick={() => setViewingHistory(!viewingHistory)}
          className="flex shrink-0 items-center space-x-1 px-2.5 py-1 bg-tac-ink-900 hover:bg-tac-ink-700 text-tac-stone-300 text-xs rounded-xs border border-tac-ink-700 transition-colors"
          title="See and change the scores you have sent"
        >
          <History className="w-3.5 h-3.5 text-tac-gold-400" />
          <span>
            My scores ({myScored.length}/{teams.length})
          </span>
        </button>
        {onSignOut && (
          <button
            onClick={onSignOut}
            className="flex shrink-0 items-center space-x-1 px-2.5 py-1 bg-tac-ink-900 hover:bg-tac-ink-700 text-tac-stone-300 text-xs rounded-xs border border-tac-ink-700 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 text-tac-gold-400" />
            <span>Sign out</span>
          </button>
        )}
      </div>

      {/* History Drawer if open (MSP-24: Low-stakes score correction) */}
      {viewingHistory && (
        <div className="bg-tac-ink-800 p-4 rounded-sm border border-tac-gold-700/60 space-y-2 animate-fade-in shadow-tac-md">
          <div className="flex items-center justify-between pb-2 border-b border-tac-ink-700">
            <h4 className="text-xs font-display font-bold uppercase tracking-wider text-tac-gold-400">
              My scores: tap a team to change its score
            </h4>
            <button
              onClick={() => setViewingHistory(false)}
              className="text-xs text-tac-stone-400 hover:text-white px-1.5 py-0.5 rounded-xs"
            >
              ✕ Close
            </button>
          </div>

          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {teams.map((team) => {
              const sub = mySubmissions.find((s) => s.teamId === team.id);
              return (
                <div
                  key={team.id}
                  onClick={() => {
                    goToTeam(team.id);
                    setViewingHistory(false);
                  }}
                  className={`p-2 rounded-xs border flex items-center justify-between cursor-pointer transition-colors ${
                    team.id === selectedTeamId
                      ? 'bg-tac-ink-950 border-tac-gold-600'
                      : 'bg-tac-ink-900 border-tac-ink-700 hover:bg-tac-ink-950'
                  }`}
                >
                  <div>
                    <span className="text-xs font-semibold text-white block">
                      {team.name}
                    </span>
                    {showGroup && <span className="text-[10px] text-tac-stone-400">{team.boothCategory}</span>}
                  </div>
                  {sub && !isSubmittedScore(sub) ? (
                    <span className="px-1.5 py-0.5 bg-tac-gold-950 text-tac-gold-300 border border-tac-gold-800 text-[10px] rounded-xs font-semibold">
                      Draft
                    </span>
                  ) : sub ? (
                    <div className="flex items-center space-x-2">
                      <span className="text-xs font-bold text-tac-gold-400">
                        {sub.rawTotal} pts
                      </span>
                      <span className="px-1.5 py-0.5 bg-green-950 text-green-400 border border-green-800 text-[10px] rounded-xs font-semibold flex items-center space-x-1">
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        <span>Submitted</span>
                      </span>
                    </div>
                  ) : (
                    <span className="text-[10px] text-amber-400/80 italic">Pending score</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sticky Team Header (MSP-21: Large Type Visible Without Scrolling).
          Offset = app header height: 4px gold bar + h-16/h-20 + 1px border. */}
      <div className="sticky top-[69px] sm:top-[85px] z-40 bg-tac-ink-950 border-2 border-tac-gold-700/80 rounded-sm p-3.5 shadow-tac-lg text-center space-y-1">
        <div className="flex items-center justify-between text-[11px] text-tac-stone-400">
          <span className="uppercase tracking-widest text-tac-gold-500 font-bold">
            {activeRound.name}
          </span>
          {activeRound.status === 'live' ? (
            <span className="inline-flex items-center space-x-1 text-green-400 font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse"></span>
              <span>LIVE</span>
            </span>
          ) : (
            <span className="text-tac-stone-500 uppercase">{activeRound.status}</span>
          )}
        </div>

        {/* TEAM NAME IN LARGE DISPLAY TYPOGRAPHY (MSP-21) */}
        <h1 className="font-display font-black text-2xl sm:text-3xl text-white tracking-wide uppercase pt-0.5">
          {selectedTeam?.name}
        </h1>

        <div className="flex items-center justify-center space-x-2 text-xs text-tac-stone-300 font-light">
          <span>{selectedTeam && showGroup ? boothLabel(competition, selectedTeam.boothCategory) : ''}</span>
        </div>

        {/* Story F: the staff-controlled finale timer. Round 1 has none. */}
        {activeRound.roundType === 'finale' && activeRound.status === 'live' && (
          <JudgeFinaleTimer />
        )}

        {/* Horizontal Quick-Select Team Strip with Submission Status */}
        {/* EH Round 1 testing, step 4.7: the scroll area never centres its
            row. Centring a row wider than the screen pushes the first teams
            past the left edge, where Chrome and Firefox can't scroll. The row
            inside centres itself with auto margins only when it fits. */}
        <div ref={stripRef} role="group" aria-label="Teams" className="pt-2 overflow-x-auto pb-1">
          <div className="flex items-center w-max mx-auto space-x-1">
          {teams.map((t, idx) => {
            const hasScored = myScored.some((s) => s.teamId === t.id);
            const isSelected = t.id === selectedTeam.id;

            return (
              <button
                key={t.id}
                ref={(el) => {
                  if (el) stripButtons.current.set(t.id, el);
                  else stripButtons.current.delete(t.id);
                }}
                aria-current={isSelected ? 'true' : undefined}
                onClick={() => goToTeam(t.id)}
                className={`px-2.5 py-1 text-xs rounded-xs font-semibold whitespace-nowrap transition-colors flex items-center space-x-1 shrink-0 ${
                  isSelected
                    ? 'bg-tac-gold-700 text-tac-ink-900 shadow-tac-xs'
                    : hasScored
                    ? 'bg-tac-ink-900 text-green-400 border border-green-800/60'
                    : 'bg-tac-ink-900 text-tac-stone-400 hover:text-white'
                }`}
              >
                <span>#{idx + 1} {t.name.split(' ')[0]}</span>
                {hasScored && <CheckCircle2 className="w-3 h-3 text-green-400" />}
              </button>
            );
          })}
          </div>
        </div>
      </div>

      {/* Scorecard (MSP-22): every criterion and its point range at a glance.
          Tap a row to jump to it. Point definitions stay on each criterion below. */}
      {/* PIN rounds: the Rubric band below shows every category instead. */}
      {!pinRound && (
      <nav aria-label="Scorecard" className="bg-tac-ink-900 border border-tac-ink-700 rounded-sm divide-y divide-tac-ink-800">
        {activeRound.rubric.criteria.map((c, i) => {
          const val = scores[c.id];
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => jumpTo(c.id)}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-tac-ink-800 transition-colors"
            >
              <span className="text-[10px] font-mono font-bold text-tac-gold-500 w-4 shrink-0">{i + 1}</span>
              <span className="flex-1 min-w-0 truncate text-xs text-tac-stone-200">{c.title}</span>
              <span className="text-[10px] text-tac-stone-500 shrink-0">0 to {c.maxPoints}</span>
              <span
                className={`w-9 text-right text-xs font-display font-black shrink-0 ${
                  val === undefined ? 'text-tac-stone-600' : 'text-tac-gold-400'
                }`}
              >
                {val === undefined ? '-' : val}
              </span>
            </button>
          );
        })}
      </nav>
      )}

      {/* Confirmation Receipt Banner (MSP-23). PIN rounds use the bar below. */}
      {submissionReceipt && !pinRound && (
        <div
          className={`p-3.5 rounded-sm text-xs space-y-1 shadow-tac-md animate-fade-in border ${
            refused ? 'bg-red-950/90 border-red-600 text-red-200' : 'bg-green-950/90 border-green-700 text-green-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              {refused ? (
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />
              )}
              <span className="font-bold text-white text-sm">
                {refused ? 'Not saved' : 'Score saved'}
              </span>
            </div>
            <span className="text-[10px] text-green-300 font-mono">
              {/* Always Central (the deadline's time zone), labelled CT, wherever the judge is. */}
              {formatCentral(submissionReceipt.updatedAt || submissionReceipt.submittedAt)}
            </span>
          </div>
          {!refused && (
            <p className="text-green-300">
              Recorded <strong>{submissionReceipt.rawTotal} / {maxPossible} points</strong> for{' '}
              <strong>{selectedTeam.name}</strong>.
            </p>
          )}
          {cloud.enabled && sendState && (
            <p role="status" className={sendState === 'failed' ? 'text-red-300 font-semibold' : 'text-green-300'}>
              {sendState === 'sending' && 'Saved on this device, sending to staff. It sends by itself when the connection is back.'}
              {sendState === 'sent' && 'Sent to staff.'}
              {sendState === 'failed' && `Your score for ${selectedTeam.name} was not saved. Show this screen to staff.`}
            </p>
          )}

          {/* One-Tap Auto Advance to Next Team */}
          {nextTeam && !refused && (
            <div className="pt-2 border-t border-green-800/80 flex items-center justify-between">
              <span className="text-[11px] text-green-300">Ready for the next pitch?</span>
              <button
                type="button"
                onClick={() => goToTeam(nextTeam.id)}
                className="flex items-center space-x-1.5 px-3 py-1.5 bg-tac-gold-700 hover:bg-tac-gold-600 text-tac-ink-900 font-bold text-xs rounded-xs shadow-tac-xs transition-colors"
              >
                <span>Score Next: {nextTeam.name}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Scoring Form with Thumb-Friendly Controls (MSP-10, MSP-12, MSP-22) */}
      {/* After the close time (no grace): what is left, and who to ask. */}
      {scoringClosed && (
        <p className="text-sm text-tac-stone-300 bg-tac-ink-800 border border-tac-ink-600 rounded-xs px-3 py-2">
          {notSubmitted === 0 ? (
            'Scoring is closed. All your scores were submitted. Thank you!'
          ) : (
            <>
              Scoring is closed. {notSubmitted} of your teams {notSubmitted === 1 ? "wasn't" : "weren't"} submitted. Need more
              time? Contact the TAC team at <TacEmail />.
            </>
          )}
        </p>
      )}
      {/* PIN rounds (Steph's Canva layout): a full-width "Rubric" band with
          the score box for every category, compact enough to be one band on
          a laptop, and Submit in it. Other rounds keep today's form. */}
      <form
        onSubmit={handleSubmit}
        {...(pinRound ? { 'aria-label': 'Rubric', role: 'region' } : {})}
        className={pinRound ? 'bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-3 space-y-3' : undefined}
      >
        {pinRound && <h2 className="font-display font-bold text-sm text-white">Rubric</h2>}
        {conflict && (
          <ConflictBox
            conflict={conflict}
            changes={conflictChanges!}
            maxPossible={maxPossible}
            onUseMine={applyMyChanges}
            onKeepSaved={keepSavedScore}
          />
        )}
        {/* Turns off every score box, button and note box at once. */}
        <fieldset disabled={scoringClosed} aria-label="Scoring form" className="space-y-3.5 min-w-0 border-0 p-0 m-0">
        {pinRound && (
          <div
            data-part="rubric-categories"
            className="grid gap-2"
            style={{
              gridTemplateColumns: wide ? `repeat(${activeRound.rubric.criteria.length}, minmax(0, 1fr))` : 'minmax(0, 1fr)',
            }}
          >
            {activeRound.rubric.criteria.map((criterion, index) => {
              const currentScore = scores[criterion.id] ?? 0;
              return (
                <div
                  key={criterion.id}
                  id={`criterion-${criterion.id}`}
                  className="bg-tac-ink-900 rounded-sm border border-tac-ink-700 p-2.5 space-y-2 min-w-0"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-mono font-bold text-tac-gold-500 block">CATEGORY 0{index + 1}</span>
                      <h3 className="font-display font-bold text-xs text-tac-stone-100 leading-snug">{criterion.title}</h3>
                      <span className="text-[10px] text-tac-stone-500">0 to {criterion.maxPoints}</span>
                    </div>
                  </div>
                  {renderStepper(criterion, currentScore)}
                  {entryNotes[criterion.id] && (
                    <p role="alert" className="text-xs font-semibold text-red-300">
                      {entryNotes[criterion.id]}
                    </p>
                  )}
                  {/* The rubric guidance, a tap away so the band stays compact. */}
                  <details className="text-xs text-tac-stone-300">
                    <summary className="cursor-pointer text-[11px] text-tac-gold-400">What to listen for</summary>
                    <p className="italic leading-relaxed mt-1">{criterion.description}</p>
                    <JudgeBandStrip bands={criterion.scaleAnchors} score={currentScore} />
                  </details>
                </div>
              );
            })}
          </div>
        )}
        {!pinRound && activeRound.rubric.criteria.map((criterion, index) => {
          const currentScore = scores[criterion.id] ?? 0;

          // Quick preset buttons (e.g. 10, 8, 6, 4, 2 for a 10-point scale)
          const presets = [
            criterion.maxPoints,
            Math.round(criterion.maxPoints * 0.8),
            Math.round(criterion.maxPoints * 0.6),
            Math.round(criterion.maxPoints * 0.4),
            Math.round(criterion.maxPoints * 0.2),
          ];

          return (
            <div
              key={criterion.id}
              id={`criterion-${criterion.id}`}
              className="scroll-mt-[230px] sm:scroll-mt-[260px] bg-tac-ink-900 rounded-sm border border-tac-ink-700 p-4 space-y-3 hover:border-tac-gold-700/60 transition-colors shadow-tac-xs"
            >
              {/* Category Header */}
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-mono font-bold text-tac-gold-500 block">
                    CATEGORY 0{index + 1}
                  </span>
                  <h3 className="font-display font-bold text-sm text-tac-stone-100">
                    {criterion.title}
                  </h3>
                </div>

                {renderStepper(criterion, currentScore)}
              </div>

              {entryNotes[criterion.id] && (
                <p role="alert" className="text-xs font-semibold text-red-300">
                  {entryNotes[criterion.id]}
                </p>
              )}

              {/* Quick-Tap Presets Strip */}
              <div className="flex items-center space-x-1 pt-1">
                <span className="text-[10px] text-tac-stone-500 uppercase mr-1">Quick:</span>
                {presets.map((pt, pIdx) => (
                  <button
                    key={`${pt}-${pIdx}`}
                    type="button"
                    onClick={() => handleScoreDirect(criterion.id, pt)}
                    className={`flex-1 py-1 text-[11px] font-bold rounded-xs border transition-colors ${
                      currentScore === pt
                        ? 'bg-tac-gold-700 border-tac-gold-600 text-tac-ink-900'
                        : 'bg-tac-ink-950 border-tac-ink-800 text-tac-stone-400 hover:text-white'
                    }`}
                  >
                    {pt}
                  </button>
                ))}
              </div>

              {/* Inline Rubric Guidance ("What You're Listening For" - MSP-12) */}
              <div className="bg-tac-ink-950/80 p-2.5 rounded-xs border-l-2 border-tac-gold-600 text-xs text-tac-stone-300">
                <span className="text-[10px] text-tac-gold-400 uppercase font-semibold block mb-0.5">
                  What You're Listening For:
                </span>
                <p className="italic text-tac-stone-300 leading-relaxed">{criterion.description}</p>
              </div>

              {/* Point definitions, always visible (MSP-12) */}
              <JudgeBandStrip bands={criterion.scaleAnchors} score={currentScore} />
            </div>
          );
        })}

        {/* Constructive Founder Feedback Section */}
        <div
          className={`bg-tac-ink-900 rounded-sm border border-tac-ink-700 ${
            wide ? 'p-3 grid grid-cols-2 gap-x-3 gap-y-2' : 'p-4 space-y-3'
          }`}
        >
          <div className={`flex items-center space-x-1.5 text-xs text-tac-gold-400 font-semibold ${wide ? 'col-span-2' : ''}`}>
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Feedback for the founders (optional)</span>
          </div>

          <div>
            <label className="text-[11px] text-tac-stone-400 block mb-1">
              One thing that worked well:
            </label>
            <input
              type="text"
              value={feedbackWorked}
              onChange={(e) => {
                setFeedbackWorked(e.target.value);
                markChanged();
              }}
              placeholder="Specific strength, persuasive market data, confident delivery..."
              className="w-full bg-tac-ink-950 border border-tac-ink-700 rounded-xs px-3 py-2 text-xs text-white focus:outline-none focus:border-tac-gold-700"
            />
          </div>

          <div>
            <label className="text-[11px] text-tac-stone-400 block mb-1">
              One thing that would make it stronger:
            </label>
            <input
              type="text"
              value={feedbackImprove}
              onChange={(e) => {
                setFeedbackImprove(e.target.value);
                markChanged();
              }}
              placeholder="Competitive differentiation, clearer customer persona, traction..."
              className="w-full bg-tac-ink-950 border border-tac-ink-700 rounded-xs px-3 py-2 text-xs text-white focus:outline-none focus:border-tac-gold-700"
            />
          </div>
        </div>
        </fieldset>

        {/* Sticky Mobile Submit Bar with Next Team Action (MSP-23, MSP-24).
            Outside the turned-off area so "Next" still opens the next team
            after the close time; Submit is turned off on its own. */}
        <div className="!mt-3.5 sticky bottom-2 z-40 bg-tac-ink-950 border-2 border-tac-gold-700/80 rounded-sm shadow-tac-lg">
          {barStatus && (
            <div
              role="status"
              className={`flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold border-b ${
                barStatus.tone === 'ok'
                  ? 'bg-green-950 text-green-300 border-green-800'
                  : barStatus.tone === 'bad'
                  ? 'bg-red-950 text-red-200 border-red-700'
                  : 'bg-tac-gold-950 text-tac-gold-300 border-tac-gold-800'
              }`}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                {barStatus.tone === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                {barStatus.tone === 'bad' && <AlertTriangle className="w-4 h-4 shrink-0" />}
                <span className="truncate">{barStatus.text}</span>
              </span>
              {barStatus.tone === 'ok' && nextTeam && (
                <button
                  type="button"
                  onClick={() => goToTeam(nextTeam.id)}
                  className="shrink-0 flex items-center gap-1 text-tac-gold-300 hover:text-white underline underline-offset-2"
                >
                  Next: {nextTeam.name.split(' ')[0]}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
          {pinRound && otherBackToDraft && !backToDraft && (
            <div role="alert" className="px-3.5 py-2 text-xs font-semibold border-b bg-tac-gold-950 text-tac-gold-200 border-tac-gold-800">
              Back to draft on your other device: submit again when it's ready.
            </div>
          )}
          {pinRound && backToDraft && (
            <div role="alert" className="px-3.5 py-2 text-xs font-semibold border-b bg-tac-gold-950 text-tac-gold-200 border-tac-gold-800">
              Back to draft: fill in every category and submit again.
            </div>
          )}
          {pinRound && !scoringClosed && (
            <p className="px-3.5 pt-2 text-[11px] text-tac-stone-400">Wait for "Saved" before switching devices.</p>
          )}
          {formError && (
            <div role="alert" className="px-3.5 py-2 text-xs font-semibold border-b bg-red-950 text-red-200 border-red-700 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          <div className="p-3.5 flex items-center justify-between">
          <div>
            <span className="text-[10px] text-tac-stone-400 uppercase tracking-wider block">
              Total Score
            </span>
            <div className="flex items-baseline space-x-1.5">
              <span className="font-display font-black text-2xl text-tac-gold-400">
                {finalTally}
              </span>
              <span className="text-xs text-tac-stone-400 font-medium">
                / {maxPossible} pts
              </span>
            </div>
          </div>

          <button
            type="submit"
            disabled={scoringClosed || (pinRound && pinSubmitted)}
            className="disabled:opacity-60 disabled:cursor-default flex items-center space-x-2 px-6 py-3 bg-tac-gold-700 hover:bg-tac-gold-600 text-tac-ink-900 font-display font-bold text-xs uppercase tracking-wider rounded-xs shadow-tac-md transition-all active:scale-95"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{pinRound ? (pinSubmitted ? 'Submitted' : 'Submit Score') : isEditing ? 'Update Score' : 'Submit Score'}</span>
          </button>
          </div>
        </div>
      </form>

      {/* Tab 4: the pitch video and the written summary, below the band. */}
      {pinRound && pitch && selectedTeam && (
        <PitchPanels teamName={selectedTeam.name} entry={pitch.entries[selectedTeam.id]} sections={pitch.sections} wide={wide} />
      )}
    </div>
  );
};
