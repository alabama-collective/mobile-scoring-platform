import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readXlsx } from '../../scripts/xlsx';
import { buildXlsx, type FixtureSheet } from '../../scripts/xlsxWrite';
import { CHALLENGES, PRACTICE_SHEET_PATH, SAMPLE_VIDEO, TEAMS_HEADER, ehPracticeTabs } from '../../scripts/ehPracticeSheet';
import { EH_GROUP, MAX_TEAM_BYTES, ehUploadWrites, isEhSheet, planEhUpload } from '../services/ehUpload';
import { planUpload } from '../services/bulkUpload';
import { INITIAL_COMPETITION } from '../data/seedData';

// EH Round 1 practice sheet and bulk upload (docs/eh-round1-data-design.md,
// "Teams and written sections"). Made-up data only: Team Example 1 to 3,
// Judge A (0000) and Judge B (0001), example.com emails, a public sample video.

const practiceFile = () => readXlsx(readFileSync(PRACTICE_SHEET_PATH));
// A changed copy of the practice tabs, read back through the real reader.
const changed = (edit: (tabs: Record<string, FixtureSheet>) => void) => {
  const tabs = ehPracticeTabs();
  edit(tabs);
  return planEhUpload(readXlsx(buildXlsx(tabs)), 1);
};
const SECTION_HEADINGS = TEAMS_HEADER.slice(4, 11);

describe('The practice sheet (practice/eh-round1-practice-upload.xlsx)', () => {
  it('is up to date with scripts/ehPracticeSheet.ts (npm run practice:sheet)', () => {
    expect(practiceFile()).toEqual(readXlsx(buildXlsx(ehPracticeTabs())));
  });

  it('has the real sheet’s tabs and Teams headers, in order', () => {
    const book = practiceFile();
    expect(Object.keys(book)).toEqual(['Teams', 'Round 1 Judges', 'Challenges']);
    expect(book.Teams[0]).toEqual(TEAMS_HEADER);
    expect(book['Round 1 Judges'][0]).toEqual(['Name', 'Email', 'PIN']);
    expect(book.Challenges.map((r) => r[0])).toEqual(CHALLENGES);
  });

  it('is made-up data only: Team Example 1 to 3, Judges A and B, example.com, the sample video', () => {
    const book = practiceFile();
    expect(book.Teams.slice(1).map((r) => r[0])).toEqual(['Team Example 1', 'Team Example 2', 'Team Example 3']);
    expect(book.Teams.slice(1).every((r) => r[11] === SAMPLE_VIDEO)).toBe(true);
    expect(book['Round 1 Judges'].slice(1)).toEqual([
      ['Judge A', 'judge.a@example.com', '0000'],
      ['Judge B', 'judge.b@example.com', '0001'],
    ]);
  });
});

describe('Reading the practice sheet', () => {
  const plan = planEhUpload(practiceFile(), 1);

  it('is picked as the EH Round 1 sheet; the pitch-day sheet is not', () => {
    expect(isEhSheet(practiceFile())).toBe(true);
    expect(isEhSheet({ Booths: [], Teams: [], 'Round 1 Judges': [] })).toBe(false);
  });

  it('passes the check, with the team count from the upload', () => {
    expect(plan.problems).toEqual([]);
    expect(plan.notes).toEqual([]);
    expect(plan.teams.map((t) => t.name)).toEqual(['Team Example 1', 'Team Example 2', 'Team Example 3']);
  });

  it('builds the 7 sections from the column headers, in sheet order', () => {
    expect(plan.sections).toEqual(SECTION_HEADINGS.map((heading, i) => ({ heading, order: i + 1, key: expect.any(String) })));
    expect(plan.sections.map((s) => s.key)).toEqual([
      'challenge-summary',
      'community-or-user-overview',
      'ai-driven-solution',
      'responsible-and-ethical-ai-use',
      'how-the-venture-will-operate',
      'community-value-and-trust',
      'sustainability-and-local-impact',
    ]);
    expect(Object.keys(plan.teams[0].sections)).toEqual(plan.sections.map((s) => s.key));
  });

  it('reads each challenge whole, including the one with a comma', () => {
    expect(plan.challenges).toEqual(CHALLENGES);
    expect(plan.teams.map((t) => t.challenge)).toEqual(CHALLENGES);
  });

  it('keeps PINs as text, with their leading zeros', () => {
    expect(plan.judges.map((j) => [j.name, j.pin, j.email])).toEqual([
      ['Judge A', '0000', 'judge.a@example.com'],
      ['Judge B', '0001', 'judge.b@example.com'],
    ]);
  });

  it('never reads Check or Notes', () => {
    const all = JSON.stringify(plan);
    expect(all).not.toMatch(/Practice note/);
    expect(all).not.toMatch(/COUNTBLANK/);
    expect(plan.sections.map((s) => s.heading).join()).not.toMatch(/Check|Notes/);
  });
});

describe('What the upload saves', () => {
  const plan = planEhUpload(practiceFile(), 1);
  const w = ehUploadWrites(INITIAL_COMPETITION, plan);

  it('the competition record: team ids and names only, every judge and team in one group "Round 1"', () => {
    expect(w.competition.teams).toEqual(
      plan.teams.map((t) => ({ id: t.id, name: t.name, boothCategory: EH_GROUP, bonusPoints: 0 }))
    );
    // Judges can read the competition record: no college, size, email or PIN.
    const r1 = JSON.stringify([w.competition.teams, w.competition.judges.filter((j) => j.roster !== 'finale')]);
    expect(r1).not.toMatch(/college|teamSize|email|pin|Example College|Sample University|judge\.a@|0000/i);
    const round1 = w.competition.rounds.find((r) => r.id === w.round1Id)!;
    expect(round1.roundType).toBe('booth');
    expect(round1.boothCategories).toEqual([EH_GROUP]);
    const r1Judges = w.competition.judges.filter((j) => j.roster !== 'finale');
    expect(r1Judges.map((j) => [j.name, j.boothAssigned])).toEqual([
      ['Judge A', EH_GROUP],
      ['Judge B', EH_GROUP],
    ]);
  });

  it('keeps the finale judges already in the app', () => {
    const finale = INITIAL_COMPETITION.judges.filter((j) => j.roster === 'finale');
    expect(w.competition.judges.filter((j) => j.roster === 'finale')).toEqual(finale);
  });

  it('entries hold challenge, link and sections; entriesPrivate hold college and size', () => {
    expect(w.entries[0]).toEqual({
      id: plan.teams[0].id,
      data: { challenge: CHALLENGES[0], youtubeUrl: SAMPLE_VIDEO, sections: plan.teams[0].sections },
    });
    expect(w.entriesPrivate.map((e) => e.data)).toEqual([
      { college: 'Example College', teamSize: 3 },
      { college: 'Sample University', teamSize: 4 },
      { college: 'Practice Community College', teamSize: 5 },
    ]);
    expect(JSON.stringify(w.entries)).not.toMatch(/College|University|teamSize/);
  });

  it('the Round 1 list gets PIN and name; emails go to the staff-only contacts', () => {
    expect(w.judgeRecords.map((j) => j.data)).toEqual([
      { pin: '0000', name: 'Judge A' },
      { pin: '0001', name: 'Judge B' },
    ]);
    expect(Object.values(w.emails)).toEqual(['judge.a@example.com', 'judge.b@example.com']);
    expect(w.round1Sections).toEqual(plan.sections);
  });
});

describe('The sheet decides the sections (no code change)', () => {
  it('a renamed, added or moved column changes round1Sections to match', () => {
    const plan = changed((t) => {
      t.Teams = t.Teams.map((r) => {
        const row = [...r];
        row[4] = r === t.Teams[0] ? 'Problem Statement' : row[4]; // rename
        row.splice(11, 0, r === t.Teams[0] ? 'Budget' : 'Practice budget text.'); // add before YouTube link
        [row[5], row[6]] = [row[6], row[5]]; // swap two
        return row;
      });
    });
    expect(plan.problems).toEqual([]);
    expect(plan.sections.map((s) => s.heading)).toEqual([
      'Problem Statement',
      'AI-Driven Solution',
      'Community or User Overview',
      'Responsible and Ethical AI Use',
      'How the Venture Will Operate',
      'Community Value and Trust',
      'Sustainability and Local Impact',
      'Budget',
    ]);
    expect(plan.teams[0].sections.budget).toBe('Practice budget text.');
  });
});

describe('The check: every problem listed, nothing saved unless clean', () => {
  const problemsFor = (edit: (tabs: Record<string, FixtureSheet>) => void) => changed(edit).problems;

  it('a missing tab', () => {
    expect(problemsFor((t) => delete t.Challenges)).toContain('There is no "Challenges" tab in the file.');
    expect(problemsFor((t) => delete t['Round 1 Judges'])).toContain('There is no "Round 1 Judges" tab in the file.');
    expect(problemsFor((t) => delete t.Teams)).toContain('There is no "Teams" tab in the file.');
  });

  it('a missing required column', () => {
    expect(problemsFor((t) => (t.Teams = t.Teams.map((r) => r.filter((_, i) => i !== 11))))).toEqual([
      'The "Teams" tab needs a header row with these columns: "Team name", "College", "Team size", "Challenge", "YouTube link".',
    ]);
  });

  it('an empty or repeated team name', () => {
    expect(problemsFor((t) => (t.Teams[2][0] = ''))).toContain('Teams, row 3: the team name is empty.');
    expect(problemsFor((t) => (t.Teams[3][0] = 'team example 1'))).toContain('Teams, row 4: team example 1 is also on row 2.');
  });

  it('a challenge not on the Challenges tab', () => {
    expect(problemsFor((t) => (t.Teams[2][3] = 'Healthy Communities'))).toContain(
      'Teams, row 3: "Healthy Communities" is not on the Challenges tab.'
    );
  });

  it('an empty or non-YouTube link', () => {
    expect(problemsFor((t) => (t.Teams[1][11] = ''))).toContain('Teams, row 2: the YouTube link is empty.');
    expect(problemsFor((t) => (t.Teams[1][11] = 'https://example.com/video'))).toContain(
      'Teams, row 2: "https://example.com/video" is not a YouTube link.'
    );
    expect(problemsFor((t) => (t.Teams[1][11] = 'https://youtu.be/aqz-KE-bpKQ'))).toEqual([]);
  });

  it('a team size that is not a whole number, and an empty college', () => {
    expect(problemsFor((t) => (t.Teams[1][2] = 'four'))).toContain(
      'Teams, row 2: the team size is "four". Use a whole number, such as 4.'
    );
    expect(problemsFor((t) => (t.Teams[1][1] = ''))).toContain('Teams, row 2: the college is empty.');
  });

  it('text in a column with no header, and two headers that are the same section', () => {
    expect(problemsFor((t) => (t.Teams[1][14] = 'stray text'))).toContain(
      'Teams, row 2, column O: there is text but no header.'
    );
    expect(problemsFor((t) => (t.Teams[0][5] = 'Challenge summary!'))).toContain(
      'Teams, column F: "Challenge summary!" is the same section as another column.'
    );
  });

  it('a team over 900 KB', () => {
    const big = 'x'.repeat(MAX_TEAM_BYTES);
    expect(problemsFor((t) => (t.Teams[1][4] = big))).toContain(
      'Teams, row 2: Team Example 1 has too much text (over 900 KB). Shorten the sections.'
    );
  });

  it('an empty or repeated judge name, and a bad email', () => {
    expect(problemsFor((t) => (t['Round 1 Judges'][2][0] = 'Judge A'))).toContain(
      'Round 1 Judges, row 3: Judge A is also on row 2.'
    );
    expect(problemsFor((t) => (t['Round 1 Judges'][1][0] = ''))).toContain('Round 1 Judges, row 2: the judge name is empty.');
    expect(problemsFor((t) => (t['Round 1 Judges'][1][1] = 'judge.a'))).toContain(
      'Round 1 Judges, row 2: "judge.a" is not an email address.'
    );
  });

  it('a PIN that lost its leading zeros says to format the column as Plain text', () => {
    expect(problemsFor((t) => (t['Round 1 Judges'][1][2] = '0'))).toContain(
      'Round 1 Judges, row 2: the PIN is "0". The sheet may have turned a PIN like 0000 into a number: format the PIN column as Plain text and type it again.'
    );
    expect(problemsFor((t) => (t['Round 1 Judges'][1][2] = '12345'))).toContain(
      'Round 1 Judges, row 2: the PIN is "12345". Use exactly 4 digits.'
    );
  });

  it('lists every problem at once', () => {
    const problems = problemsFor((t) => {
      t.Teams[1][3] = 'Not a challenge';
      t['Round 1 Judges'][2][2] = '1';
    });
    expect(problems).toHaveLength(2);
  });

  it('notes that do not stop the upload: an empty section, and a challenge no team uses', () => {
    const plan = changed((t) => {
      t.Teams[1][5] = '';
      t.Teams[3][3] = CHALLENGES[0];
    });
    expect(plan.problems).toEqual([]);
    expect(plan.notes).toEqual([
      'Team Example 1 has no text for "Community or User Overview".',
      'No team has the challenge Future-Ready Alabama.',
    ]);
  });
});

describe('The pitch-day sheet still goes through the old upload', () => {
  it('a sheet without a Challenges tab is read by planUpload, as before', () => {
    const book = { Booths: [['Booth name', 'Track', 'Category']], Teams: [['Team name']], 'Round 1 Judges': [['Judge name']] };
    expect(isEhSheet(book)).toBe(false);
    expect(planUpload(book).problems.length).toBeGreaterThan(0);
  });
});
