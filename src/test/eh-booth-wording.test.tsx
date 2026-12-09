import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { CloudState } from '../services/cloud';
import type { Competition, Round } from '../types';
import { EH_GROUP } from '../services/ehUpload';

// EH has no booths. Every screen an EH judge, staff member or floor helper
// sees says "team" or names the round, never "booth"; Magic City Classic keeps
// its booth wording wherever the app can tell the two apart. Before a floor
// helper signs in it can't, so that page's wording suits both. Practice data
// only: Team Example 1 to 3, Judge A and Judge B.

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
import { FloorSignIn } from '../components/FloorStatusBoard';
import { LiveSubmissionBoard } from '../components/LiveSubmissionBoard';
import { TemplateManager } from '../components/TemplateManager';
import { TeamEditor } from '../components/TeamEditor';
import { JudgeScoringPortal } from '../components/JudgeScoringPortal';
import { reloadOnNewVersion, UPDATE_CHECK_MS } from '../services/appUpdate';

const cloud = (patch: Partial<CloudState>): CloudState => ({
  enabled: true,
  signedIn: true,
  isStaff: false,
  connected: true,
  sends: {},
  statusMarks: [],
  viewers: [],
  pinRounds: {},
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
  ...patch,
});

// EH as uploaded: Round 1 has one group, every judge and team in it.
const ehCompetition = (round1Status: Round['status'] = 'live'): Competition => {
  const base = storageService.getCompetition();
  const comp: Competition = {
    ...base,
    rounds: base.rounds.map((r) =>
      r.roundType === 'booth' ? { ...r, name: 'Round 1', status: round1Status, boothCategories: [EH_GROUP], boothDetails: {} } : r
    ),
    teams: [1, 2, 3].map((n) => ({ id: `team-example-${n}`, name: `Team Example ${n}`, boothCategory: EH_GROUP, bonusPoints: 0 })),
    judges: [
      { id: 'judge-a', name: 'Judge A', boothAssigned: EH_GROUP },
      { id: 'judge-b', name: 'Judge B', boothAssigned: EH_GROUP },
    ],
  };
  storageService.saveCompetition(comp);
  return comp;
};
const round1 = (c: Competition) => c.rounds.find((r) => r.roundType === 'booth')!;
const round2 = (c: Competition) => c.rounds.find((r) => r.roundType === 'finale')!;
const ehPins = (c: Competition) => ({ [round1(c).id]: true });
const noBooth = () => expect((document.body.textContent ?? '').match(/.{0,40}booth.{0,40}/i)?.[0] ?? '').toBe('');

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  storageService.resetToDefaults();
});

describe('Floor support page, for a helper signed in with Google (not staff)', () => {
  it.each([
    ['round1', 'Round 1 only'],
    ['all', 'Round 1 and finale'],
  ] as const)('EH, "%s" access: teams wording, never "booth"', (scope, label) => {
    const c = ehCompetition();
    cloudState = cloud({
      viewerEmail: 'helper@example.com',
      viewerScope: scope,
      pinRounds: ehPins(c),
      statusMarks: [{ roundId: round1(c).id, teamId: 'team-example-1', judgeId: 'judge-a' }],
    });
    window.location.hash = '#/status';
    render(<App />);
    expect(screen.getByText(new RegExp(`Access: ${label}\\.`))).toBeInTheDocument();
    expect(screen.getByText(/1 of 6/, { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText(/3 teams are still waiting\./)).toBeInTheDocument();
    noBooth();
  });

  it('Magic City Classic helper (no PIN rounds) keeps the booth wording', () => {
    const c = storageService.getCompetition();
    storageService.saveCompetition({ ...c, rounds: c.rounds.map((r) => (r.roundType === 'booth' ? { ...r, status: 'live' } : r)) });
    cloudState = cloud({ viewerEmail: 'helper@example.com', viewerScope: 'round1', pinRounds: {} });
    window.location.hash = '#/status';
    render(<App />);
    expect(screen.getByText(/booths are still waiting\./)).toBeInTheDocument();
  });

  it('before sign-in the page says nothing about booths, for either event', () => {
    render(<FloorSignIn onSignIn={() => {}} />);
    expect(screen.getByText(/which scores are in and which judges still owe one, never the scores/)).toBeInTheDocument();
    noBooth();
  });
});

describe('Live Results for Round 2 before "Set up EH Rounds 2 and 3"', () => {
  it('EH: tells staff to press Set up, never mentions booth winners', () => {
    const c = ehCompetition('completed');
    render(<LiveSubmissionBoard competition={c} activeRound={round2(c)} hideBooths />);
    expect(screen.getByText('No teams in this round yet.')).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/press "Set up EH\s+Rounds 2 and 3"/);
    noBooth();
  });

  it('Magic City Classic keeps "No finalists yet" and its booth winners', () => {
    const c = storageService.getCompetition();
    render(<LiveSubmissionBoard competition={c} activeRound={round2(c)} />);
    expect(screen.getByText('No finalists yet.')).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/each booth winner goes to the/);
  });
});

describe('Live Results grid: a judge who does not score a team', () => {
  it('EH: the empty cell says the judge does not score this team', () => {
    const c = ehCompetition();
    // A judge in another group (should not happen in EH, but say it plainly if it does).
    const comp = { ...c, judges: [...c.judges, { id: 'judge-x', name: 'Judge X', boothAssigned: 'Elsewhere' }] };
    const { container } = render(<LiveSubmissionBoard competition={comp} activeRound={round1(comp)} hideBooths />);
    expect(container.querySelector('[title="This judge doesn\'t score this team"]')).not.toBeNull();
    expect(container.querySelector('[title="Not this judge\'s booth"]')).toBeNull();
  });
});

describe('Templates tab example text', () => {
  const tm = (hideBooths?: boolean) => {
    render(
      <TemplateManager
        templates={[]}
        activeCompetition={storageService.getCompetition()}
        onSaveAsTemplate={() => {}}
        onApplyTemplate={() => {}}
        onDeleteTemplate={() => {}}
        hideBooths={hideBooths}
      />
    );
    fireEvent.click(screen.getAllByRole('button', { name: /Save.*Template/i })[0]);
  };

  it('EH: no booths in the example', () => {
    tm(true);
    expect(screen.getByPlaceholderText('e.g. 5 categories, 100 points total.')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/booth/i)).not.toBeInTheDocument();
  });

  it('Magic City Classic keeps its example', () => {
    tm(false);
    expect(screen.getByPlaceholderText(/with booth categories for morning session/)).toBeInTheDocument();
  });
});

describe('Judge screen: a Round 1 judge with no group', () => {
  const portal = (pinRound: boolean) => {
    const c = ehCompetition();
    const comp = { ...c, judges: [{ id: 'judge-a', name: 'Judge A' }] };
    cloudState = cloud({});
    render(<JudgeScoringPortal competition={comp} activeRound={round1(comp)} lockedJudgeId="judge-a" pinRound={pinRound} />);
  };

  it('EH (a PIN round): asks staff to finish setting them up, no "booth"', () => {
    portal(true);
    expect(screen.getByText('Ask staff to finish setting you up for this round')).toBeInTheDocument();
    noBooth();
  });

  it('Magic City Classic keeps "Ask staff to assign you a booth"', () => {
    portal(false);
    expect(screen.getByText('Ask staff to assign you a booth')).toBeInTheDocument();
  });
});

describe('Teams editor when Round 1 has no group', () => {
  it('EH: points to "Set up Round 1 for hand entry", no "booth"', () => {
    const c = ehCompetition();
    const comp = { ...c, rounds: c.rounds.map((r) => (r.roundType === 'booth' ? { ...r, boothCategories: [] } : r)), teams: [] };
    storageService.saveCompetition(comp);
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths />);
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Team Example 4' } });
    fireEvent.submit(screen.getByLabelText('Team name').closest('form')!);
    expect(screen.getByRole('status')).toHaveTextContent("Round 1 has no team group yet, so Team Example 4 can't be added. Press \"Set up Round 1 for hand entry\" first.");
    noBooth();
  });

  it('Magic City Classic keeps "Add a booth first"', () => {
    const c = storageService.getCompetition();
    const comp = { ...c, rounds: c.rounds.map((r) => (r.roundType === 'booth' ? { ...r, boothCategories: [] } : r)), teams: [] };
    storageService.saveCompetition(comp);
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} />);
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Team Example 4' } });
    fireEvent.submit(screen.getByLabelText('Team name').closest('form')!);
    expect(screen.getByRole('status')).toHaveTextContent(/Add a booth first/);
  });
});

describe('Floor support page picks up a new version of the app', () => {
  class FakeSW extends EventTarget {
    controller: object | null;
    update = vi.fn().mockResolvedValue(undefined);
    constructor(controller: object | null) {
      super();
      this.controller = controller;
    }
    getRegistration = () => Promise.resolve({ update: this.update });
  }
  afterEach(() => vi.useRealTimers());

  it('reloads once when a new version takes over a page that had an older one', () => {
    const sw = new FakeSW({});
    const reload = vi.fn();
    const stop = reloadOnNewVersion(sw as unknown as ServiceWorkerContainer, reload);
    sw.dispatchEvent(new Event('controllerchange'));
    sw.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it('does not reload on the very first install', () => {
    const sw = new FakeSW(null);
    const reload = vi.fn();
    const stop = reloadOnNewVersion(sw as unknown as ServiceWorkerContainer, reload);
    sw.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();
    stop();
  });

  it('asks for a new version every 10 minutes while open, and stops when closed', async () => {
    vi.useFakeTimers();
    const sw = new FakeSW({});
    const stop = reloadOnNewVersion(sw as unknown as ServiceWorkerContainer, vi.fn());
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_MS);
    expect(sw.update).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_MS * 3);
    expect(sw.update).toHaveBeenCalledTimes(1);
  });

  it('without a service worker it does nothing', () => {
    expect(() => reloadOnNewVersion(undefined, vi.fn())()).not.toThrow();
  });
});

describe('Live Results for the EH finale rounds', () => {
  it('Round 2 and 3 tables have no Booth column; Magic City Classic keeps it', () => {
    const c = ehCompetition('completed');
    const comp = { ...c, rounds: c.rounds.map((r) => (r.roundType === 'finale' ? { ...r, status: 'live' as const, teamIds: ['team-example-1', 'team-example-2'] } : r)) };
    const { unmount } = render(<LiveSubmissionBoard competition={comp} activeRound={round2(comp)} hideBooths />);
    expect(screen.queryByRole('columnheader', { name: /^Booth/ })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Final Score' })).toBeInTheDocument();
    noBooth();
    unmount();
    render(<LiveSubmissionBoard competition={comp} activeRound={round2(comp)} />);
    expect(screen.getByRole('columnheader', { name: 'Booth' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Booth / Track' })).toBeInTheDocument();
  });
});
