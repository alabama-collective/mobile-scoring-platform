import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { CloudState } from '../services/cloud';
import type { Competition } from '../types';
import { EH_GROUP, sectionKey, type Round1Section } from '../services/ehUpload';
import type { EhEntry } from '../services/pitchVideo';

// EH Round 1: TAC PM fixes a team's video link and written sections from the
// Teams pencil, during judging too. Only the team's entry changes, so scores,
// "score is in" marks and finale picks stay with the team. Read-only once
// Round 1's results are confirmed. Practice data only: Team Example 1 to 3,
// Judge A and Judge B.

let cloudState: CloudState;
const saveEntry = vi.fn();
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
  saveJudgePin: vi.fn().mockResolvedValue(true),
  setPinRound: vi.fn().mockResolvedValue(true),
  judgePinSignIn: vi.fn(),
  judgePinSignOut: vi.fn().mockResolvedValue(true),
  watchPinTries: () => () => {},
  unlockJudgePin: vi.fn().mockResolvedValue(true),
  watchRoundRecord: () => () => {},
  watchEntries: (ids: string[]) => watchEntries(ids),
  saveEntry: (id: string, e: unknown) => saveEntry(id, e),
  watchSignedInDevices: () => () => {},
  signOutJudgeEverywhere: vi.fn().mockResolvedValue(1),
  writeRubricLimits: vi.fn().mockResolvedValue(true),
  setRoundCloseAt: vi.fn().mockResolvedValue(true),
  startGrace: vi.fn().mockResolvedValue(true),
  endGrace: vi.fn().mockResolvedValue(true),
}));

import App from '../App';
import { ENTRY_LOCKED_NOTE, NO_ENTRY_NOTE, TeamEditor, type TeamEntryEdit } from '../components/TeamEditor';

const HEADINGS = [
  'Challenge Summary',
  'Community or User Overview',
  'AI-Driven Solution',
  'How the Venture Will Operate',
  'Responsible and Ethical AI Use',
  'Community Value and Trust',
  'Sustainability and Local Impact',
];
// Stored out of order on purpose: the pencil follows `order`.
const SECTIONS: Round1Section[] = HEADINGS.map((heading, order) => ({ key: sectionKey(heading), heading, order })).reverse();
const LINK = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const NEW_LINK = 'https://youtu.be/dQw4w9WgXcQ';
const entry = (): EhEntry => ({
  challenge: 'Future-Ready Alabama',
  youtubeUrl: LINK,
  sections: Object.fromEntries(HEADINGS.map((h) => [sectionKey(h), `Practice text for ${h}.`])),
});

const ehCompetition = (round1Confirmed = false): Competition => {
  const base = storageService.getCompetition();
  const comp: Competition = {
    ...base,
    rounds: base.rounds.map((r) =>
      r.roundType === 'booth'
        ? { ...r, name: 'Round 1', status: 'live', boothCategories: [EH_GROUP], boothDetails: {}, isResultsFinalized: round1Confirmed }
        : { ...r, teamIds: ['team-example-2'] }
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

const props = (patch: Partial<TeamEntryEdit> = {}): TeamEntryEdit => ({
  sections: SECTIONS,
  entries: { 'team-example-1': entry() },
  watch: watchEntries,
  save: saveEntry,
  locked: false,
  ...patch,
});

const openPencil = () => fireEvent.click(screen.getByRole('button', { name: 'Edit Team Example 1' }));
const save = async () => {
  await act(async () => {
    fireEvent.submit(screen.getByLabelText('New name for Team Example 1').closest('form')!);
  });
};
const link = () => screen.getByLabelText('Video link for Team Example 1') as HTMLInputElement;
const section = (h: string) => screen.getByLabelText(`${h} for Team Example 1`) as HTMLTextAreaElement;

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  storageService.resetToDefaults();
  saveEntry.mockReset().mockResolvedValue(null);
  watchEntries.mockClear();
});

describe('Teams pencil, EH: video link and the 7 written sections', () => {
  it('shows the video link and the 7 sections in order, filled from the entry, and listens to that team only', () => {
    const comp = ehCompetition();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    expect(watchEntries).toHaveBeenCalledWith(['team-example-1']);
    expect(link().value).toBe(LINK);
    const boxes = screen.getAllByRole('textbox').filter((el) => el.tagName === 'TEXTAREA');
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(HEADINGS.map((h) => `${h} for Team Example 1`));
    expect(section('AI-Driven Solution').value).toBe('Practice text for AI-Driven Solution.');
  });

  it('Magic City Classic, and EH with no cloud: no video or section fields', () => {
    const c = storageService.getCompetition();
    const { unmount } = render(<TeamEditor competition={c} onUpdateCompetition={() => {}} entryEdit={props()} />);
    fireEvent.click(screen.getByRole('button', { name: `Edit ${c.teams[0].name}` }));
    expect(screen.queryByLabelText(/^Video link for/)).not.toBeInTheDocument();
    unmount();
    const comp = ehCompetition();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths />);
    openPencil();
    expect(screen.queryByLabelText(/^Video link for/)).not.toBeInTheDocument();
  });

  it('saves only the entry (challenge, video link, sections); the team id, scores and finale picks stay as they are', async () => {
    const comp = ehCompetition();
    storageService.submitJudgeScore({
      judgeId: 'judge-a',
      judgeName: 'Judge A',
      teamId: 'team-example-1',
      roundId: comp.rounds[0].id,
      scores: { [comp.rounds[0].rubric.criteria[0].id]: 3 },
    });
    const before = JSON.stringify(storageService.getAllSubmissions());
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(link(), { target: { value: `  ${NEW_LINK} ` } });
    fireEvent.change(section('Community Value and Trust'), { target: { value: 'Fixed practice text.' } });
    await save();
    const want = { ...entry().sections, [sectionKey('Community Value and Trust')]: 'Fixed practice text.' };
    expect(saveEntry).toHaveBeenCalledTimes(1);
    expect(saveEntry).toHaveBeenCalledWith('team-example-1', { challenge: 'Future-Ready Alabama', youtubeUrl: NEW_LINK, sections: want });
    expect(Object.keys(saveEntry.mock.calls[0][1]).sort()).toEqual(['challenge', 'sections', 'youtubeUrl']);
    expect(screen.getByRole('status')).toHaveTextContent('Team Example 1 saved.');
    const after = storageService.getCompetition();
    expect(after.teams.map((t) => t.id)).toEqual(['team-example-1', 'team-example-2', 'team-example-3']);
    expect(JSON.stringify(storageService.getAllSubmissions())).toBe(before);
    expect(after.rounds.filter((r) => r.roundType === 'finale').every((r) => r.teamIds?.[0] === 'team-example-2')).toBe(true);
  });

  it('a name-only change does not write the entry', async () => {
    const comp = ehCompetition();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(screen.getByLabelText('Team lead for Team Example 1'), { target: { value: 'Practice Lead' } });
    await save();
    expect(saveEntry).not.toHaveBeenCalled();
    expect(storageService.getCompetition().teams[0].founderNames).toBe('Practice Lead');
  });

  it.each([
    ['https://www.youtube.com/playlist?list=PL123456', 'Not saved: the video link is a playlist. Use the link to one video.'],
    ['https://www.youtube.com/@PracticeChannel', 'Not saved: the video link is a YouTube channel. Use the link to one video.'],
    ['youtu.be/dQw4w9WgXcQ', 'Not saved: the video link is missing https:// at the start. Add it, or copy the link again from YouTube.'],
    ['', 'Add a video link for Team Example 1.'],
  ])('a bad link (%s) gets the upload\'s message, and nothing is saved', async (bad, message) => {
    const comp = ehCompetition();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(link(), { target: { value: bad } });
    await save();
    expect(saveEntry).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(message);
    expect(link()).toBeInTheDocument(); // still open
  });

  it('over 900 KB is refused', async () => {
    const comp = ehCompetition();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(section('Challenge Summary'), { target: { value: 'x'.repeat(901 * 1024) } });
    await save();
    expect(saveEntry).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Not saved: Team Example 1 has too much text (over 900 KB). Shorten the sections.');
  });

  it('a refused save keeps the editor open with the reason, and the name is not changed either', async () => {
    saveEntry.mockResolvedValue('The database refused this change.');
    const comp = ehCompetition();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(screen.getByLabelText('New name for Team Example 1'), { target: { value: 'Team Example One' } });
    fireEvent.change(link(), { target: { value: NEW_LINK } });
    await save();
    expect(screen.getByRole('status')).toHaveTextContent('Not saved: The database refused this change.');
    expect(link().value).toBe(NEW_LINK);
    expect(storageService.getCompetition().teams[0].name).toBe('Team Example 1');
  });

  it('once Round 1 is confirmed the fields are read-only, with a note, and never saved', async () => {
    const comp = ehCompetition(true);
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props({ locked: true })} />);
    openPencil();
    expect(screen.getByRole('note')).toHaveTextContent(ENTRY_LOCKED_NOTE);
    expect(link()).toHaveAttribute('readonly');
    HEADINGS.forEach((h) => expect(section(h)).toHaveAttribute('readonly'));
    fireEvent.change(link(), { target: { value: NEW_LINK } });
    await save();
    expect(saveEntry).not.toHaveBeenCalled();
  });

  it('a team with no entry says so; while loading it says loading', () => {
    const comp = ehCompetition();
    const { rerender } = render(
      <TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props({ entries: {} })} />
    );
    openPencil();
    expect(screen.getByText('Loading the video and written sections...')).toBeInTheDocument();
    rerender(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props({ entries: { 'team-example-1': null } })} />);
    expect(screen.getByText(NO_ENTRY_NOTE)).toBeInTheDocument();
  });

  it('an update arriving while TAC PM types does not wipe the typing', () => {
    const comp = ehCompetition();
    const { rerender } = render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} hideBooths entryEdit={props()} />);
    openPencil();
    fireEvent.change(link(), { target: { value: NEW_LINK } });
    rerender(
      <TeamEditor
        competition={comp}
        onUpdateCompetition={() => {}}
        hideBooths
        entryEdit={props({ entries: { 'team-example-1': { ...entry(), youtubeUrl: 'https://youtu.be/other123' } } })}
      />
    );
    expect(link().value).toBe(NEW_LINK);
  });
});

describe('Staff page wiring', () => {
  const staffCloud = (comp: Competition): CloudState =>
    ({
      enabled: true,
      signedIn: true,
      isStaff: true,
      connected: true,
      sends: {},
      statusMarks: [],
      viewers: [],
      pinRounds: { [comp.rounds[0].id]: true },
      roundPins: {},
      pinTries: {},
      judgeSession: null,
      pinScoresReady: true,
      rubricLimits: {},
      roundCloseAt: {},
      roundGrace: {},
      pinDeadline: null,
      round1Sections: SECTIONS,
      conflicts: {},
      signedInDevices: {},
      signedOutByStaff: false,
      entries: { 'team-example-1': entry() },
      clockOffsetMs: 0,
    }) as CloudState;

  it.each([
    [false, false],
    [true, true],
  ])('Round 1 confirmed: %s -> fields locked: %s', async (confirmed, locked) => {
    const comp = ehCompetition(confirmed);
    cloudState = staffCloud(comp);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Staff$/ }));
    openPencil();
    await waitFor(() => expect(link().value).toBe(LINK));
    expect(screen.getByLabelText('Challenge Summary for Team Example 1')).toBeInTheDocument();
    if (locked) expect(link()).toHaveAttribute('readonly');
    else expect(link()).not.toHaveAttribute('readonly');
    fireEvent.change(link(), { target: { value: NEW_LINK } });
    await save();
    if (locked) expect(saveEntry).not.toHaveBeenCalled();
    else
      expect(saveEntry).toHaveBeenCalledWith('team-example-1', {
        challenge: 'Future-Ready Alabama',
        youtubeUrl: NEW_LINK,
        sections: entry().sections,
      });
  });
});
