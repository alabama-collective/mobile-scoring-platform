import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { readXlsx } from '../../scripts/xlsx';
import { PRACTICE_SHEET_PATH, SAMPLE_VIDEO } from '../../scripts/ehPracticeSheet';
import { ehUploadWrites, planEhUpload, type Round1Section } from '../services/ehUpload';
import { storageService } from '../services/storageService';
import { INITIAL_COMPETITION } from '../data/seedData';
import type { CloudState } from '../services/cloud';
import type { EhEntry } from '../services/pitchVideo';

// Tab 4 boxes 3 and 4, TAC PM's Canva laptop layout (Session 3), PIN rounds:
// a full-width Rubric band with the score boxes and Submit; below it the
// Pitch video top-left at half width; the written summary as cards, the
// challenge first, the first cards to the right of the video and the rest in
// two columns below. Narrow screens stack: rubric, video, cards. Made-up
// practice data only.

let cloudState: Partial<CloudState>;
vi.mock('../services/cloud', () => ({ useCloudState: () => cloudState }));

import { JudgeScoringPortal } from '../components/JudgeScoringPortal';
import { VIDEO_HELP } from '../components/PitchPanels';

// A stand-in for the browser's screen-width check, which can change while
// the screen is open (resizing, turning a tablet).
let wideNow = true;
const listeners = new Set<() => void>();
const setWidth = (wide: boolean) => {
  wideNow = wide;
  act(() => listeners.forEach((l) => l()));
};
beforeEach(() => {
  listeners.clear();
  wideNow = true;
  window.matchMedia = ((q: string) => ({
    get matches() {
      return q === '(min-width: 1024px)' ? wideNow : false;
    },
    media: q,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
});

const writes = ehUploadWrites(INITIAL_COMPETITION, planEhUpload(readXlsx(readFileSync(PRACTICE_SHEET_PATH)), 1));
const allEntries = (): Record<string, EhEntry> =>
  Object.fromEntries(writes.entries.map((e) => [e.id, e.data as EhEntry]));

const setUp = (opts: { entries?: Record<string, EhEntry | null>; sections?: Round1Section[]; pinRound?: boolean } = {}) => {
  const comp = {
    ...writes.competition,
    rounds: writes.competition.rounds.map((r) => (r.id === writes.round1Id ? { ...r, status: 'live' as const } : r)),
  };
  storageService.saveCompetition(comp);
  const round = comp.rounds.find((r) => r.id === writes.round1Id)!;
  const judge = comp.judges.find((j) => j.name === 'Judge A')!;
  const watch = vi.fn(() => () => {});
  const view = render(
    <JudgeScoringPortal
      competition={comp}
      activeRound={round}
      lockedJudgeId={judge.id}
      pinRound={opts.pinRound ?? true}
      pitch={{ sections: opts.sections ?? writes.round1Sections, entries: opts.entries ?? allEntries(), watch }}
    />
  );
  return { view, watch, round };
};

const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const rubric = () => screen.getByRole('region', { name: 'Rubric' });
const video = () => screen.getByRole('region', { name: 'Pitch video' });
const summary = () => screen.getByRole('region', { name: 'Written summary' });
const cardHeadings = (root: HTMLElement) => within(root).getAllByRole('article').map((a) => a.getAttribute('aria-label'));
const layout = (view: ReturnType<typeof render>) => view.container.querySelector('[data-layout]')!;
const ALL_HEADINGS = ['Challenge', ...writes.round1Sections.map((s) => s.heading)];

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  cloudState = { enabled: true, connected: true, sends: {} };
});

describe('Laptop layout', () => {
  it('a full-width Rubric band at the top holds every score box and Submit, one band across', () => {
    const { view, round } = setUp();
    const band = rubric();
    expect(within(band).getAllByLabelText(/^Score for /)).toHaveLength(round.rubric.criteria.length);
    expect(within(band).getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    const cats = view.container.querySelector('[data-part="rubric-categories"]') as HTMLElement;
    expect(cats.style.gridTemplateColumns).toBe(`repeat(${round.rubric.criteria.length}, minmax(0, 1fr))`);
    expect(before(band, video())).toBe(true);
    // The old Scorecard list is replaced by the band in PIN rounds.
    expect(screen.queryByRole('navigation', { name: 'Scorecard' })).not.toBeInTheDocument();
  });

  it('the video sits top-left at half width, with the first cards stacked to its right', () => {
    const { view } = setUp();
    expect(layout(view).getAttribute('data-layout')).toBe('side-by-side');
    const row = view.container.querySelector('[data-part="video-row"]') as HTMLElement;
    expect(row.className).toContain('grid-cols-2');
    expect(row.children[0]).toBe(video());
    expect(row.children[1]).toBe(summary());
    expect(cardHeadings(summary())).toEqual(ALL_HEADINGS.slice(0, 2));
  });

  it('the rest of the cards flow in two columns below, in order', () => {
    const { view } = setUp();
    const more = view.container.querySelector('[data-part="more-cards"]') as HTMLElement;
    expect(more.className).toContain('grid-cols-2');
    expect(before(video(), more)).toBe(true);
    expect(cardHeadings(more)).toEqual(ALL_HEADINGS.slice(2));
  });

  it('nothing is pinned', () => {
    setUp();
    expect(video().className).not.toMatch(/\b(sticky|fixed)\b/);
  });
});

describe('Narrow layout', () => {
  beforeEach(() => {
    wideNow = false;
  });

  it('everything stacks: rubric, then video, then every card in order', () => {
    const { view, round } = setUp();
    expect(layout(view).getAttribute('data-layout')).toBe('stacked');
    expect(before(rubric(), video())).toBe(true);
    expect(before(video(), summary())).toBe(true);
    expect(cardHeadings(summary())).toEqual(ALL_HEADINGS);
    expect(view.container.querySelector('[data-part="more-cards"]')).toBeNull();
    // The score boxes are one column.
    const cats = view.container.querySelector('[data-part="rubric-categories"]') as HTMLElement;
    expect(cats.style.gridTemplateColumns).toBe('minmax(0, 1fr)');
    expect(within(rubric()).getAllByLabelText(/^Score for /)).toHaveLength(round.rubric.criteria.length);
  });

  it('resizing or turning a tablet switches the layout with no reload', () => {
    const { view } = setUp();
    expect(layout(view).getAttribute('data-layout')).toBe('stacked');
    setWidth(true);
    expect(layout(view).getAttribute('data-layout')).toBe('side-by-side');
    setWidth(false);
    expect(layout(view).getAttribute('data-layout')).toBe('stacked');
  });
});

describe('The pitch video', () => {
  it('plays in the app, can go full screen, and has an "Open on YouTube" link', () => {
    setUp();
    const player = screen.getByTitle('Pitch video for Team Example 1') as HTMLIFrameElement;
    expect(player.src).toBe('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?playsinline=1&rel=0');
    expect(player.allowFullscreen).toBe(true);
    expect(player.getAttribute('allow')).toContain('fullscreen');
    const link = within(video()).getByRole('link', { name: /Open on YouTube/ });
    expect(link).toHaveAttribute('href', SAMPLE_VIDEO);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    // YouTube's own errors (a private or deleted video) can't be seen by the
    // app, so what to do is always on screen.
    const help = within(video()).getByText(/^Video not playing\?/);
    expect(help).toHaveTextContent(VIDEO_HELP);
    expect(VIDEO_HELP).toBe('Video not playing? Try "Open on YouTube", or contact the TAC team at TAC-PM@tidalits.com.');
    // The same TAC address as the wrong-PIN message: one tap writes an email.
    expect(within(help).getByRole('link', { name: 'TAC-PM@tidalits.com' })).toHaveAttribute('href', 'mailto:TAC-PM@tidalits.com');
  });

  it("a link that isn't a YouTube video shows a message and still offers the link", () => {
    const e = allEntries();
    setUp({ entries: { ...e, 'team-1-1': { ...e['team-1-1'], youtubeUrl: 'https://example.com/pitch' } } });
    const alert = within(video()).getByRole('alert');
    expect(alert).toHaveTextContent(
      'This team\'s video link isn\'t working here. Try "Open on YouTube", or contact the TAC team at TAC-PM@tidalits.com.'
    );
    expect(within(alert).getByRole('link', { name: 'TAC-PM@tidalits.com' })).toHaveAttribute('href', 'mailto:TAC-PM@tidalits.com');
    expect(within(video()).queryByTitle(/Pitch video for/)).not.toBeInTheDocument();
    expect(within(video()).getByRole('link', { name: /Open on YouTube/ })).toHaveAttribute('href', 'https://example.com/pitch');
  });
});

describe('The written summary', () => {
  it('shows the challenge, then each section under its heading with its text', () => {
    setUp();
    const challenge = screen.getByRole('article', { name: 'Challenge' });
    expect(challenge).toHaveTextContent('Talent Without Barriers');
    const e = allEntries()['team-1-1'];
    for (const s of writes.round1Sections) {
      expect(screen.getByRole('article', { name: s.heading })).toHaveTextContent(e.sections[s.key].slice(0, 40));
    }
  });

  it('follows round1Sections order, not the order in the entry', () => {
    const reversed = writes.round1Sections.map((s, i, all) => ({ ...s, order: all.length - i }));
    setUp({ sections: reversed });
    const headings = screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'));
    expect(headings).toEqual(['Challenge', ...[...writes.round1Sections].reverse().map((s) => s.heading)]);
  });

  it('long text is shown in full, keeps its line breaks, and is never cut off', () => {
    const long = Array.from({ length: 5000 }, (_, i) => `word${i}${i % 100 === 99 ? '\n' : ''}`).join(' ');
    const e = allEntries();
    const key = writes.round1Sections[2].key;
    setUp({ entries: { ...e, 'team-1-1': { ...e['team-1-1'], sections: { ...e['team-1-1'].sections, [key]: long } } } });
    const card = screen.getByRole('article', { name: writes.round1Sections[2].heading });
    const text = card.querySelector('p')!;
    expect(text.textContent).toBe(long.trim());
    expect(text.textContent!.split("\n")).toHaveLength(50);
    expect(text.className).toContain('whitespace-pre-wrap');
    for (let el: HTMLElement | null = text; el && el !== document.body; el = el.parentElement) {
      expect(el.className).not.toMatch(/line-clamp|truncate|max-h-|overflow-hidden|overflow-y-(auto|scroll)/);
    }
  });

  it('judges never see college or team size', () => {
    const { view } = setUp();
    for (const p of writes.entriesPrivate) {
      expect(view.container.textContent).not.toContain(p.data.college);
    }
    expect(view.container.textContent).not.toMatch(/team size|college/i);
  });
});

describe('Teams, loading and missing entries', () => {
  it("changing teams shows that team's video and challenge, and asks for the open and next teams' entries", () => {
    const { watch } = setUp();
    expect(watch).toHaveBeenLastCalledWith(['team-1-1', 'team-1-2']);
    fireEvent.click(screen.getByRole('button', { name: /^#2 Team/ }));
    expect(screen.getByTitle('Pitch video for Team Example 2')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Challenge' })).toHaveTextContent('Healthy Communities, Smarter Access');
    expect(watch).toHaveBeenLastCalledWith(['team-1-2', 'team-1-3']);
  });

  it('while the entry loads, says so', () => {
    setUp({ entries: {} });
    expect(screen.getByText('Loading the pitch video and written summary…')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Pitch video' })).not.toBeInTheDocument();
  });

  it('a team with no entry says so, with the TAC inbox', () => {
    setUp({ entries: { ...allEntries(), 'team-1-1': null } });
    const note = screen.getByText(/^No pitch video or written summary for this team yet\./);
    expect(note).toHaveTextContent('No pitch video or written summary for this team yet. Contact the TAC team at TAC-PM@tidalits.com.');
    expect(within(note).getByRole('link', { name: 'TAC-PM@tidalits.com' })).toHaveAttribute('href', 'mailto:TAC-PM@tidalits.com');
  });
});

describe("Rounds that aren't PIN rounds stay as they are", () => {
  it('no Rubric band, no video, no summary; the Scorecard and full form remain', () => {
    const { view } = setUp({ pinRound: false });
    expect(screen.queryByRole('region', { name: 'Rubric' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Pitch video' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Written summary' })).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Scorecard' })).toBeInTheDocument();
    expect(view.container.querySelector('[data-layout]')).toBeNull();
    expect(view.container.firstElementChild!.className).toContain('max-w-xl');
  });
});
