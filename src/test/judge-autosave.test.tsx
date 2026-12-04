import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { Competition, JudgeScoreSubmission, Round } from '../types';
import type { CloudState } from '../services/cloud';

// EH Round 1 judge screen in a PIN round (docs/eh-round1-data-design.md,
// "Scores follow the judge, not the device"). Drafts save by themselves 2
// seconds after the judge stops typing, and right away on leaving a team.
// "Saved" shows only once the database has accepted the save. Practice data
// only: the made-up judges and teams in the seed data.

let cloudState: Partial<CloudState>;
vi.mock('../services/cloud', () => ({ useCloudState: () => cloudState }));

import { JudgeScoringPortal, AUTOSAVE_DELAY_MS } from '../components/JudgeScoringPortal';
import { LiveSubmissionBoard } from '../components/LiveSubmissionBoard';

const JUDGE = 'judge-1'; // Jordan Lake, Booth 3: two teams
let saved: JudgeScoreSubmission[];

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
  const el = (extra: Partial<React.ComponentProps<typeof JudgeScoringPortal>> = {}) => (
    <JudgeScoringPortal competition={comp} activeRound={round} lockedJudgeId={JUDGE} pinRound {...props} {...extra} />
  );
  const view = render(el());
  return { comp, round, view, rerender: () => view.rerender(el()) };
};

const scoreBoxes = () => screen.getAllByLabelText(/^Score for /) as HTMLInputElement[];
const type = (i: number, v: string) => fireEvent.change(scoreBoxes()[i], { target: { value: v } });
const fillAll = (v = '7') => scoreBoxes().forEach((_, i) => type(i, v));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const bar = () => screen.getAllByRole('status').map((e) => e.textContent).join(' | ');
const last = () => saved[saved.length - 1];

describe('Judge screen in a PIN round: auto-save', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    storageService.resetToDefaults();
    saved = [];
    storageService.setCloudHooks({ onCompetitionSaved: () => {}, onSubmissionSaved: (s) => saved.push(s) });
    cloudState = { enabled: true, connected: true, sends: {} };
  });
  afterEach(() => {
    storageService.setCloudHooks(null);
    vi.useRealTimers();
  });

  it('6. saves nothing before 2 seconds, then one partial draft', () => {
    renderPortal();
    type(0, '8');
    wait(AUTOSAVE_DELAY_MS - 1);
    expect(saved).toHaveLength(0);
    wait(1);
    expect(saved).toHaveLength(1);
    expect(last().state).toBe('draft');
    expect(Object.keys(last().scores)).toHaveLength(1);
    expect(last().judgeId).toBe(JUDGE);
  });

  it('7. steady typing saves once, 2 seconds after the last key', () => {
    renderPortal();
    type(0, '5');
    wait(1500);
    type(1, '6');
    wait(1500);
    type(2, '7');
    wait(1500);
    expect(saved).toHaveLength(0);
    wait(500);
    expect(saved).toHaveLength(1);
    expect(Object.keys(last().scores)).toHaveLength(3);
  });

  it('8. leaving a team saves at once, without waiting', () => {
    const { comp } = renderPortal();
    const [first, second] = comp.teams.filter((t) => t.boothCategory === 'Booth 3');
    type(0, '9');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^#2 ${second.name.split(' ')[0]}`) }));
    expect(saved).toHaveLength(1);
    expect(last().teamId).toBe(first.id);
    expect(last().state).toBe('draft');
    // The timer was cleared: nothing more saves later.
    wait(AUTOSAVE_DELAY_MS * 2);
    expect(saved).toHaveLength(1);
  });

  it('9. shows "Saving…" until the database accepts, then "Saved"; a refusal shows "Not saved…"', () => {
    const { rerender } = renderPortal();
    type(0, '8');
    expect(bar()).toContain('Saving…');
    wait(AUTOSAVE_DELAY_MS);
    // Handed to the database, not yet accepted.
    cloudState = { ...cloudState, sends: { [last().id]: 'sending' } };
    rerender();
    expect(bar()).toContain('Saving…');
    expect(bar()).not.toMatch(/Saved/);
    cloudState = { ...cloudState, sends: { [last().id]: 'sent' } };
    rerender();
    expect(bar()).toContain('Saved: Draft');
    cloudState = { ...cloudState, sends: { [last().id]: 'failed' } };
    rerender();
    // PIN rounds: judges may be remote, so the same TAC address as every judge message.
    expect(bar()).toContain('Not saved. Contact the TAC team at TAC-PM@tidalits.com.');
  });

  it('9b. with no connection it says the save goes when the connection is back', () => {
    cloudState = { ...cloudState, connected: false };
    renderPortal();
    type(0, '8');
    expect(bar()).toContain('No connection. It saves by itself when the connection is back.');
  });

  it('10. Submit with a blank category is refused; with every category filled it saves submitted', () => {
    renderPortal();
    type(0, '8');
    fireEvent.click(screen.getByRole('button', { name: /Submit Score/ }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Not sent. Give a score for every category first/);
    expect(saved.filter((s) => s.state === 'submitted')).toHaveLength(0);
    fillAll();
    fireEvent.click(screen.getByRole('button', { name: /Submit Score/ }));
    expect(last().state).toBe('submitted');
    expect(screen.getByRole('button', { name: /Submitted/ })).toBeDisabled();
  });

  it('11. a submitted score stays submitted while every category is filled; emptying one takes it back to draft', () => {
    const { rerender } = renderPortal();
    fillAll();
    fireEvent.click(screen.getByRole('button', { name: /Submit Score/ }));
    cloudState = { ...cloudState, sends: { [last().id]: 'sent' } };
    rerender();
    expect(bar()).toMatch(/Saved: Submitted/);

    type(0, '9');
    wait(AUTOSAVE_DELAY_MS);
    expect(last().state).toBe('submitted');
    expect(last().scores[Object.keys(last().scores)[0]]).toBeDefined();

    type(1, '');
    wait(AUTOSAVE_DELAY_MS);
    expect(last().state).toBe('draft');
    expect(screen.getByRole('alert')).toHaveTextContent('Back to draft: fill in every category and submit again.');
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeEnabled();
  });

  it("12. opening the screen loads a score Jordan Lake's other device saved", () => {
    const { round } = setUp();
    const team = storageService.getCompetition().teams.find((t) => t.boothCategory === 'Booth 3')!;
    const firstCriterion = round.rubric.criteria[0].id;
    storageService.applyRemoteSubmissions([
      {
        id: `${round.id}__${team.id}__${JUDGE}`,
        judgeId: JUDGE,
        judgeName: 'Jordan Lake',
        teamId: team.id,
        roundId: round.id,
        scores: { [firstCriterion]: 6 },
        rawTotal: 6,
        submittedAt: '2026-12-18T15:00:00.000Z',
        uid: 'other-device',
        state: 'draft',
      },
    ]);
    renderPortal();
    expect(scoreBoxes()[0].value).toBe('6');
    // Loading is not a change: nothing saves.
    wait(AUTOSAVE_DELAY_MS * 2);
    expect(saved).toHaveLength(0);
    expect(bar()).toContain('Saved: Draft');
  });

  it('13. the "save now" given to App saves a change still waiting for the timer', () => {
    let flush: (() => void) | null = null;
    renderPortal({ registerFlush: (f) => (flush = f) });
    expect(flush).toBeTypeOf('function');
    // Nothing changed: nothing to save.
    flush!();
    expect(saved).toHaveLength(0);
    type(0, '4');
    flush!();
    expect(saved).toHaveLength(1);
    expect(last().state).toBe('draft');
  });

  it('14. "My scores" counts submitted scores only, and marks drafts', () => {
    const { comp } = renderPortal();
    const [, second] = comp.teams.filter((t) => t.boothCategory === 'Booth 3');
    fillAll();
    fireEvent.click(screen.getByRole('button', { name: /Submit Score/ }));
    // A draft for the second team.
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^#2 ${second.name.split(' ')[0]}`) }));
    type(0, '3');
    wait(AUTOSAVE_DELAY_MS);
    fireEvent.click(screen.getByRole('button', { name: /My scores/ }));
    expect(screen.getByRole('button', { name: /My scores \(1\/2\)/ })).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('Submitted')).toBeInTheDocument();
  });
});

describe('Judge screen in a round that is not a PIN round', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    storageService.resetToDefaults();
    saved = [];
    storageService.setCloudHooks({ onCompetitionSaved: () => {}, onSubmissionSaved: (s) => saved.push(s) });
    cloudState = { enabled: true, connected: true, sends: {} };
  });
  afterEach(() => {
    storageService.setCloudHooks(null);
    vi.useRealTimers();
  });

  it('15. typing does not auto-save, and Submit saves with no state, as today', () => {
    renderPortal({ pinRound: false });
    type(0, '8');
    wait(AUTOSAVE_DELAY_MS * 3);
    expect(saved).toHaveLength(0);
    fillAll();
    fireEvent.click(screen.getByRole('button', { name: /Submit Score/ }));
    expect(saved).toHaveLength(1);
    expect(last().state).toBeUndefined();
    expect(screen.getByRole('button', { name: /Update Score/ })).toBeInTheDocument();
    expect(screen.queryByText(/Wait for "Saved"/)).not.toBeInTheDocument();
  });
});

describe('Live Results counts submitted scores only', () => {
  beforeEach(() => {
    localStorage.clear();
    storageService.resetToDefaults();
    cloudState = { enabled: true, connected: true, sends: {} };
  });

  it('16. a draft is not in the "Submissions In" count; a submitted score is', () => {
    const { comp, round } = setUp();
    const booth3 = comp.teams.filter((t) => t.boothCategory === 'Booth 3');
    const score = (teamId: string, state: 'draft' | 'submitted'): JudgeScoreSubmission => ({
      id: `${round.id}__${teamId}__${JUDGE}`,
      judgeId: JUDGE,
      judgeName: 'Jordan Lake',
      teamId,
      roundId: round.id,
      scores: {},
      rawTotal: 30,
      submittedAt: '2026-12-18T15:00:00.000Z',
      state,
    });
    storageService.applyRemoteSubmissions([score(booth3[0].id, 'submitted'), score(booth3[1].id, 'draft')]);
    render(<LiveSubmissionBoard competition={comp} activeRound={round} />);
    const tile = screen.getByText('Submissions In').parentElement!;
    expect(tile).toHaveTextContent(/^Submissions In1 \/ \d+/);
  });
});
