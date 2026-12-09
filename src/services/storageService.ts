import {
  Competition,
  RubricTemplate,
  Round,
  Criterion,
  Judge,
  JudgeScoreSubmission,
  ScoreBase,
  Team,
  TeamScoreSummary,
} from '../types';
import { INITIAL_COMPETITION, BUILT_IN_TEMPLATES } from '../data/seedData';
import { computeTeamSummaries } from './scoring';
import { nextVersion, scoresForRubric } from './judgeScores';
import { isInRegion } from './regions';
import { boothStandings, finaleRound, missingScores, teamHasRoundScores } from './finalists';
import { EH_DATE, EH_FINALE_RUBRIC_NAME, EH_ROUND2_NAME, EH_ROUND3_NAME, handEntrySetup } from './ehUpload';

// MSP-45: the shared database layer (services/cloud.ts) registers these hooks
// so that local saves are also sent to Firebase. Without them (tests, or no
// Firebase settings yet) the app works on this device only, as before.
export interface CloudHooks {
  onCompetitionSaved: (comp: Competition) => void;
  onSubmissionSaved: (sub: JudgeScoreSubmission) => void;
  // Two staff at once (EH Dec 16 hand entry): one team or judge change,
  // applied by the database layer to the latest shared record, so it never
  // undoes another person's change. Without it, the whole record is saved.
  onCompetitionChange?: (change: (comp: Competition) => Competition) => void;
}

// A new team or judge id. The random end keeps two laptops that add at the
// same moment from making the same id.
const newId = (kind: 'team' | 'judge') => `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

// Fired on window whenever data changes because another device changed it.
export const DATA_CHANGED_EVENT = 'tac-data-changed';

// One record per judge, team and round, so a score saved twice (for example
// once offline and once again later) can never become two scores.
export const submissionId = (roundId: string, teamId: string, judgeId: string): string =>
  `${roundId}__${teamId}__${judgeId}`;

const STORAGE_KEYS = {
  COMPETITION: 'tac_competition_v2',
  TEMPLATES: 'tac_templates_v2',
  SUBMISSIONS: 'tac_submissions_v2',
  ACTIVE_JUDGE: 'tac_active_judge_v2',
};

class StorageService {
  private isBrowser = typeof window !== 'undefined';
  private hooks: CloudHooks | null = null;

  setCloudHooks(hooks: CloudHooks | null): void {
    this.hooks = hooks;
  }

  // Store data that came from the shared database. Does not send it back.
  applyRemoteCompetition(comp: Competition): void {
    this.writeLocal(STORAGE_KEYS.COMPETITION, comp);
    this.notifyChanged();
  }

  applyRemoteSubmissions(subs: JudgeScoreSubmission[]): void {
    this.writeLocal(STORAGE_KEYS.SUBMISSIONS, subs);
    this.notifyChanged();
  }

  // EH Round 1: when a judge signs out, their PIN-round scores leave this
  // phone's copy, so the next person on the phone cannot see them.
  removeRoundSubmissions(roundIds: string[]): void {
    if (!roundIds.length) return;
    this.writeLocal(
      STORAGE_KEYS.SUBMISSIONS,
      this.getAllSubmissions().filter((s) => !roundIds.includes(s.roundId))
    );
    this.notifyChanged();
  }

  private notifyChanged(): void {
    if (this.isBrowser) window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
  }

  private writeLocal(key: string, value: unknown): void {
    if (!this.isBrowser) return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.error('Failed to save to storage', e);
    }
  }

  getCompetition(): Competition {
    if (!this.isBrowser) return INITIAL_COMPETITION;
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.COMPETITION);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.error('Failed to load competition from storage', e);
    }
    this.writeLocal(STORAGE_KEYS.COMPETITION, INITIAL_COMPETITION);
    return INITIAL_COMPETITION;
  }

  saveCompetition(comp: Competition): void {
    this.writeLocal(STORAGE_KEYS.COMPETITION, comp);
    this.hooks?.onCompetitionSaved(comp);
  }

  // One change to the competition (add, fix or remove a team or judge). It
  // shows here at once; the shared database applies the same change to its
  // latest copy, so two staff working at the same time keep both changes.
  // The change must work on any copy: it names the team or judge by id.
  private changeCompetition(change: (comp: Competition) => Competition): void {
    const next = change(this.getCompetition());
    this.writeLocal(STORAGE_KEYS.COMPETITION, next);
    if (this.hooks?.onCompetitionChange) this.hooks.onCompetitionChange(change);
    else this.hooks?.onCompetitionSaved(next);
  }

  // EH Round 1 hand entry: "Set up Round 1 for hand entry" (see
  // handEntrySetup). Only while Round 1 is a draft with no scores, as right
  // after the Dec 16 reset.
  setUpRound1HandEntry(): { ok: true } | { ok: false; error: 'no-round-1' | 'not-draft' | 'has-scores' } {
    const round1 = this.getCompetition().rounds.find((r) => r.roundType === 'booth');
    if (!round1) return { ok: false, error: 'no-round-1' };
    if (round1.status !== 'draft' || round1.isLocked) return { ok: false, error: 'not-draft' };
    if (this.roundHasScores(round1.id)) return { ok: false, error: 'has-scores' };
    this.changeCompetition(handEntrySetup);
    return { ok: true };
  }

  getTemplates(): RubricTemplate[] {
    if (!this.isBrowser) return BUILT_IN_TEMPLATES;
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.TEMPLATES);
      if (saved) {
        const userTemplates: RubricTemplate[] = JSON.parse(saved);
        const userIds = new Set(userTemplates.map((t) => t.id));
        return [...userTemplates, ...BUILT_IN_TEMPLATES.filter((b) => !userIds.has(b.id))];
      }
    } catch (e) {
      console.error('Failed to load templates from storage', e);
    }
    return BUILT_IN_TEMPLATES;
  }

  saveTemplate(template: Omit<RubricTemplate, 'id' | 'createdAt'>): RubricTemplate {
    const templates = this.getTemplates();
    const newTemplate: RubricTemplate = {
      ...template,
      id: `template-${Date.now()}`,
      createdAt: new Date().toISOString(),
      isBuiltIn: false,
    };
    const updated = [newTemplate, ...templates.filter((t) => !t.isBuiltIn)];
    if (this.isBrowser) {
      localStorage.setItem(STORAGE_KEYS.TEMPLATES, JSON.stringify(updated));
    }
    return newTemplate;
  }

  deleteTemplate(templateId: string): boolean {
    const templates = this.getTemplates();
    const target = templates.find((t) => t.id === templateId);
    if (!target || target.isBuiltIn) return false;

    const filtered = templates.filter((t) => t.id !== templateId && !t.isBuiltIn);
    if (this.isBrowser) {
      localStorage.setItem(STORAGE_KEYS.TEMPLATES, JSON.stringify(filtered));
    }
    return true;
  }

  // A fully independent copy: new criterion IDs and deep-copied point
  // definitions, so editing either round never changes the other.
  private cloneRound(source: Round, id: string, name: string): Round {
    const criteria: Criterion[] = source.rubric.criteria.map((c) => ({
      ...c,
      id: `crit-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      scaleAnchors: c.scaleAnchors ? JSON.parse(JSON.stringify(c.scaleAnchors)) : undefined,
    }));
    return {
      id,
      name,
      roundType: 'finale',
      status: 'draft',
      isLocked: false,
      rubric: { id: `rubric-${id}`, name: `${name} Rubric`, criteria },
    };
  }

  duplicateRound(sourceRoundId: string, newRoundName: string): Round | null {
    const comp = this.getCompetition();
    const sourceRound = comp.rounds.find((r) => r.id === sourceRoundId);
    if (!sourceRound) return null;

    const clonedRound = this.cloneRound(sourceRound, `round-${Date.now()}`, newRoundName);
    comp.rounds.push(clonedRound);
    this.saveCompetition(comp);
    return clonedRound;
  }

  // MSP-33: Round 1 is the booth round (or the first round); Round 2 is any
  // other finale round.
  findRound1And2(rounds: Round[]): { round1?: Round; round2?: Round } {
    const round1 = rounds.find((r) => r.roundType === 'booth') || rounds[0];
    const round2 = rounds.find((r) => r.roundType === 'finale' && r.id !== round1?.id);
    return { round1, round2 };
  }

  // MSP-33: create Round 2 as a copy of Round 1, or replace an existing
  // Round 2 that is still an editable draft. A Round 2 that has been opened
  // is never overwritten.
  copyRound1ToRound2(): Round | null {
    const comp = this.getCompetition();
    const { round1, round2 } = this.findRound1And2(comp.rounds);
    if (!round1) return null;
    if (round2 && (round2.status !== 'draft' || round2.isLocked)) return null;

    if (round2) {
      const replacement = this.cloneRound(round1, round2.id, round2.name);
      comp.rounds = comp.rounds.map((r) => (r.id === round2.id ? replacement : r));
      this.saveCompetition(comp);
      return replacement;
    }
    const created = this.cloneRound(round1, `round-${Date.now()}`, 'Round 2: Pitch Finale');
    comp.rounds.push(created);
    this.saveCompetition(comp);
    return created;
  }

  // EH Pitch Finale ("Set up EH Rounds 2 and 3", staff). Round 2 (the first
  // finale round, same id) and Round 3 (the second, added if missing) get a
  // copy of Round 1's rubric, their names, and hand-picked teams (none yet;
  // teams already picked are kept). Also sets the header's date line, which
  // has no screen of its own. Only while both are drafts with no scores, so
  // it never changes a round being judged. Pressing it again adds nothing.
  setUpEhFinale(): { ok: true } | { ok: false; error: 'no-round-1' | 'not-draft' | 'has-scores' } {
    const comp = this.getCompetition();
    const round1 = comp.rounds.find((r) => r.roundType === 'booth');
    if (!round1) return { ok: false, error: 'no-round-1' };
    const [round2, round3] = comp.rounds.filter((r) => r.roundType === 'finale');
    const existing = [round2, round3].filter((r): r is Round => !!r);
    if (existing.some((r) => r.status !== 'draft' || r.isLocked)) return { ok: false, error: 'not-draft' };
    if (existing.some((r) => this.roundHasScores(r.id))) return { ok: false, error: 'has-scores' };
    const make = (id: string, name: string, old: Round | undefined): Round => {
      const copy = this.cloneRound(round1, id, name);
      return { ...copy, rubric: { ...copy.rubric, name: EH_FINALE_RUBRIC_NAME }, teamIds: old?.teamIds ?? [] };
    };
    const id3 = round3?.id ?? (comp.rounds.some((r) => r.id === 'round-3') ? `round-${Date.now()}` : 'round-3');
    const r2 = make(round2?.id ?? `round-${Date.now()}-2`, EH_ROUND2_NAME, round2);
    const r3 = make(id3, EH_ROUND3_NAME, round3);
    const rounds = comp.rounds.map((r) => (r.id === round2?.id ? r2 : r.id === round3?.id ? r3 : r));
    if (!round2) rounds.push(r2);
    if (!round3) rounds.push(r3);
    this.saveCompetition({ ...comp, date: EH_DATE, rounds });
    return { ok: true };
  }

  // EH Pitch Finale: the teams staff picked by hand for Round 2 or 3. Only a
  // hand-picked finale round (teamIds set by "Set up EH Rounds 2 and 3"), and
  // not once it is completed. Teams may be added at any time; a team that
  // already has scores in this round stays (as with today's finalist swap).
  setRoundTeams(
    roundId: string,
    teamIds: string[]
  ): { ok: true } | { ok: false; error: 'not-picked-round' | 'completed' } | { ok: false; error: 'has-scores'; teamId: string } {
    const comp = this.getCompetition();
    const round = comp.rounds.find((r) => r.id === roundId);
    if (!round || round.roundType !== 'finale' || !round.teamIds) return { ok: false, error: 'not-picked-round' };
    if (round.status === 'completed') return { ok: false, error: 'completed' };
    const subs = this.getAllSubmissions();
    const dropped = round.teamIds.find((id) => !teamIds.includes(id) && teamHasRoundScores(subs, roundId, id));
    if (dropped) return { ok: false, error: 'has-scores', teamId: dropped };
    const ids = [...new Set(teamIds)];
    this.saveCompetition({ ...comp, rounds: comp.rounds.map((r) => (r.id === roundId ? { ...r, teamIds: ids } : r)) });
    return { ok: true };
  }

  setRoundStatus(roundId: string, status: 'draft' | 'live' | 'completed'): Competition {
    const comp = this.getCompetition();
    const round = comp.rounds.find((r) => r.id === roundId);
    if (round) {
      round.status = status;
      if (status === 'live') {
        round.isLocked = true;
      }
      // MSP-57: a round opened by mistake can be unlocked again, but only
      // before anyone has scored it. Once a score exists the rubric stays locked.
      if (status === 'draft' && !this.roundHasScores(roundId)) {
        round.isLocked = false;
      }
      this.saveCompetition(comp);
    }
    return comp;
  }

  roundHasScores(roundId: string): boolean {
    return this.getAllSubmissions().some((s) => s.roundId === roundId);
  }

  setWinningRegionBonus(regionName: string | undefined): Competition {
    const comp = this.getCompetition();
    comp.winningRegion = regionName;
    comp.bonusPointsApplied = !!regionName;

    comp.teams.forEach((team) => {
      if (isInRegion(team, regionName)) {
        team.bonusPoints = 5;
      } else {
        team.bonusPoints = 0;
      }
    });

    this.saveCompetition(comp);
    return comp;
  }

  applyTemplateToCompetition(templateId: string): Competition | null {
    const templates = this.getTemplates();
    const template = templates.find((t) => t.id === templateId);
    if (!template) return null;

    const comp = this.getCompetition();
    // MSP-32: a live round's rubric is locked, so a template cannot replace it.
    if (comp.rounds.some((r) => r.status === 'live')) return null;
    // Loaded rounds start fresh: new IDs (scores are filed by round ID, so a
    // past competition's scores never appear in the new setup), editable
    // drafts, and no finalized results carried over from the past.
    const stamp = Date.now();
    comp.rounds = (JSON.parse(JSON.stringify(template.rounds)) as Round[]).map((r, i) => {
      const id = `round-${stamp}-${i + 1}`;
      return {
        id,
        name: r.name,
        roundType: r.roundType,
        status: 'draft',
        isLocked: false,
        rubric: { ...r.rubric, id: `rubric-${id}` },
        ...(r.boothCategories ? { boothCategories: r.boothCategories } : {}),
      };
    });
    this.saveCompetition(comp);
    return comp;
  }

  // --- JUDGE ROSTER MANAGEMENT ---
  addJudge(judge: Omit<Judge, 'id'>): Judge {
    const newJudge: Judge = { ...judge, id: newId('judge') };
    this.changeCompetition((c) => (c.judges.some((j) => j.id === newJudge.id) ? c : { ...c, judges: [...c.judges, newJudge] }));
    return newJudge;
  }

  // MSP-38: move a Round 1 judge to another booth (or to no booth).
  updateJudge(judgeId: string, changes: Partial<Omit<Judge, 'id'>>): Judge | null {
    const judge = this.getCompetition().judges.find((j) => j.id === judgeId);
    if (!judge) return null;
    this.changeCompetition((c) => ({ ...c, judges: c.judges.map((j) => (j.id === judgeId ? { ...j, ...changes } : j)) }));
    return { ...judge, ...changes };
  }

  removeJudge(judgeId: string): boolean {
    if (!this.getCompetition().judges.some((j) => j.id === judgeId)) return false;
    this.changeCompetition((c) => ({ ...c, judges: c.judges.filter((j) => j.id !== judgeId) }));
    return true;
  }

  // --- TEAM EDITOR (MSP-43) ---
  addTeam(team: { name: string; founderNames?: string; school?: string; boothCategory: string }): Team {
    const newTeam: Team = { ...team, id: newId('team'), bonusPoints: 0 };
    this.changeCompetition((c) => (c.teams.some((t) => t.id === newTeam.id) ? c : { ...c, teams: [...c.teams, newTeam] }));
    return newTeam;
  }

  updateTeam(teamId: string, changes: Partial<Omit<Team, 'id'>>): Team | null {
    const team = this.getCompetition().teams.find((t) => t.id === teamId);
    if (!team) return null;
    this.changeCompetition((c) => ({ ...c, teams: c.teams.map((t) => (t.id === teamId ? { ...t, ...changes } : t)) }));
    return { ...team, ...changes };
  }

  teamHasScores(teamId: string): boolean {
    return this.getAllSubmissions().some((s) => s.teamId === teamId);
  }

  // A team with scores is never removed, so no score silently disappears.
  removeTeam(teamId: string): boolean {
    if (this.teamHasScores(teamId)) return false;
    if (!this.getCompetition().teams.some((t) => t.id === teamId)) return false;
    this.changeCompetition((c) => ({ ...c, teams: c.teams.filter((t) => t.id !== teamId) }));
    return true;
  }

  // --- SUBMISSIONS & SCORING (Epic 2 & Epic 3) ---
  getAllSubmissions(): JudgeScoreSubmission[] {
    if (!this.isBrowser) return [];
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SUBMISSIONS);
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      console.error('Failed to load submissions', e);
      return [];
    }
  }

  private saveSubmissions(subs: JudgeScoreSubmission[]): void {
    if (!this.isBrowser) return;
    try {
      localStorage.setItem(STORAGE_KEYS.SUBMISSIONS, JSON.stringify(subs));
    } catch (e) {
      console.error('Failed to save submissions', e);
    }
  }

  // MSP-23: Save score submission
  // PIN rounds pass `base`: the saved version on the judge's form, which may be
  // older than this device's local copy (the other device's newer save). The
  // save starts from it, so the database can refuse it if it is out of date.
  submitJudgeScore(
    payload: Omit<JudgeScoreSubmission, 'id' | 'submittedAt' | 'rawTotal' | 'version' | 'saveId' | 'basedOn'>,
    opts: { base?: ScoreBase | null } = {}
  ): JudgeScoreSubmission {
    const subs = this.getAllSubmissions();
    // EH Round 1, PIN rounds (they pass a state): only the rubric's categories
    // are saved, so the database's rubric check never refuses a category
    // staff have since removed. Other rounds save exactly as before.
    const round = payload.state ? this.getCompetition().rounds.find((r) => r.id === payload.roundId) : undefined;
    if (round) payload = { ...payload, scores: scoresForRubric(round, payload.scores).scores };
    const rawTotal = Object.values(payload.scores).reduce((acc, val) => acc + (val || 0), 0);

    // Check if an existing submission exists for this judge + team + round
    const existingIndex = subs.findIndex(
      (s) =>
        s.judgeId === payload.judgeId &&
        s.teamId === payload.teamId &&
        s.roundId === payload.roundId
    );

    const now = new Date().toISOString();
    const existing = existingIndex >= 0 ? subs[existingIndex] : undefined;
    // PIN rounds: from the form's version. Any other save to a score that has
    // a version (a staff correction): from the local copy, so a judge's
    // out-of-date save can't replace it. Otherwise no version, as before.
    const versionFields =
      'base' in opts ? nextVersion(opts.base) : existing?.saveId ? nextVersion(existing) : {};

    if (existingIndex >= 0) {
      // Update existing (MSP-24)
      const updated: JudgeScoreSubmission = {
        ...subs[existingIndex],
        scores: payload.scores,
        rawTotal,
        feedbackWorkedWell: payload.feedbackWorkedWell,
        feedbackCouldImprove: payload.feedbackCouldImprove,
        updatedAt: now,
        // PIN rounds only: draft or submitted. Other rounds never set it.
        ...(payload.state ? { state: payload.state } : {}),
        ...versionFields,
      };
      subs[existingIndex] = updated;
      this.saveSubmissions(subs);
      this.hooks?.onSubmissionSaved(updated);
      return updated;
    }

    const newSubmission: JudgeScoreSubmission = {
      ...payload,
      id: submissionId(payload.roundId, payload.teamId, payload.judgeId),
      rawTotal,
      submittedAt: now,
      ...versionFields,
    };

    subs.push(newSubmission);
    this.saveSubmissions(subs);
    this.hooks?.onSubmissionSaved(newSubmission);
    return newSubmission;
  }

  // MSP-24: Low-stakes score revision
  updateJudgeScore(
    submissionId: string,
    updates: Partial<JudgeScoreSubmission>
  ): JudgeScoreSubmission | null {
    const subs = this.getAllSubmissions();
    const index = subs.findIndex((s) => s.id === submissionId);
    if (index === -1) return null;

    const current = subs[index];
    const newScores = updates.scores || current.scores;
    const rawTotal = Object.values(newScores).reduce((acc, v) => acc + (v || 0), 0);

    const updated: JudgeScoreSubmission = {
      ...current,
      ...updates,
      scores: newScores,
      rawTotal,
      updatedAt: new Date().toISOString(),
      // A correction to a versioned (PIN-round) score is a new version.
      ...(current.saveId ? nextVersion(current) : {}),
    };

    subs[index] = updated;
    this.saveSubmissions(subs);
    this.hooks?.onSubmissionSaved(updated);
    return updated;
  }

  // MSP-05, MSP-06, MSP-19: Real-time submission matrix & automatic tabulations
  getTeamScoreSummaries(roundId: string): TeamScoreSummary[] {
    const comp = this.getCompetition();
    const round = comp.rounds.find((r) => r.id === roundId) || comp.rounds[0];
    const allSubs = this.getAllSubmissions().filter((s) => s.roundId === round?.id);

    return computeTeamSummaries(comp, round, allSubs);
  }

  // MSP-34 with Story A and the confirm guard.
  // - Missing scores block confirming, unless staff give a reason.
  // - Round 1: each booth's top team (with the bonus) is its winner and goes to
  //   the finale. A tie for first needs staff to pick the winner.
  confirmResults(
    roundId: string,
    finalizedBy: string,
    opts: { reason?: string; tieWinners?: Record<string, string> } = {}
  ): { ok: true } | { ok: false; error: 'missing' | 'tie' | 'not-found'; booths?: string[] } {
    const comp = this.getCompetition();
    const round = comp.rounds.find((r) => r.id === roundId);
    if (!round) return { ok: false, error: 'not-found' };
    const summaries = this.getTeamScoreSummaries(roundId);
    const reason = opts.reason?.trim();
    if (missingScores(summaries) > 0 && !reason) return { ok: false, error: 'missing' };

    if (round.roundType === 'booth') {
      const winners: Record<string, string> = {};
      const unresolved: string[] = [];
      boothStandings(summaries).forEach((st) => {
        if (!st.tied) {
          winners[st.booth] = st.leaders[0].team.id;
          return;
        }
        const pick = opts.tieWinners?.[st.booth];
        if (pick && st.leaders.some((l) => l.team.id === pick)) winners[st.booth] = pick;
        else unresolved.push(st.booth);
      });
      if (unresolved.length) return { ok: false, error: 'tie', booths: unresolved };
      round.boothWinners = winners;
      const finale = finaleRound(comp);
      if (finale) finale.finalists = { ...winners };
    }

    round.isResultsFinalized = true;
    round.finalizedAt = new Date().toISOString();
    round.finalizedBy = finalizedBy;
    round.status = 'completed';
    if (reason) round.confirmReason = reason;
    this.saveCompetition(comp);
    return { ok: true };
  }

  // Story A: a booth winner cannot compete, so that booth's runner-up (or any
  // team from the same booth) takes its place in the finale. Not once the
  // finale has scores for the team being replaced.
  swapFinalist(booth: string, teamId: string): boolean {
    const comp = this.getCompetition();
    const finale = finaleRound(comp);
    const current = finale?.finalists?.[booth];
    if (!finale || !current) return false;
    const team = comp.teams.find((t) => t.id === teamId);
    if (!team || team.boothCategory !== booth) return false;
    if (teamHasRoundScores(this.getAllSubmissions(), finale.id, current)) return false;
    finale.finalists = { ...finale.finalists, [booth]: teamId };
    this.saveCompetition(comp);
    return true;
  }

  // MSP-34: Review and confirm final results
  finalizeResults(roundId: string, finalizedBy: string): Round | null {
    const comp = this.getCompetition();
    const round = comp.rounds.find((r) => r.id === roundId);
    if (!round) return null;

    round.isResultsFinalized = true;
    round.finalizedAt = new Date().toISOString();
    round.finalizedBy = finalizedBy;
    round.status = 'completed';

    this.saveCompetition(comp);
    return round;
  }

  resetToDefaults(): Competition {
    if (this.isBrowser) {
      localStorage.removeItem(STORAGE_KEYS.COMPETITION);
      localStorage.removeItem(STORAGE_KEYS.TEMPLATES);
      localStorage.removeItem(STORAGE_KEYS.SUBMISSIONS);
    }
    return this.getCompetition();
  }
}

export const storageService = new StorageService();
