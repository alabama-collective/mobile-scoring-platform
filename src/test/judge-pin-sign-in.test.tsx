import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { storageService, DATA_CHANGED_EVENT } from '../services/storageService';
import type { Competition, JudgeScoreSubmission, Round } from '../types';
import type { CloudState, PinSignInResult } from '../services/cloud';

// EH Round 1 judge PIN sign-in screen (docs/eh-round1-data-design.md).
// In a PIN round the judge taps their name, then enters their 4-digit PIN.
// Every other round keeps the tap-your-name sign-in. Practice data only:
// Judge A, Judge B, PIN 0000.

const ROUND = 'round-1';
const PIN = '0000';
const WRONG_MESSAGE = "That PIN doesn't match. Contact the TAC team at TAC-PM@tidalits.com.";
const LOCKED_MESSAGE = 'This name is locked after 5 wrong tries. Contact the TAC team at TAC-PM@tidalits.com.';

let cloudState: CloudState;
const judgePinSignIn = vi.fn<(judgeId: string, roundId: string, pin: string) => Promise<PinSignInResult>>();
const judgePinSignOut = vi.fn().mockResolvedValue(true);

const writeRubricLimits = vi.fn().mockResolvedValue(true);
const setRoundCloseAt = vi.fn().mockResolvedValue(true);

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
  saveJudgePin: vi.fn(),
  setPinRound: vi.fn(),
  judgePinSignIn: (judgeId: string, roundId: string, pin: string) => judgePinSignIn(judgeId, roundId, pin),
  judgePinSignOut: () => judgePinSignOut(),
  watchPinTries: () => () => {},
  unlockJudgePin: vi.fn(),
  watchRoundRecord: () => () => {},
  watchEntries: () => () => {},
  saveEntry: vi.fn().mockResolvedValue(null),
  watchSignedInDevices: () => () => {},
  signOutJudgeEverywhere: vi.fn(),
  writeRubricLimits: (...a: unknown[]) => writeRubricLimits(...a),
  setRoundCloseAt: (...a: unknown[]) => setRoundCloseAt(...a),
}));

import App from '../App';

const baseCloud = (patch: Partial<CloudState> = {}): CloudState => ({
  enabled: true,
  signedIn: true,
  isStaff: false,
  connected: true,
  sends: {},
  statusMarks: [],
  viewers: [],
  pinRounds: { [ROUND]: true },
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

// Round 1 live, finale not started, with Judge A and Judge B on the Round 1 list.
const setUpRound1 = () => {
  const c: Competition = storageService.getCompetition();
  storageService.saveCompetition({
    ...c,
    judges: [
      ...c.judges,
      { id: 'judge-a', name: 'Judge A', boothAssigned: 'Booth 1' },
      { id: 'judge-b', name: 'Judge B', boothAssigned: 'Booth 2' },
    ],
    rounds: c.rounds.map((r) => ({ ...r, status: (r.roundType === 'finale' ? 'draft' : 'live') as Round['status'] })),
  });
};

const pinInput = () => screen.getByLabelText('PIN') as HTMLInputElement;
const signInButton = () => screen.getByRole('button', { name: /Sign in|Checking/ });
const typePin = (v: string) => fireEvent.change(pinInput(), { target: { value: v } });

const tapJudgeA = () => fireEvent.click(screen.getByRole('button', { name: 'Judge A' }));

describe('Judge PIN sign-in screen', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '#/judge';
    storageService.resetToDefaults();
    setUpRound1();
    cloudState = baseCloud();
    judgePinSignIn.mockReset();
    judgePinSignOut.mockClear();
  });
  afterEach(() => {
    window.location.hash = '';
  });

  it('1. tapping a name shows the PIN screen, opens no scoring, and is not remembered', () => {
    render(<App />);
    tapJudgeA();
    expect(screen.getByText('Hi, Judge A')).toBeInTheDocument();
    expect(screen.getByText('Enter your 4-digit PIN.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
    expect(localStorage.getItem('tac_current_judge_id')).toBeNull();
  });

  it('2. Sign in stays off until 4 digits are typed, and letters are dropped', () => {
    render(<App />);
    tapJudgeA();
    expect(signInButton()).toBeDisabled();
    typePin('0a0');
    expect(pinInput().value).toBe('00');
    expect(signInButton()).toBeDisabled();
    typePin('00b00');
    expect(pinInput().value).toBe('0000');
    expect(signInButton()).toBeEnabled();
  });

  it('3. the correct PIN signs in, and scoring opens once the session arrives', async () => {
    judgePinSignIn.mockResolvedValue('ok');
    const view = render(<App />);
    tapJudgeA();
    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenCalledWith('judge-a', ROUND, PIN));

    // The phone's session record comes back from the database.
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    view.rerender(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    expect(screen.getByText('Judge A')).toBeInTheDocument();
    expect(screen.queryByLabelText('PIN')).not.toBeInTheDocument();
  });

  it('4. a wrong PIN shows the message with the TAC inbox, and clears the field', async () => {
    judgePinSignIn.mockResolvedValue('wrong');
    render(<App />);
    tapJudgeA();
    typePin('1234');
    fireEvent.click(signInButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(WRONG_MESSAGE);
    expect(screen.getByRole('link', { name: 'TAC-PM@tidalits.com' })).toHaveAttribute('href', 'mailto:TAC-PM@tidalits.com');
    expect(pinInput().value).toBe('');
    // The judge can try again.
    expect(pinInput()).toBeEnabled();
  });

  it('5. after 5 wrong tries the name shows as locked, and the PIN box and button turn off', async () => {
    judgePinSignIn.mockResolvedValue('locked');
    render(<App />);
    tapJudgeA();
    typePin('1234');
    fireEvent.click(signInButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(LOCKED_MESSAGE);
    expect(pinInput()).toBeDisabled();
    expect(signInButton()).toBeDisabled();
  });

  it('6. with no signal, the screen says so', async () => {
    judgePinSignIn.mockResolvedValue('offline');
    render(<App />);
    tapJudgeA();
    typePin(PIN);
    fireEvent.click(signInButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection. Try again when the phone has signal.');
  });

  it('7. a double tap while checking sends only one try', async () => {
    let finish: (r: PinSignInResult) => void = () => {};
    judgePinSignIn.mockImplementation(() => new Promise((res) => (finish = res)));
    render(<App />);
    tapJudgeA();
    typePin(PIN);
    const form = pinInput().closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(judgePinSignIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    await act(async () => finish('wrong'));
    expect(screen.getByRole('alert')).toHaveTextContent(WRONG_MESSAGE);
  });

  it('8. "Not you?" signs this phone out and returns to the name list', async () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    const view = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Not you?' }));
    expect(judgePinSignOut).toHaveBeenCalledTimes(1);
    // The session record is deleted.
    cloudState = baseCloud({ judgeSession: null });
    view.rerender(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Judge B' })).toBeInTheDocument();
  });

  it('8b. Sign out on the scoring screen does the same as "Not you?"', async () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    const view = render(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(judgePinSignOut).toHaveBeenCalledTimes(1);
    // The session record is deleted: back to the name list, not the PIN screen.
    cloudState = baseCloud({ judgeSession: null });
    view.rerender(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.queryByLabelText('PIN')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
  });

  it('8c. after Sign out, the judge can tap their name and enter the PIN again', async () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    const view = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    cloudState = baseCloud({ judgeSession: null });
    view.rerender(<App />);
    tapJudgeA();
    expect(screen.getByText('Hi, Judge A')).toBeInTheDocument();
  });

  it('8d. Sign out saves a score still waiting for the timer before the session is deleted', () => {
    const order: string[] = [];
    storageService.setCloudHooks({ onCompetitionSaved: () => {}, onSubmissionSaved: () => order.push('score saved') });
    judgePinSignOut.mockImplementationOnce(() => {
      order.push('signed out');
      return Promise.resolve(true);
    });
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    render(<App />);
    fireEvent.change(screen.getAllByLabelText(/^Score for /)[0], { target: { value: '7' } });
    // Signed out well before the 2-second timer.
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    storageService.setCloudHooks(null);
    expect(order).toEqual(['score saved', 'signed out']);
  });

  it('9. a round that is not a PIN round keeps the tap-your-name sign-in', () => {
    cloudState = baseCloud({ pinRounds: {} });
    render(<App />);
    tapJudgeA();
    expect(screen.queryByLabelText('PIN')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    expect(localStorage.getItem('tac_current_judge_id')).toBe('judge-a');
    expect(judgePinSignIn).not.toHaveBeenCalled();
    // No session to delete, so no Sign out button.
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  });

  it('10. after a refresh, a phone with a session for this round goes straight to scoring', () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    render(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    expect(screen.queryByText('Who are you?')).not.toBeInTheDocument();
  });

  it('a remembered name from the old sign-in gives no access in a PIN round', () => {
    localStorage.setItem('tac_current_judge_id', 'judge-a');
    render(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
  });

  it('while the phone checks its session, it shows "Checking sign-in…", not the PIN screen', () => {
    cloudState = baseCloud({ judgeSession: undefined });
    render(<App />);
    expect(screen.getByText('Checking sign-in…')).toBeInTheDocument();
    expect(screen.queryByText('Who are you?')).not.toBeInTheDocument();
  });

  // ---- Staff unlock, then sign in (the "still locked after unlock" bug) ----

  const tapJudgeB = () => fireEvent.click(screen.getByRole('button', { name: 'Judge B' }));
  const STAFF_NOTICE = 'This browser is signed in as staff. Open the judge link in a private window.';

  it('7. after staff unlock, picking Judge B again gives a fresh PIN box, and 0000 signs in', async () => {
    judgePinSignIn.mockResolvedValueOnce('locked');
    const view = render(<App />);
    tapJudgeB();
    typePin('1234');
    fireEvent.click(signInButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(LOCKED_MESSAGE);
    expect(pinInput()).toBeDisabled();

    // Staff press Unlock on the admin page: the next try works.
    judgePinSignIn.mockResolvedValueOnce('ok');
    fireEvent.click(screen.getByRole('button', { name: 'Not you? Pick another name' }));
    tapJudgeB();
    expect(screen.getByText('Hi, Judge B')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pinInput()).toBeEnabled();
    expect(pinInput().value).toBe('');

    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenLastCalledWith('judge-b', ROUND, PIN));
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-b', roundId: ROUND } });
    view.rerender(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
  });

  it('8. after staff unlock, a refreshed page has no locked message before typing, and 0000 signs in', async () => {
    judgePinSignIn.mockResolvedValueOnce('locked');
    const first = render(<App />);
    tapJudgeB();
    typePin('1234');
    fireEvent.click(signInButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(LOCKED_MESSAGE);
    first.unmount();

    // A refresh: a fresh page. Nothing about the lock was kept on the device.
    judgePinSignIn.mockResolvedValueOnce('ok');
    const view = render(<App />);
    tapJudgeB();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pinInput()).toBeEnabled();
    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenLastCalledWith('judge-b', ROUND, PIN));
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-b', roundId: ROUND } });
    view.rerender(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
  });

  it('9b. a browser signed in as staff shows the staff notice, no name list, and sends no PIN try', () => {
    cloudState = baseCloud({ isStaff: true, judgeSession: null });
    render(<App />);
    expect(screen.getByRole('alert')).toHaveTextContent(STAFF_NOTICE);
    expect(screen.queryByText('Who are you?')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Judge B' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('PIN')).not.toBeInTheDocument();
    expect(screen.queryByText(/locked/)).not.toBeInTheDocument();
    expect(judgePinSignIn).not.toHaveBeenCalled();
  });

  it('10. if a PIN try finds a staff sign-in, the screen shows the staff notice, never "locked", and the box stays on', async () => {
    judgePinSignIn.mockResolvedValueOnce('not-judge-device');
    render(<App />);
    tapJudgeB();
    typePin(PIN);
    fireEvent.click(signInButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(STAFF_NOTICE);
    expect(alert).not.toHaveTextContent(/locked/);
    expect(pinInput()).toBeEnabled();
  });
});

// ---- A judge's second device (the Chrome then Safari check) -----------------
describe("Signing in on a second device shows the judge's saved scores right away", () => {
  // Judge A at Booth 3, which has two teams.
  let round: Round;
  let booth3: string[];
  const chromeScore = (teamId: string, value: number): JudgeScoreSubmission => {
    const scores = Object.fromEntries(round.rubric.criteria.map((c) => [c.id, value]));
    return {
      id: `${ROUND}__${teamId}__judge-a`,
      judgeId: 'judge-a',
      judgeName: 'Judge A',
      teamId,
      roundId: ROUND,
      scores,
      rawTotal: value * round.rubric.criteria.length,
      submittedAt: '2026-12-18T15:00:00.000Z',
      uid: 'chrome-device',
      state: 'submitted',
    };
  };
  // The scores arriving from the database on this device.
  const arrive = (subs: JudgeScoreSubmission[]) => act(() => storageService.applyRemoteSubmissions(subs));
  const boxes = () => screen.getAllByLabelText(/^Score for /) as HTMLInputElement[];

  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '#/judge';
    storageService.resetToDefaults();
    setUpRound1();
    const c = storageService.getCompetition();
    storageService.saveCompetition({
      ...c,
      judges: c.judges.map((j) => (j.id === 'judge-a' ? { ...j, boothAssigned: 'Booth 3' } : j)),
    });
    round = storageService.getCompetition().rounds.find((r) => r.id === ROUND)!;
    booth3 = storageService.getCompetition().teams.filter((t) => t.boothCategory === 'Booth 3').map((t) => t.id);
    judgePinSignIn.mockReset();
  });
  afterEach(() => {
    window.location.hash = '';
    storageService.setCloudHooks(null);
    vi.useRealTimers();
  });

  it('2. after the PIN, "Loading your saved scores…", then the scores from the first device, with no refresh', async () => {
    judgePinSignIn.mockResolvedValue('ok');
    cloudState = baseCloud({ judgeSession: null });
    const view = render(<App />);
    tapJudgeA();
    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenCalledWith('judge-a', ROUND, PIN));

    // The session arrives before the scores do.
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND }, pinScoresReady: false });
    view.rerender(<App />);
    expect(screen.getByText('Loading your saved scores…')).toBeInTheDocument();
    expect(screen.queryAllByLabelText(/^Score for /)).toHaveLength(0);

    // Chrome's scores arrive.
    arrive([chromeScore(booth3[0], 7), chromeScore(booth3[1], 5)]);
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND }, pinScoresReady: true });
    view.rerender(<App />);
    expect(screen.queryByText('Loading your saved scores…')).not.toBeInTheDocument();
    boxes().forEach((b) => expect(b.value).toBe('7'));
    expect(screen.getByRole('button', { name: /My scores \(2\/2\)/ })).toBeInTheDocument();
  });

  it('3. scores that arrive after the form opened fill it in, with no refresh or team change', () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    render(<App />);
    boxes().forEach((b) => expect(b.value).toBe(''));
    arrive([chromeScore(booth3[0], 7)]);
    boxes().forEach((b) => expect(b.value).toBe('7'));
    expect(screen.getByRole('button', { name: /Submitted/ })).toBeInTheDocument();
  });

  it("4. the judge's unsaved typing is never replaced, and still saves", () => {
    vi.useFakeTimers();
    const saved: JudgeScoreSubmission[] = [];
    storageService.setCloudHooks({ onCompetitionSaved: () => {}, onSubmissionSaved: (s) => saved.push(s) });
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    render(<App />);
    fireEvent.change(boxes()[0], { target: { value: '2' } });
    // A different saved score arrives for this team while the change waits.
    arrive([chromeScore(booth3[0], 9)]);
    expect(boxes()[0].value).toBe('2');
    act(() => vi.advanceTimersByTime(2000));
    expect(saved).toHaveLength(1);
    expect(saved[0].scores[round.rubric.criteria[0].id]).toBe(2);
  });

  it("5. a change made on the judge's other device updates the open team", () => {
    storageService.applyRemoteSubmissions([chromeScore(booth3[0], 6)]);
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    render(<App />);
    boxes().forEach((b) => expect(b.value).toBe('6'));
    arrive([chromeScore(booth3[0], 8)]);
    boxes().forEach((b) => expect(b.value).toBe('8'));
  });

  it('6. a round that is not a PIN round has no loading screen, and its form does not reload on new data', () => {
    cloudState = baseCloud({ pinRounds: {}, pinScoresReady: false });
    render(<App />);
    tapJudgeA();
    expect(screen.queryByText('Loading your saved scores…')).not.toBeInTheDocument();
    boxes().forEach((b) => expect(b.value).toBe(''));
    arrive([chromeScore(booth3[0], 7)]);
    boxes().forEach((b) => expect(b.value).toBe(''));
  });
});

// Session 3: the PIN screen shows as soon as a round is marked as a PIN round,
// even while it is in Draft, so nobody without a PIN gets in between loading
// the teams (Dec 16) and opening the round (Dec 18).
describe('A PIN round in Draft', () => {
  // Round 1 in Draft (or another status), finale not started, Judges A and B.
  const setRound1 = (status: Round['status'], extra: Round[] = []) => {
    const c: Competition = storageService.getCompetition();
    storageService.saveCompetition({
      ...c,
      judges: [
        ...c.judges.filter((j) => !['judge-a', 'judge-b'].includes(j.id)),
        { id: 'judge-a', name: 'Judge A', boothAssigned: 'Booth 1' },
        { id: 'judge-b', name: 'Judge B', boothAssigned: 'Booth 2' },
      ],
      rounds: [
        ...c.rounds.map((r) => ({ ...r, status: (r.roundType === 'finale' ? 'draft' : status) as Round['status'] })),
        ...extra,
      ],
    });
  };
  const signedIn = () => baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });

  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '#/judge';
    storageService.resetToDefaults();
    setRound1('draft');
    cloudState = baseCloud();
    judgePinSignIn.mockReset();
  });
  afterEach(() => {
    window.location.hash = '';
  });

  it('shows the name list and the PIN screen, never a way in without a PIN', () => {
    render(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.queryByText('Judging has not started yet')).not.toBeInTheDocument();
    tapJudgeA();
    expect(screen.getByText('Enter your 4-digit PIN.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
  });

  it('a remembered name from the old sign-in still gives no way in', () => {
    localStorage.setItem('tac_current_judge_id', 'judge-a');
    render(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.queryByText('Judging has not started yet')).not.toBeInTheDocument();
  });

  it('the PIN signs in to the Draft round', async () => {
    judgePinSignIn.mockResolvedValue('ok');
    render(<App />);
    tapJudgeA();
    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenCalledWith('judge-a', ROUND, PIN));
  });

  it('a signed-in judge sees "Judging has not started yet", as today, with no scoring', () => {
    // Before the round opens the judge's scores are not loaded; the screen
    // must not wait for them.
    cloudState = { ...signedIn(), pinScoresReady: false };
    render(<App />);
    expect(screen.getByText('Judging has not started yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Loading your saved scores…')).not.toBeInTheDocument();
    // "Not you?" still signs this phone out.
    expect(screen.getByRole('button', { name: /Not you/ })).toBeInTheDocument();
  });

  it('when staff open the round, the signed-in judge goes to scoring with no refresh', () => {
    cloudState = signedIn();
    render(<App />);
    expect(screen.getByText('Judging has not started yet')).toBeInTheDocument();
    act(() => {
      setRound1('live');
      window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
    });
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
  });

  it("a Draft round that isn't a PIN round keeps today's screen", () => {
    cloudState = baseCloud({ pinRounds: {} });
    render(<App />);
    tapJudgeA();
    expect(screen.queryByText('Enter your 4-digit PIN.')).not.toBeInTheDocument();
    expect(screen.getByText('Judging has not started yet')).toBeInTheDocument();
  });

  it('a Draft PIN round does not take over while another round is open for judges', () => {
    const r1 = storageService.getCompetition().rounds.find((r) => r.id === ROUND)!;
    setRound1('draft', [{ ...r1, id: 'round-open', name: 'Open practice round', status: 'live' }]);
    render(<App />);
    tapJudgeA();
    expect(screen.queryByText('Enter your 4-digit PIN.')).not.toBeInTheDocument();
  });

  it("a closed PIN round keeps today's screen: only finale judges are listed, with no PIN", () => {
    setRound1('completed');
    render(<App />);
    expect(screen.queryByRole('button', { name: 'Judge A' })).not.toBeInTheDocument();
    expect(screen.queryByText('Enter your 4-digit PIN.')).not.toBeInTheDocument();
  });
});

// Staff "Sign out everywhere": a device whose sign-in staff removed goes back
// to the name list with a message. The judge's own "Not you?" never shows it.
describe('Signed out by staff', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '#/judge';
    storageService.resetToDefaults();
    setUpRound1();
    judgePinSignIn.mockReset();
  });
  afterEach(() => {
    window.location.hash = '';
  });

  it('shows the name list with "You were signed out by staff. Sign in again with your PIN."', () => {
    cloudState = baseCloud({ judgeSession: null, signedOutByStaff: true });
    render(<App />);
    expect(screen.getByRole('alert')).toHaveTextContent('You were signed out by staff. Sign in again with your PIN.');
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
  });

  it('the judge\'s own sign-out shows no message', () => {
    cloudState = baseCloud({ judgeSession: null, signedOutByStaff: false });
    render(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.queryByText(/signed out by staff/)).not.toBeInTheDocument();
  });

  it('signing in again with the PIN works as normal, and the message goes', async () => {
    judgePinSignIn.mockResolvedValue('ok');
    cloudState = baseCloud({ judgeSession: null, signedOutByStaff: true });
    const view = render(<App />);
    tapJudgeA();
    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenCalledWith('judge-a', ROUND, PIN));
    // The session arrives; the cloud clears the flag.
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND }, signedOutByStaff: false });
    view.rerender(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    expect(screen.queryByText(/signed out by staff/)).not.toBeInTheDocument();
  });
});
