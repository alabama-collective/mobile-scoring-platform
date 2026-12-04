import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { storageService, DATA_CHANGED_EVENT } from '../services/storageService';
import type { Competition, JudgeScoreSubmission, Round } from '../types';
import type { CloudState } from '../services/cloud';

// Two devices, one judge (PIN rounds): the three cases found on Dec 2, on
// this device's screen. The database refuses a save from an out-of-date
// version (rules-tests/judge-two-devices.rules.test.ts); this screen then
// shows "Changed on your other device", loads the newer score, and keeps the
// judge's typing to apply again. A Submitted score never quietly goes back to
// Draft. Practice data only: the made-up judges and teams in the seed data.

let cloudState: Partial<CloudState>;
vi.mock('../services/cloud', () => ({
  useCloudState: () => cloudState,
  clearConflict: (id: string) => {
    const { [id]: _gone, ...rest } = cloudState.conflicts ?? {};
    cloudState = { ...cloudState, conflicts: rest };
  },
}));

import { JudgeScoringPortal, AUTOSAVE_DELAY_MS } from '../components/JudgeScoringPortal';

const JUDGE = 'judge-1'; // Jordan Lake, Booth 3
let saved: JudgeScoreSubmission[];
let round: Round;

const renderPortal = (pinRound = true) => {
  const c = storageService.getCompetition();
  const comp: Competition = {
    ...c,
    rounds: c.rounds.map((r) => ({ ...r, status: (r.roundType === 'finale' ? 'draft' : 'live') as Round['status'] })),
  };
  storageService.saveCompetition(comp);
  round = comp.rounds.find((r) => r.roundType === 'booth')!;
  const el = () => <JudgeScoringPortal competition={comp} activeRound={round} lockedJudgeId={JUDGE} pinRound={pinRound} />;
  const view = render(el());
  return { view, rerender: () => view.rerender(el()) };
};

const boxes = () => screen.getAllByLabelText(/^Score for /) as HTMLInputElement[];
const type = (i: number, v: string) => fireEvent.change(boxes()[i], { target: { value: v } });
const fillAll = (v: string) => boxes().forEach((_, i) => type(i, v));
const values = () => boxes().map((b) => b.value);
const wait = (ms = AUTOSAVE_DELAY_MS) => act(() => vi.advanceTimersByTime(ms));
const last = () => saved[saved.length - 1];
const bar = () => screen.getAllByRole('status').map((e) => e.textContent).join(' | ');
const crit = (i: number) => round.rubric.criteria[i];
const all = (v: number) => Object.fromEntries(round.rubric.criteria.map((c) => [c.id, v]));
const max = () => round.rubric.criteria.reduce((a, c) => a + c.maxPoints, 0);

let rerender: () => void;
const setSend = (id: string, s: CloudState['sends'][string]) => {
  cloudState = { ...cloudState, sends: { ...cloudState.sends, [id]: s } };
  rerender();
};
// The other device's save reaches this device (the database listener).
const otherDeviceSaves = (sub: JudgeScoreSubmission) => act(() => storageService.applyRemoteSubmissions([sub]));
// The database refuses this device's latest save: the local copy goes back to
// the database's newer score, and the save is a conflict.
const refused = (newer: JudgeScoreSubmission, mine = last()) => {
  act(() => storageService.applyRemoteSubmissions([newer]));
  cloudState = {
    ...cloudState,
    sends: { ...cloudState.sends, [mine.id]: 'conflict' },
    conflicts: { ...cloudState.conflicts, [mine.id]: { mine, newer } },
  };
  rerender();
  act(() => {
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
  });
};
const laptop = (base: JudgeScoreSubmission, scores: Record<string, number>, state: 'draft' | 'submitted', n = 2): JudgeScoreSubmission => ({
  ...base,
  scores,
  rawTotal: Object.values(scores).reduce((a, b) => a + b, 0),
  state,
  uid: 'laptop',
  version: n,
  saveId: `laptop-${n}`,
  basedOn: base.saveId,
});
const changedBox = () => screen.getByRole('alert', { name: 'Changed on your other device' });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  storageService.resetToDefaults();
  saved = [];
  storageService.setCloudHooks({ onCompetitionSaved: () => {}, onSubmissionSaved: (s) => saved.push(s) });
  cloudState = { enabled: true, connected: true, sends: {}, conflicts: {} };
});
afterEach(() => {
  storageService.setCloudHooks(null);
  vi.useRealTimers();
});

// This device (the phone) saves every category at 5, and the database accepts it.
const phoneSavesFives = () => {
  const r = renderPortal();
  rerender = r.rerender;
  fillAll('5');
  wait();
  const v1 = last();
  expect(v1).toMatchObject({ version: 1, basedOn: '', state: 'draft' });
  // The database accepts this exact save.
  cloudState = { ...cloudState, sentSaves: { [v1.id]: v1.saveId! } };
  setSend(v1.id, 'sent');
  return v1;
};

describe('1. Both devices typing at once', () => {
  it("the phone's save starts from its own version, is refused, then shows the newer score and keeps the typing", () => {
    const v1 = phoneSavesFives();
    // The phone is mid-typing when the laptop's change to category 1 arrives.
    type(1, '6');
    const fromLaptop = laptop(v1, { ...all(5), [crit(0).id]: 8 }, 'draft');
    otherDeviceSaves(fromLaptop);
    expect(values()[0]).toBe('5'); // the judge's typing is never replaced
    wait();
    // Built from the version on the form (v1), not the laptop's newer copy.
    expect(last()).toMatchObject({ version: 2, basedOn: v1.saveId });

    refused(fromLaptop);
    expect(changedBox()).toHaveTextContent(`We loaded the newer score (Draft, ${fromLaptop.rawTotal}/${max()}). Your changes below weren't saved.`);
    expect(values().slice(0, 2)).toEqual(['8', '5']);
    const mine = within(changedBox()).getByLabelText('Your changes (not saved)');
    expect(mine).toHaveTextContent(`${crit(1).title}: yours 6, saved 5`);
    // Category 1 was the laptop's change, not the judge's: not listed.
    expect(mine).not.toHaveTextContent(crit(0).title);
    expect(bar()).toContain('Changed on your other device');

    fireEvent.click(screen.getByRole('button', { name: 'Use my changes' }));
    expect(values().slice(0, 2)).toEqual(['8', '6']);
    expect(screen.queryByRole('alert', { name: 'Changed on your other device' })).not.toBeInTheDocument();
    wait();
    expect(last()).toMatchObject({ version: 3, basedOn: 'laptop-2', state: 'draft' });
    expect(last().scores).toMatchObject({ [crit(0).id]: 8, [crit(1).id]: 6 });
  });

  it('"Keep the saved score" closes the box and keeps the newer score', () => {
    const v1 = phoneSavesFives();
    type(1, '6');
    wait();
    refused(laptop(v1, { ...all(5), [crit(0).id]: 8 }, 'draft'));
    fireEvent.click(screen.getByRole('button', { name: 'Keep the saved score' }));
    rerender();
    expect(screen.queryByRole('alert', { name: 'Changed on your other device' })).not.toBeInTheDocument();
    expect(values().slice(0, 2)).toEqual(['8', '5']);
    expect(bar()).not.toContain('Changed on your other device');
  });
});

describe('2. One device submits while the other has a draft', () => {
  it("the phone's draft never turns the laptop's Submitted score back to Draft", () => {
    const v1 = phoneSavesFives();
    type(0, '6');
    const submitted = laptop(v1, all(9), 'submitted');
    otherDeviceSaves(submitted);
    wait();
    // The save that used to replace Submitted with Draft:
    expect(last()).toMatchObject({ state: 'draft', basedOn: v1.saveId });
    refused(submitted);

    expect(changedBox()).toHaveTextContent(`We loaded the newer score (Submitted, ${submitted.rawTotal}/${max()})`);
    expect(values().every((v) => v === '9')).toBe(true);
    expect(screen.getByRole('button', { name: /Submitted/ })).toBeDisabled();
    expect(screen.getByLabelText('Your changes (not saved)')).toHaveTextContent(`${crit(0).title}: yours 6, saved 9`);
    expect(screen.queryByText(/Back to draft/)).not.toBeInTheDocument();
  });

  it('re-applying with every category filled saves as Submitted', () => {
    const v1 = phoneSavesFives();
    type(0, '6');
    wait();
    refused(laptop(v1, all(9), 'submitted'));
    fireEvent.click(screen.getByRole('button', { name: 'Use my changes' }));
    wait();
    expect(last()).toMatchObject({ state: 'submitted', basedOn: 'laptop-2', version: 3 });
    expect(last().scores[crit(0).id]).toBe(6);
    expect(screen.queryByText(/Back to draft/)).not.toBeInTheDocument();
  });

  it('re-applying a blank category goes to Draft only with the "Back to draft" warning', () => {
    const v1 = phoneSavesFives();
    type(1, '');
    wait();
    refused(laptop(v1, all(9), 'submitted'));
    expect(screen.getByLabelText('Your changes (not saved)')).toHaveTextContent(`${crit(1).title}: yours -, saved 9`);
    fireEvent.click(screen.getByRole('button', { name: 'Use my changes' }));
    wait();
    expect(last().state).toBe('draft');
    expect(screen.getByText('Back to draft: fill in every category and submit again.')).toBeInTheDocument();
  });

  it('a device following along says so when the other device moves Submitted back to Draft', () => {
    const v1 = phoneSavesFives();
    const submitted = laptop(v1, all(9), 'submitted');
    otherDeviceSaves(submitted);
    expect(screen.getByRole('button', { name: /Submitted/ })).toBeInTheDocument();
    otherDeviceSaves(laptop(submitted, { ...all(9), [crit(1).id]: 4 }, 'draft', 3));
    expect(screen.getByText("Back to draft on your other device: submit again when it's ready.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeEnabled();
  });
});

describe('3. One device offline, then reconnecting', () => {
  it('saves queued offline chain from each other; after the refusal the box holds all the offline typing', () => {
    const v1 = phoneSavesFives();
    cloudState = { ...cloudState, connected: false };
    type(0, '6');
    wait();
    const p2 = last();
    setSend(p2.id, 'sending');
    expect(bar()).toContain('Saving… No connection');
    type(1, '7');
    wait();
    const p3 = last();
    expect(p2).toMatchObject({ version: 2, basedOn: v1.saveId });
    expect(p3).toMatchObject({ version: 3, basedOn: p2.saveId });

    // Back online: the laptop had submitted meanwhile, so the queued saves are refused.
    cloudState = { ...cloudState, connected: true };
    refused(laptop(v1, all(9), 'submitted'), p3);
    const mine = screen.getByLabelText('Your changes (not saved)');
    expect(mine).toHaveTextContent(`${crit(0).title}: yours 6, saved 9`);
    expect(mine).toHaveTextContent(`${crit(1).title}: yours 7, saved 9`);
    expect(mine).not.toHaveTextContent(crit(2).title);
    expect(values().every((v) => v === '9')).toBe(true);
  });
});

describe("Rounds that aren't PIN rounds stay as they are", () => {
  it('no box, and saves carry no version', () => {
    const r = renderPortal(false);
    rerender = r.rerender;
    fillAll('5');
    fireEvent.click(screen.getByRole('button', { name: /Submit Score/ }));
    expect(last()).not.toHaveProperty('saveId');
    expect(last()).not.toHaveProperty('version');
    expect(screen.queryByRole('alert', { name: 'Changed on your other device' })).not.toBeInTheDocument();
  });
});
