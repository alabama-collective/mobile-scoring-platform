import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { Competition, JudgeScoreSubmission, Round } from '../types';
import type { CloudState } from '../services/cloud';

// EH Round 1 Tab 5 (docs/eh-round1-data-design.md, "Countdown" and "Judge
// status bar"): the countdown box and "X of N scored" on the judge scoring
// screen, PIN rounds only. Each test sets the date to one colour range.
// Practice data only: the made-up judges and teams in the seed data.

let cloudState: Partial<CloudState>;
vi.mock('../services/cloud', () => ({ useCloudState: () => cloudState }));

import { JudgeScoringPortal, AUTOSAVE_DELAY_MS } from '../components/JudgeScoringPortal';

const JUDGE = 'judge-1'; // Booth 3: two teams
const CLOSE_AT = '2027-01-05T23:00:00.000Z'; // Tue Jan 5, 5:00 PM CT
const GRACE = '2027-01-07T05:59:00.000Z'; // Wed Jan 6, 11:59 PM CT
const ct = (date: string, time: string) => new Date(`${date}T${time}:00-06:00`);

const setUp = (): { comp: Competition; round: Round } => {
  const c = storageService.getCompetition();
  const comp: Competition = {
    ...c,
    rounds: c.rounds.map((r) => ({ ...r, status: (r.roundType === 'finale' ? 'draft' : 'live') as Round['status'] })),
  };
  storageService.saveCompetition(comp);
  return { comp, round: comp.rounds.find((r) => r.roundType === 'booth')! };
};

const renderPortal = (props: Partial<React.ComponentProps<typeof JudgeScoringPortal>> = {}) => {
  const { comp, round } = setUp();
  render(
    <JudgeScoringPortal
      competition={comp}
      activeRound={round}
      lockedJudgeId={JUDGE}
      pinRound
      deadline={{ closeAt: CLOSE_AT, graceUntil: null }}
      {...props}
    />
  );
  return { comp, round };
};
const box = () => screen.getByRole('status', { name: 'Scoring deadline' });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  storageService.resetToDefaults();
  cloudState = { enabled: true, connected: true, sends: {} };
});
afterEach(() => vi.useRealTimers());

describe('Countdown box: one test per colour range', () => {
  it('green, December 18 to 23', () => {
    vi.setSystemTime(ct('2026-12-20', '10:00'));
    renderPortal();
    expect(box()).toHaveAttribute('data-tone', 'green');
    expect(box()).toHaveTextContent('16 days left');
    expect(box()).toHaveTextContent('Scores are due Tuesday, January 5 at 5:00 PM CT.');
  });

  it('orange, December 24 to 29', () => {
    vi.setSystemTime(ct('2026-12-26', '10:00'));
    renderPortal();
    expect(box()).toHaveAttribute('data-tone', 'orange');
    expect(box()).toHaveTextContent('10 days left');
  });

  it('red, December 30 to January 4', () => {
    vi.setSystemTime(ct('2027-01-02', '10:00'));
    renderPortal();
    expect(box()).toHaveAttribute('data-tone', 'red');
    expect(box()).toHaveTextContent('3 days left');
  });

  it('red on the last day: "Due today by 5:00 PM CT", never hours or minutes', () => {
    vi.setSystemTime(ct('2027-01-05', '09:00'));
    renderPortal();
    expect(box()).toHaveAttribute('data-tone', 'red');
    expect(box()).toHaveTextContent('Due today by 5:00 PM CT');
    expect(box()).not.toHaveTextContent(/hour|minute/i);
  });

  it('yellow for a judge with grace after the close time', () => {
    vi.setSystemTime(ct('2027-01-06', '10:00'));
    renderPortal({ deadline: { closeAt: CLOSE_AT, graceUntil: GRACE } });
    expect(box()).toHaveAttribute('data-tone', 'yellow');
    expect(box()).toHaveTextContent('Extra time: due Wed, Jan 6, 11:59 PM CT');
  });

  it('closed after the close time without grace', () => {
    vi.setSystemTime(ct('2027-01-06', '10:00'));
    renderPortal();
    expect(box()).toHaveAttribute('data-tone', 'closed');
    expect(box()).toHaveTextContent('Scoring is closed');
    expect(box()).toHaveTextContent('Scores were due Tuesday, January 5 at 5:00 PM CT.');
  });

  it('turns to closed by itself at 5:00 PM CT, with no reload', () => {
    vi.setSystemTime(ct('2027-01-05', '16:59'));
    renderPortal();
    expect(box()).toHaveAttribute('data-tone', 'red');
    act(() => vi.advanceTimersByTime(90_000));
    expect(box()).toHaveAttribute('data-tone', 'closed');
  });

  it("follows the database's clock: a phone 10 minutes slow still shows closed", () => {
    vi.setSystemTime(ct('2027-01-05', '16:55'));
    renderPortal({ clockOffsetMs: 10 * 60 * 1000 });
    expect(box()).toHaveAttribute('data-tone', 'closed');
  });
});

describe('Status bar: "X of N scored"', () => {
  it('counts submitted scores only, out of the teams this judge scores', () => {
    vi.setSystemTime(ct('2026-12-20', '10:00'));
    const { comp, round } = setUp();
    const judge = comp.judges.find((j) => j.id === JUDGE)!;
    const [t1, t2] = comp.teams.filter((t) => t.boothCategory === judge.boothAssigned);
    const base = { judgeId: JUDGE, judgeName: judge.name, roundId: round.id, scores: {} };
    storageService.submitJudgeScore({ ...base, teamId: t1.id, state: 'submitted' });
    storageService.submitJudgeScore({ ...base, teamId: t2.id, state: 'draft' });
    renderPortal();
    expect(screen.getByLabelText('Teams scored')).toHaveTextContent('1 of 2 scored');
  });
});

describe("Rounds that aren't PIN rounds stay as they are", () => {
  it('shows no countdown and no status bar', () => {
    vi.setSystemTime(ct('2026-12-20', '10:00'));
    renderPortal({ pinRound: false });
    expect(screen.queryByRole('status', { name: 'Scoring deadline' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Teams scored')).not.toBeInTheDocument();
  });

  it('a PIN round with no close time set shows the status bar but no countdown', () => {
    vi.setSystemTime(ct('2026-12-20', '10:00'));
    renderPortal({ deadline: { closeAt: null, graceUntil: null } });
    expect(screen.queryByRole('status', { name: 'Scoring deadline' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Teams scored')).toHaveTextContent('0 of 2 scored');
  });
});

describe('After the close time: scoring turns off for judges without grace', () => {
  let saved: JudgeScoreSubmission[];
  beforeEach(() => {
    saved = [];
    storageService.setCloudHooks({ onCompetitionSaved: () => {}, onSubmissionSaved: (x) => saved.push(x) });
  });
  afterEach(() => storageService.setCloudHooks(null));

  const scoreBoxes = () => screen.getAllByLabelText(/^Score for /) as HTMLInputElement[];
  const submit = () => screen.getByRole('button', { name: /Submit Score|Submitted/ });
  const form = () => screen.getByRole('group', { name: 'Scoring form' });
  const typeAndWait = () => {
    fireEvent.change(scoreBoxes()[0], { target: { value: '7' } });
    act(() => vi.advanceTimersByTime(AUTOSAVE_DELAY_MS + 10));
  };

  it('before the close time, the score boxes and Submit are on, and drafts save', () => {
    vi.setSystemTime(ct('2027-01-05', '15:00'));
    renderPortal();
    expect(form()).not.toBeDisabled();
    expect(scoreBoxes()[0]).toBeEnabled();
    expect(submit()).toBeEnabled();
    typeAndWait();
    expect(saved).toHaveLength(1);
  });

  it('without grace: every score box, button and note box is off, nothing is sent, and the screen says why', () => {
    vi.setSystemTime(ct('2027-01-05', '17:30'));
    renderPortal();
    expect(form()).toBeDisabled();
    scoreBoxes().forEach((b) => expect(b).toBeDisabled());
    expect(submit()).toBeDisabled();
    screen.getAllByRole('textbox').filter((t) => form().contains(t)).forEach((t) => expect(t).toBeDisabled());
    expect(screen.getByText(/Scoring is closed, so the score boxes and Submit are turned off/)).toBeInTheDocument();
    // Even a change that gets through is never sent, so no "Not saved".
    typeAndWait();
    fireEvent.submit(form().closest('form')!);
    expect(saved).toHaveLength(0);
  });

  it('with grace: still on until the grace time, and saves are sent', () => {
    vi.setSystemTime(ct('2027-01-06', '23:00'));
    renderPortal({ deadline: { closeAt: CLOSE_AT, graceUntil: GRACE } });
    expect(form()).not.toBeDisabled();
    expect(submit()).toBeEnabled();
    expect(screen.queryByText(/Scoring is closed/)).not.toBeInTheDocument();
    typeAndWait();
    expect(saved).toHaveLength(1);
  });

  it('with grace: off once the grace time has passed', () => {
    vi.setSystemTime(ct('2027-01-07', '00:00'));
    renderPortal({ deadline: { closeAt: CLOSE_AT, graceUntil: GRACE } });
    expect(form()).toBeDisabled();
    expect(submit()).toBeDisabled();
  });

  it('turns off by itself at 5:00 PM CT, with no reload', () => {
    vi.setSystemTime(ct('2027-01-05', '16:59'));
    renderPortal();
    expect(form()).not.toBeDisabled();
    act(() => vi.advanceTimersByTime(90_000));
    expect(form()).toBeDisabled();
  });

  it('a grace judge turns off by itself at the grace time', () => {
    vi.setSystemTime(ct('2027-01-06', '23:58'));
    renderPortal({ deadline: { closeAt: CLOSE_AT, graceUntil: GRACE } });
    expect(form()).not.toBeDisabled();
    act(() => vi.advanceTimersByTime(90_000));
    expect(form()).toBeDisabled();
  });

  it('staff corrections stay as they are: the screen outside PIN rounds is never turned off', () => {
    vi.setSystemTime(ct('2027-01-06', '10:00'));
    renderPortal({ pinRound: false });
    expect(form()).not.toBeDisabled();
    expect(submit()).toBeEnabled();
  });
});
