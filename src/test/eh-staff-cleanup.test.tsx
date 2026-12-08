import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { CloudState } from '../services/cloud';

// EH staff page: the Give Classic bonus panel, the "teams need a school"
// warning and "Replace Round 2 with a copy of Round 1" are Magic City Classic
// only. EH is told apart as everywhere else: Round 1 is a PIN round. Magic City
// Classic (no PIN rounds) keeps all three. Practice data only.

let cloudState: CloudState;
vi.mock('../services/cloud', () => ({
  useCloudState: () => cloudState,
  staffSignOut: vi.fn(),
  saveViewer: vi.fn(),
  removeViewer: vi.fn(),
  staffWatchStatus: vi.fn(),
  viewerSignIn: vi.fn(),
  viewerSignOut: vi.fn(),
  staffSignIn: vi.fn(),
  watchRoundPins: () => () => {},
  saveJudgePin: vi.fn().mockResolvedValue(true),
  setPinRound: vi.fn().mockResolvedValue(true),
  judgePinSignIn: vi.fn(),
  judgePinSignOut: vi.fn().mockResolvedValue(true),
  watchPinTries: () => () => {},
  unlockJudgePin: vi.fn().mockResolvedValue(true),
  watchRoundRecord: () => () => {},
  watchEntries: () => () => {},
  saveEntry: vi.fn().mockResolvedValue(null),
  watchSignedInDevices: () => () => {},
  signOutJudgeEverywhere: vi.fn().mockResolvedValue(1),
  writeRubricLimits: vi.fn().mockResolvedValue(true),
  setRoundCloseAt: vi.fn().mockResolvedValue(true),
}));

import App from '../App';
import { LiveSubmissionBoard } from '../components/LiveSubmissionBoard';

const staffCloud = (pinRounds: Record<string, boolean>): CloudState => ({
  enabled: true,
  signedIn: true,
  isStaff: true,
  connected: true,
  sends: {},
  statusMarks: [],
  viewers: [],
  pinRounds,
  roundPins: {},
  pinTries: {},
  judgeSession: null,
  pinScoresReady: true,
  rubricLimits: {},
  roundCloseAt: {},
  roundGrace: {},
  pinDeadline: null,
  round1Sections: [],
  conflicts: {},
  signedInDevices: {},
  signedOutByStaff: false,
  entries: {},
  clockOffsetMs: 0,
});

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  window.location.hash = '#/staff';
  // One team with no school, so the warning would show.
  const c = storageService.getCompetition();
  storageService.saveCompetition({ ...c, teams: c.teams.map((t, i) => (i === 0 ? { ...t, school: undefined } : t)) });
});

const round1Id = () => storageService.getCompetition().rounds.find((r) => r.roundType === 'booth')!.id;

describe('Staff page sections that only Magic City Classic uses', () => {
  it('EH (Round 1 is a PIN round): no Give Classic panel, no school warning, no "Replace Round 2"', () => {
    cloudState = staffCloud({ [round1Id()]: true });
    render(<App />);
    expect(screen.queryByText(/Give Classic Bonus/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Give Classic winning region/)).not.toBeInTheDocument();
    expect(screen.queryByText(/needs? a school before the Give Classic bonus/)).not.toBeInTheDocument();
    expect(screen.queryByText(/The region comes from the team lead's school/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Replace Round 2 with a copy of Round 1|Create Round 2 from Round 1/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Team lead's school")).not.toBeInTheDocument();
    expect(screen.queryByText('School needed')).not.toBeInTheDocument();
    // The rest of the staff page is still there.
    expect(screen.getByText(/Teams \(\d+\)/)).toBeInTheDocument();
    expect(screen.getByText('Set up EH Rounds 2 and 3')).toBeInTheDocument();
  });

  it('Magic City Classic (no PIN rounds): all three still show', () => {
    cloudState = staffCloud({});
    render(<App />);
    expect(screen.getByText(/Give Classic Bonus \(Round 1 only\)/)).toBeInTheDocument();
    expect(screen.getByText(/needs? a school before the Give Classic bonus can apply/)).toBeInTheDocument();
    expect(screen.getByText(/The region comes from the team lead's school/)).toBeInTheDocument();
    expect(screen.getByText(/Replace Round 2 with a copy of Round 1|Create Round 2 from Round 1/)).toBeInTheDocument();
    expect(screen.getByLabelText("Team lead's school")).toBeInTheDocument();
    expect(screen.getAllByText('School needed').length).toBeGreaterThan(0);
  });

  it('EH: editing a team has no school picker and keeps any school already saved', () => {
    const c = storageService.getCompetition();
    const team = c.teams[1];
    expect(team.school).toBeTruthy();
    cloudState = staffCloud({ [round1Id()]: true });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: `Edit ${team.name}` }));
    expect(screen.queryByLabelText(`School for ${team.name}`)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(`New name for ${team.name}`), { target: { value: 'Team Example Renamed' } });
    fireEvent.submit(screen.getByLabelText(`New name for ${team.name}`).closest('form')!);
    const saved = storageService.getCompetition().teams.find((t) => t.id === team.id)!;
    expect(saved.name).toBe('Team Example Renamed');
    expect(saved.school).toBe(team.school);
  });
});

describe('Results tab: Give Classic and school lines are Magic City Classic only', () => {
  const round1 = () => storageService.getCompetition().rounds.find((r) => r.roundType === 'booth')!;
  const withFounders = () => {
    const c = storageService.getCompetition();
    // Team 0: no school and no founders; team 1: founders listed.
    const teams = c.teams.map((t, i) => (i === 0 ? { ...t, school: undefined, founderNames: undefined } : i === 1 ? { ...t, founderNames: 'Pat Example' } : t));
    storageService.saveCompetition({ ...c, teams });
    return storageService.getCompetition();
  };

  it('EH: no Give Classic column, no "School needed", no "Founders: N/A"; listed founders still show', () => {
    const c = withFounders();
    render(<LiveSubmissionBoard competition={c} activeRound={round1()} hideBooths />);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/Give Classic/);
    expect(text).not.toMatch(/School needed/);
    expect(text).not.toMatch(/Founders: N\/A/);
    expect(text).toMatch(/Founders: Pat Example/);
    // Scores and totals are still there.
    expect(screen.getAllByText('Total').length).toBeGreaterThan(0);
  });

  it('Magic City Classic: the Give Classic column, "School needed" and "Founders: N/A" still show', () => {
    const c = withFounders();
    render(<LiveSubmissionBoard competition={c} activeRound={round1()} />);
    expect(screen.getByText('Give Classic bonus')).toBeInTheDocument();
    expect(screen.getAllByText(/School needed/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Founders: N\/A/).length).toBeGreaterThan(0);
  });
});

describe('Floor support page as EH staff see it', () => {
  it('the #/status page talks about teams, never booths, when Round 1 is a PIN round', () => {
    window.location.hash = '#/status';
    cloudState = staffCloud({ [round1Id()]: true });
    render(<App />);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/teams? (is|are) still waiting|Every team is done/);
    expect(text).not.toMatch(/booths? (is|are) still waiting|Every booth is done/);
  });
});
