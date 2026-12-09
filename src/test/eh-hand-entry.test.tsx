import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { CloudState } from '../services/cloud';
import type { Competition } from '../types';
import {
  EH_CHALLENGES,
  EH_DATE,
  EH_GROUP,
  EH_LOCATION,
  EH_ROUND1_NAME,
  EH_ROUND1_RUBRIC,
  EH_ROUND1_SECTIONS,
  EH_TITLE,
  handEntrySetup,
  handEntrySetupNeeded,
  sectionKey,
} from '../services/ehUpload';
import { CHALLENGES, TEAMS_HEADER } from '../../scripts/ehPracticeSheet';
import type { EhEntry } from '../services/pitchVideo';

// EH Round 1 hand entry (Dec 16): after TAC PM's reset, two staff enter the
// teams and Round 1 judges on the staff page, with no upload. Practice data
// only: Team Example 1 to 3, Judge A and Judge B.

let cloudState: CloudState;
const saveEntry = vi.fn();
const saveRound1Sections = vi.fn();
const saveJudgePin = vi.fn();
const watchEntries = vi.fn((_ids: string[]) => () => {});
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
  saveJudgePin: (...a: unknown[]) => saveJudgePin(...a),
  setPinRound: vi.fn().mockResolvedValue(true),
  judgePinSignIn: vi.fn(),
  judgePinSignOut: vi.fn().mockResolvedValue(true),
  watchPinTries: () => () => {},
  unlockJudgePin: vi.fn().mockResolvedValue(true),
  watchRoundRecord: () => () => {},
  watchEntries: (ids: string[]) => watchEntries(ids),
  saveEntry: (id: string, e: unknown) => saveEntry(id, e),
  saveRound1Sections: (s: unknown) => saveRound1Sections(s),
  watchSignedInDevices: () => () => {},
  signOutJudgeEverywhere: vi.fn().mockResolvedValue(1),
  writeRubricLimits: vi.fn().mockResolvedValue(true),
  setRoundCloseAt: vi.fn().mockResolvedValue(true),
  startGrace: vi.fn().mockResolvedValue(true),
  endGrace: vi.fn().mockResolvedValue(true),
}));

import App from '../App';
import { NO_ENTRY_NOTE, SET_UP_BUTTON, TeamEditor, type TeamEntryEdit } from '../components/TeamEditor';

const LINK = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const HEADINGS = EH_ROUND1_SECTIONS.map((s) => s.heading);

// The competition right after the Dec 16 reset: no teams, no judges, and
// Round 1 with no team group (the reset removes it).
const afterReset = (patch: Partial<Competition> = {}): Competition => {
  const base = storageService.getCompetition();
  const comp: Competition = {
    ...base,
    rounds: base.rounds.map((r) => (r.roundType === 'booth' ? { ...r, status: 'draft', boothCategories: [], boothDetails: {} } : r)),
    teams: [],
    judges: [],
    ...patch,
  };
  storageService.saveCompetition(comp);
  return comp;
};

// After "Set up Round 1 for hand entry", with Team Example 1 to 3.
const setUp = (): Competition => {
  const comp = handEntrySetup(afterReset());
  const withTeams: Competition = {
    ...comp,
    teams: [1, 2, 3].map((n) => ({ id: `team-example-${n}`, name: `Team Example ${n}`, boothCategory: EH_GROUP, bonusPoints: 0 })),
    judges: [{ id: 'judge-a', name: 'Judge A', boothAssigned: EH_GROUP }],
  };
  storageService.saveCompetition(withTeams);
  return withTeams;
};

const entry = (): EhEntry => ({
  challenge: 'Future-Ready Alabama',
  youtubeUrl: LINK,
  sections: Object.fromEntries(HEADINGS.map((h) => [sectionKey(h), `Practice text for ${h}.`])),
});

const props = (patch: Partial<TeamEntryEdit> = {}): TeamEntryEdit => ({
  sections: EH_ROUND1_SECTIONS,
  entries: { 'team-example-1': null },
  watch: watchEntries,
  save: saveEntry,
  locked: false,
  ...patch,
});

const openPencil = (n = 1) => fireEvent.click(screen.getByRole('button', { name: `Edit Team Example ${n}` }));
const save = async (n = 1) => {
  await act(async () => {
    fireEvent.submit(screen.getByLabelText(`New name for Team Example ${n}`).closest('form')!);
  });
};
const challenge = (n = 1) => screen.getByLabelText(`Challenge for Team Example ${n}`) as HTMLSelectElement;
const link = (n = 1) => screen.getByLabelText(`Video link for Team Example ${n}`) as HTMLInputElement;
const section = (h: string, n = 1) => screen.getByLabelText(`${h} for Team Example ${n}`) as HTMLTextAreaElement;

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  storageService.resetToDefaults();
  storageService.setCloudHooks(null);
  saveEntry.mockReset().mockResolvedValue(null);
  saveRound1Sections.mockReset().mockResolvedValue(true);
  saveJudgePin.mockReset().mockResolvedValue(true);
  watchEntries.mockClear();
});

describe('The standard EH challenges and sections', () => {
  it('are the 7 headings in order, with the keys the upload makes from the EH sheet', () => {
    expect(HEADINGS).toEqual([
      'Challenge Summary',
      'Community or User Overview',
      'AI-Driven Solution',
      'Responsible and Ethical AI Use',
      'How the Venture Will Operate',
      'Community Value and Trust',
      'Sustainability and Local Impact',
    ]);
    expect(EH_ROUND1_SECTIONS.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // The practice sheet's section columns sit between Challenge and YouTube link.
    const sheet = TEAMS_HEADER.slice(TEAMS_HEADER.indexOf('Challenge') + 1, TEAMS_HEADER.indexOf('YouTube link'));
    expect(EH_ROUND1_SECTIONS.map((s) => s.key)).toEqual(sheet.map(sectionKey));
    expect(EH_CHALLENGES).toEqual(['Talent Without Barriers', 'Healthy Communities, Smarter Access', 'Future-Ready Alabama']);
    expect(CHALLENGES).toEqual(EH_CHALLENGES);
  });
});

describe('Set up Round 1 for hand entry', () => {
  it('after the reset: the team group, title, date line, place, Round 1 name and EH rubric; finale rounds untouched', () => {
    const before = afterReset({
      name: 'Old title',
      date: 'Old date',
      rounds: afterReset().rounds.map((r) => (r.roundType === 'booth' ? { ...r, name: 'Old Round 1' } : r)),
      judges: [{ id: 'judge-f', name: 'Judge F', roster: 'finale' }],
    });
    expect(handEntrySetupNeeded(before, [])).toBe(true);
    const after = handEntrySetup(before);
    const round1 = after.rounds.find((r) => r.roundType === 'booth')!;
    expect(after.name).toBe(EH_TITLE);
    expect(after.date).toBe('Friday, December 18, 2026 to Tuesday, January 5, 2027');
    expect(after.date).toBe(EH_DATE);
    expect(after.location).toBe(EH_LOCATION);
    expect(round1.name).toBe(EH_ROUND1_NAME);
    expect(round1.boothCategories).toEqual([EH_GROUP]);
    expect(round1.rubric).toEqual(EH_ROUND1_RUBRIC);
    expect(after.rounds.filter((r) => r.roundType === 'finale')).toEqual(before.rounds.filter((r) => r.roundType === 'finale'));
    expect(after.judges).toEqual([{ id: 'judge-f', name: 'Judge F', roster: 'finale' }]);
    // Done, with the headings saved: the button goes away.
    expect(handEntrySetupNeeded(after, EH_ROUND1_SECTIONS)).toBe(false);
    expect(handEntrySetupNeeded(after, [])).toBe(true);
  });

  it('keeps edits to the EH rubric, and puts Round 1 teams and judges with no group into it', () => {
    const edited = { ...EH_ROUND1_RUBRIC, criteria: EH_ROUND1_RUBRIC.criteria.map((c, i) => (i ? c : { ...c, description: 'Reworded by TAC PM.' })) };
    const before = afterReset({
      rounds: afterReset().rounds.map((r) => (r.roundType === 'booth' ? { ...r, rubric: edited } : r)),
      teams: [{ id: 'team-example-1', name: 'Team Example 1', boothCategory: '', bonusPoints: 0 }],
      judges: [{ id: 'judge-a', name: 'Judge A' }],
    });
    const after = handEntrySetup(before);
    expect(after.rounds.find((r) => r.roundType === 'booth')!.rubric).toEqual(edited);
    expect(after.teams[0].boothCategory).toBe(EH_GROUP);
    expect(after.judges[0].boothAssigned).toBe(EH_GROUP);
  });

  it('is refused once Round 1 is open, or has scores', () => {
    afterReset();
    const round1 = storageService.getCompetition().rounds.find((r) => r.roundType === 'booth')!;
    storageService.setRoundStatus(round1.id, 'live');
    expect(storageService.setUpRound1HandEntry()).toEqual({ ok: false, error: 'not-draft' });
    expect(storageService.getCompetition().rounds.find((r) => r.roundType === 'booth')!.boothCategories).toEqual([]);
    storageService.submitJudgeScore({
      judgeId: 'judge-a',
      judgeName: 'Judge A',
      teamId: 'team-example-1',
      roundId: round1.id,
      scores: { [round1.rubric.criteria[0].id]: 3 },
    });
    storageService.saveCompetition({
      ...storageService.getCompetition(),
      rounds: storageService.getCompetition().rounds.map((r) => (r.id === round1.id ? { ...r, status: 'draft', isLocked: false } : r)),
    });
    expect(storageService.setUpRound1HandEntry()).toEqual({ ok: false, error: 'has-scores' });
  });

  it('the Teams panel shows the button only on EH while it is needed, and shows what it says', async () => {
    const run = vi.fn().mockResolvedValue('Round 1 is set up for hand entry.');
    const comp = afterReset();
    const { unmount } = render(
      <TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} handEntrySetup={{ needed: true, run }} />
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SET_UP_BUTTON }));
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Round 1 is set up for hand entry.');
    unmount();
    const r2 = render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths handEntrySetup={{ needed: false, run }} />);
    expect(screen.queryByRole('button', { name: SET_UP_BUTTON })).not.toBeInTheDocument();
    r2.unmount();
    // Magic City Classic: never.
    render(<TeamEditor competition={storageService.getCompetition()} onUpdateCompetition={() => {}} handEntrySetup={{ needed: true, run }} />);
    expect(screen.queryByRole('button', { name: SET_UP_BUTTON })).not.toBeInTheDocument();
  });
});

describe('Teams pencil, a team entered by hand', () => {
  it('a team with no entry: empty Challenge, Video link and the 7 sections, with a note', () => {
    const comp = setUp();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    expect(screen.getByText(NO_ENTRY_NOTE)).toBeInTheDocument();
    expect(challenge().value).toBe('');
    expect([...challenge().options].map((o) => o.text)).toEqual(['Pick a challenge', ...EH_CHALLENGES]);
    expect(link().value).toBe('');
    const boxes = screen.getAllByRole('textbox').filter((el) => el.tagName === 'TEXTAREA');
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(HEADINGS.map((h) => `${h} for Team Example 1`));
    boxes.forEach((b) => expect((b as HTMLTextAreaElement).value).toBe(''));
  });

  it('Save creates the entry with only the challenge, link and sections', async () => {
    const comp = setUp();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(challenge(), { target: { value: 'Talent Without Barriers' } });
    fireEvent.change(link(), { target: { value: ` ${LINK} ` } });
    HEADINGS.forEach((h) => fireEvent.change(section(h), { target: { value: `Typed by TAC PM: ${h}.` } }));
    await save();
    expect(saveEntry).toHaveBeenCalledTimes(1);
    const [id, saved] = saveEntry.mock.calls[0];
    expect(id).toBe('team-example-1');
    expect(Object.keys(saved).sort()).toEqual(['challenge', 'sections', 'youtubeUrl']);
    expect(saved).toEqual({
      challenge: 'Talent Without Barriers',
      youtubeUrl: LINK,
      sections: Object.fromEntries(HEADINGS.map((h) => [sectionKey(h), `Typed by TAC PM: ${h}.`])),
    });
    expect(screen.getByRole('status')).toHaveTextContent('Team Example 1 saved.');
  });

  it('empty sections are allowed, as in the upload; a challenge and a link are needed', async () => {
    const comp = setUp();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(link(), { target: { value: LINK } });
    await save();
    expect(saveEntry).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Pick a challenge for Team Example 1.');
    fireEvent.change(challenge(), { target: { value: 'Future-Ready Alabama' } });
    fireEvent.change(link(), { target: { value: '' } });
    await save();
    expect(screen.getByRole('status')).toHaveTextContent('Add a video link for Team Example 1.');
    fireEvent.change(link(), { target: { value: 'https://www.youtube.com/playlist?list=PL123456' } });
    await save();
    expect(screen.getByRole('status')).toHaveTextContent('Not saved: the video link is a playlist. Use the link to one video.');
    fireEvent.change(link(), { target: { value: LINK } });
    await save();
    expect(saveEntry).toHaveBeenCalledWith('team-example-1', { challenge: 'Future-Ready Alabama', youtubeUrl: LINK, sections: {} });
  });

  it('over 900 KB is refused', async () => {
    const comp = setUp();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(challenge(), { target: { value: 'Future-Ready Alabama' } });
    fireEvent.change(link(), { target: { value: LINK } });
    fireEvent.change(section('Challenge Summary'), { target: { value: 'x'.repeat(901 * 1024) } });
    await save();
    expect(saveEntry).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Not saved: Team Example 1 has too much text (over 900 KB). Shorten the sections.');
  });

  it('every field left empty: only the name is saved, and no entry is created', async () => {
    const comp = setUp();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(screen.getByLabelText('New name for Team Example 1'), { target: { value: 'Team Example One' } });
    await save();
    expect(saveEntry).not.toHaveBeenCalled();
    expect(storageService.getCompetition().teams[0].name).toBe('Team Example One');
  });

  it('a team with an entry: Challenge can be changed too, and an unlisted challenge stays a choice', async () => {
    const comp = setUp();
    const odd = { ...entry(), challenge: 'An older challenge name' };
    const { unmount } = render(
      <TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props({ entries: { 'team-example-1': odd } })} />
    );
    openPencil();
    expect(challenge().value).toBe('An older challenge name');
    expect([...challenge().options].map((o) => o.value)).toContain('An older challenge name');
    unmount();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props({ entries: { 'team-example-1': entry() } })} />);
    openPencil();
    expect(challenge().value).toBe('Future-Ready Alabama');
    fireEvent.change(challenge(), { target: { value: 'Healthy Communities, Smarter Access' } });
    await save();
    expect(saveEntry).toHaveBeenCalledWith('team-example-1', { ...entry(), challenge: 'Healthy Communities, Smarter Access' });
  });

  it('once Round 1 is confirmed, a team with no entry stays empty and read-only too', async () => {
    const comp = setUp();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props({ locked: true })} />);
    openPencil();
    expect(challenge()).toBeDisabled();
    expect(link()).toHaveAttribute('readonly');
    HEADINGS.forEach((h) => expect(section(h)).toHaveAttribute('readonly'));
    await save();
    expect(saveEntry).not.toHaveBeenCalled();
  });

  it('a video, challenge or section change writes only the entry, never the competition record', async () => {
    const comp = setUp();
    const updateTeam = vi.spyOn(storageService, 'updateTeam');
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props({ entries: { 'team-example-1': entry() } })} />);
    openPencil();
    fireEvent.change(section('AI-Driven Solution'), { target: { value: 'Fixed by TAC PM.' } });
    await save();
    expect(saveEntry).toHaveBeenCalledTimes(1);
    expect(updateTeam).not.toHaveBeenCalled();
    // A name change does write it.
    openPencil();
    fireEvent.change(screen.getByLabelText('Team lead for Team Example 1'), { target: { value: 'Practice Lead' } });
    await save();
    expect(updateTeam).toHaveBeenCalledTimes(1);
    updateTeam.mockRestore();
  });
});

describe('Add team on EH opens its pencil', () => {
  it('EH: the new team is open for its video link, challenge and sections', async () => {
    const comp = setUp();
    let shown = comp;
    const { rerender } = render(
      <TeamEditor competition={shown} onUpdateCompetition={(c) => (shown = c)} hideBooths entryEdit={props({ entries: {} })} />
    );
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Team Example 4' } });
    fireEvent.submit(screen.getByLabelText('Team name').closest('form')!);
    rerender(<TeamEditor competition={shown} onUpdateCompetition={(c) => (shown = c)} hideBooths entryEdit={props({ entries: {} })} />);
    const added = shown.teams.find((t) => t.name === 'Team Example 4')!;
    expect(added.boothCategory).toBe(EH_GROUP);
    expect(screen.getByLabelText('New name for Team Example 4')).toBeInTheDocument();
    expect(watchEntries).toHaveBeenCalledWith([added.id]);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Team Example 4 added. Add its video link, challenge and written sections, then press Save.'
    );
  });

  it('Magic City Classic: adds the team, no pencil opens', () => {
    const comp = storageService.getCompetition();
    const booth = comp.rounds.find((r) => r.roundType === 'booth')!.boothCategories![0];
    let shown = comp;
    const { rerender } = render(<TeamEditor competition={shown} onUpdateCompetition={(c) => (shown = c)} entryEdit={props()} />);
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Team Example 9' } });
    fireEvent.change(screen.getByLabelText('Team booth'), { target: { value: booth } });
    fireEvent.submit(screen.getByLabelText('Team name').closest('form')!);
    rerender(<TeamEditor competition={shown} onUpdateCompetition={(c) => (shown = c)} entryEdit={props()} />);
    expect(screen.queryByLabelText('New name for Team Example 9')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Team Example 9 added.');
  });
});

describe('Two staff at once: each change applies only itself to the latest shared copy', () => {
  // The shared database's copy, which another staff member changed meanwhile.
  const sharedWith = (comp: Competition, extra: Partial<Competition>): Competition => ({ ...comp, ...extra });

  it('add, fix and remove a team or judge keep the other person\'s changes; the whole record is not sent', () => {
    const comp = setUp();
    const changes: ((c: Competition) => Competition)[] = [];
    const wholeSaves = vi.fn();
    storageService.setCloudHooks({ onCompetitionSaved: wholeSaves, onSubmissionSaved: vi.fn(), onCompetitionChange: (c) => changes.push(c) });

    // The other laptop added Team Example 5 and Judge B.
    let shared = sharedWith(comp, {
      teams: [...comp.teams, { id: 'team-example-5', name: 'Team Example 5', boothCategory: EH_GROUP, bonusPoints: 0 }],
      judges: [...comp.judges, { id: 'judge-b', name: 'Judge B', boothAssigned: EH_GROUP }],
    });

    const team = storageService.addTeam({ name: 'Team Example 4', boothCategory: EH_GROUP });
    const judge = storageService.addJudge({ name: 'Judge C', boothAssigned: EH_GROUP });
    storageService.updateTeam('team-example-1', { founderNames: 'Practice Lead' });
    storageService.updateJudge('judge-a', { name: 'Judge A (practice)' });
    storageService.removeTeam('team-example-3');
    storageService.removeJudge('judge-a');
    expect(wholeSaves).not.toHaveBeenCalled();
    expect(changes).toHaveLength(6);
    for (const change of changes) shared = change(shared);

    expect(shared.teams.map((t) => t.name)).toEqual(['Team Example 1', 'Team Example 2', 'Team Example 5', 'Team Example 4']);
    expect(shared.teams[0].founderNames).toBe('Practice Lead');
    expect(shared.judges.map((j) => j.name)).toEqual(['Judge B', 'Judge C']);
    // Applied twice (the database retries a transaction): no doubles.
    expect(changes[0](shared).teams.filter((t) => t.id === team.id)).toHaveLength(1);
    expect(changes[1](shared).judges.filter((j) => j.id === judge.id)).toHaveLength(1);
    // This laptop shows its own changes at once.
    expect(storageService.getCompetition().teams.map((t) => t.name)).toEqual(['Team Example 1', 'Team Example 2', 'Team Example 4']);
  });

  it('two laptops adding at the same moment get different ids', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1765900000000);
    const a = storageService.addTeam({ name: 'Team Example 4', boothCategory: EH_GROUP });
    const b = storageService.addTeam({ name: 'Team Example 5', boothCategory: EH_GROUP });
    vi.restoreAllMocks();
    expect(a.id).not.toBe(b.id);
  });

  it('the setup button is one such change too', () => {
    afterReset();
    const changes: ((c: Competition) => Competition)[] = [];
    storageService.setCloudHooks({ onCompetitionSaved: vi.fn(), onSubmissionSaved: vi.fn(), onCompetitionChange: (c) => changes.push(c) });
    expect(storageService.setUpRound1HandEntry()).toEqual({ ok: true });
    // Meanwhile the other laptop added a team: setup keeps it and puts it in the group.
    const shared = changes[0](afterReset({ teams: [{ id: 'team-example-5', name: 'Team Example 5', boothCategory: '', bonusPoints: 0 }] }));
    expect(shared.teams).toEqual([{ id: 'team-example-5', name: 'Team Example 5', boothCategory: EH_GROUP, bonusPoints: 0 }]);
  });
});

describe('Staff page, after the reset', () => {
  const staffCloud = (comp: Competition, round1Sections = EH_ROUND1_SECTIONS): CloudState =>
    ({
      enabled: true,
      signedIn: true,
      isStaff: true,
      connected: true,
      sends: {},
      statusMarks: [],
      viewers: [],
      pinRounds: { [comp.rounds.find((r) => r.roundType === 'booth')!.id]: true },
      roundPins: {},
      pinTries: {},
      judgeSession: null,
      pinScoresReady: true,
      rubricLimits: {},
      roundCloseAt: {},
      roundGrace: {},
      pinDeadline: null,
      round1Sections,
      conflicts: {},
      signedInDevices: {},
      signedOutByStaff: false,
      entries: {},
      clockOffsetMs: 0,
    }) as CloudState;

  it('the setup button sets up Round 1 and saves the 7 headings when there are none; Add team then works', async () => {
    const comp = afterReset();
    cloudState = staffCloud(comp, []);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Staff$/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SET_UP_BUTTON }));
    });
    expect(saveRound1Sections).toHaveBeenCalledWith(EH_ROUND1_SECTIONS);
    expect(storageService.getCompetition().rounds.find((r) => r.roundType === 'booth')!.boothCategories).toEqual([EH_GROUP]);
    expect(screen.getAllByRole('status').map((s) => s.textContent).join(' ')).toMatch(/Round 1 is set up for hand entry/);
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Team Example 1' } });
    fireEvent.submit(screen.getByLabelText('Team name').closest('form')!);
    expect(storageService.getCompetition().teams.map((t) => [t.name, t.boothCategory])).toEqual([['Team Example 1', EH_GROUP]]);
    // Its pencil is open, loading the (empty) entry.
    await waitFor(() => expect(screen.getByLabelText('New name for Team Example 1')).toBeInTheDocument());
    expect(screen.getByText('Loading the video and written sections...')).toBeInTheDocument();
  });

  it('headings already there are kept', async () => {
    const comp = afterReset();
    cloudState = staffCloud(comp, EH_ROUND1_SECTIONS.slice(0, 3));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Staff$/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SET_UP_BUTTON }));
    });
    expect(saveRound1Sections).not.toHaveBeenCalled();
  });

  it('a Round 1 judge added in Judge PINs joins the team group, so they score every team', async () => {
    const comp = setUp();
    cloudState = staffCloud(comp);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Staff$/ }));
    const panel = screen.getByRole('region', { name: 'Judge PINs' });
    fireEvent.change(within(panel).getByLabelText('Judge name'), { target: { value: 'Judge B' } });
    fireEvent.change(within(panel).getByLabelText('PIN'), { target: { value: '0001' } });
    await act(async () => {
      fireEvent.submit(within(panel).getByLabelText('Judge name').closest('form')!);
    });
    const judgeB = storageService.getCompetition().judges.find((j) => j.name === 'Judge B')!;
    expect(judgeB.boothAssigned).toBe(EH_GROUP);
    expect(saveJudgePin).toHaveBeenCalledWith(expect.any(String), judgeB.id, 'Judge B', '0001');
  });
});
