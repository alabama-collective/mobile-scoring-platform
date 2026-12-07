export type RoundStatus = 'draft' | 'live' | 'completed';
export type RoundType = 'booth' | 'finale';

export interface ScoringScaleAnchor {
  range: string;
  label: string;
  description: string;
}

export interface Criterion {
  id: string;
  title: string;
  description: string;          // MSP-12: Inline rubric guidance / "What You're Listening For"
  maxPoints: number;            // MSP-10: Point ranges supporting > 10 (15, 20, 25, 30+)
  category?: string;            // Round 1 pitch booth category
  scaleAnchors?: ScoringScaleAnchor[]; // MSP-12: Inline scoring breakdown anchors
}

export interface Rubric {
  id: string;
  name: string;
  criteria: Criterion[];
}

export interface Team {
  id: string;
  name: string;
  school?: string;              // MSP-41/43: team lead's school, from src/config/regions.ts
  region?: string;              // Before MSP-41 regions were typed by hand. Unused now: the region comes from the school.
  boothCategory: string;        // Round 1 booth classification
  founderNames?: string;
  bonusPoints: number;          // MSP-35: 5 bonus points when region wins
}

export interface Judge {
  id: string;
  name: string;
  email?: string;
  boothAssigned?: string;       // MSP-38: Round 1 booth, picked from the booth list
  roster?: JudgeRoster;         // Steph's story D: Round 1 judge (default) or finale judge
  roundIds?: string[];          // EH finale: the finale rounds on this judge's panel (none set = every finale round)
}

export type JudgeRoster = 'booth' | 'finale';

export interface BoothDetails {
  category?: string;            // e.g. "HealthTech & Bio"
  location?: string;            // e.g. "Level 2, Bay 14", for floor support
}

export interface JudgeScoreSubmission {
  id: string;
  judgeId: string;
  judgeName: string;
  teamId: string;
  roundId: string;
  scores: Record<string, number>; // criterionId -> points
  rawTotal: number;
  feedbackWorkedWell?: string;
  feedbackCouldImprove?: string;
  submittedAt: string;
  updatedAt?: string;
  uid?: string;                 // MSP-45: the sign in that saved it, so a judge can only change their own
  // EH Round 1, PIN rounds only (docs/eh-round1-data-design.md): a draft saves
  // by itself and never counts. No state means submitted (every older score).
  state?: ScoreState;
  // Two devices, one judge (PIN rounds): every save names the saved version
  // it started from, and the database refuses a save from an out-of-date
  // version. version counts up by 1; saveId is new for every save; basedOn
  // is the saveId this save started from ('' for none). Older scores and
  // rounds that aren't PIN rounds have none.
  version?: number;
  saveId?: string;
  basedOn?: string;
}

// The saved version a device's form started from (PIN rounds).
export interface ScoreBase {
  saveId?: string;
  version?: number;
}

export type ScoreState = 'draft' | 'submitted';

export interface TeamScoreSummary {
  team: Team;
  roundId: string;
  judgeScores: JudgeScoreSubmission[];
  submissionCount: number;
  totalSubmissionsRequired: number;
  allJudgesSubmitted: boolean;
  judgesTotal: number;          // Story H: the sum of the judges' scores
  averageScore: number;
  regionalBonus: number;
  finalScore: number;
  rank?: number;
}

export interface Round {
  id: string;
  name: string;                 // "Round 1: Pitch Booths", "Round 2: Pitch Finale"
  roundType: RoundType;
  status: RoundStatus;          // MSP-32: 'draft' | 'live' | 'completed'
  rubric: Rubric;
  isLocked: boolean;            // MSP-32: Locked when status is 'live'
  boothCategories?: string[];   // MSP-47: the booth list for Round 1 (staff add, rename, remove), e.g. "Booth 1"
  boothDetails?: Record<string, BoothDetails>; // Steph, Oct 20: each booth's category and location
  isResultsFinalized?: boolean; // MSP-34: Results confirmed by staff
  finalizedAt?: string;
  finalizedBy?: string;
  confirmReason?: string;       // Story A guard: why results were confirmed with scores missing
  boothWinners?: Record<string, string>; // Story A, Round 1: booth -> winning team id
  finalists?: Record<string, string>;    // Story A, finale: booth -> team id competing for that booth
  teamIds?: string[];           // EH finale: the teams staff picked by hand for this round (set = only these)
}

export interface Competition {
  id: string;
  name: string;
  date: string;
  location: string;
  programDirector: string;
  rounds: Round[];
  teams: Team[];
  judges: Judge[];              // MSP-05, MSP-19: Official judge roster
  regions: string[];            // MSP-41: the region names (from src/config/regions.ts)
  winningRegion?: string;       // MSP-35: Give Classic winning region
  bonusPointsApplied: boolean;
}

export interface RubricTemplate {
  id: string;
  name: string;
  description: string;
  rounds: Round[];
  teams?: Team[];
  judges?: Judge[];
  createdAt: string;
  isBuiltIn?: boolean;
}
