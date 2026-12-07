import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readXlsx } from '../../scripts/xlsx';
import { buildXlsx, type FixtureSheet } from '../../scripts/xlsxWrite';
import { CHALLENGES, PRACTICE_SHEET_PATH, SAMPLE_VIDEO, TEAMS_HEADER, ehPracticeTabs } from '../../scripts/ehPracticeSheet';
import {
  EH_GROUP,
  EH_ROUND1_RUBRIC,
  EH_TITLE,
  MAX_TEAM_BYTES,
  checkVideos,
  ehCompetitionUpdate,
  ehUploadWrites,
  isEhSheet,
  oembedUrlFor,
  planEhUpload,
  videoProblem,
} from '../services/ehUpload';
import { planUpload } from '../services/bulkUpload';
import { youtubeId } from '../services/pitchVideo';
import { INITIAL_COMPETITION } from '../data/seedData';
import { bandIssues } from '../services/scoringBands';
import { rubricLimitsFor } from '../services/judgeScores';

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

describe("The upload sets the hackathon's names", () => {
  const plan = planEhUpload(practiceFile(), 1);
  // A competition still carrying last event's names.
  const before = {
    ...INITIAL_COMPETITION,
    name: 'Some Other Pitch Competition',
    rounds: INITIAL_COMPETITION.rounds.map((r) => ({ ...r, name: `${r.name} (old)` })),
  };
  const w = ehUploadWrites(before, plan);

  it('the competition is "Entrepreneurship Hackathon 2026-2027", whatever it was called before', () => {
    expect(EH_TITLE).toBe('Entrepreneurship Hackathon 2026-2027');
    expect(w.competition.name).toBe('Entrepreneurship Hackathon 2026-2027');
  });

  it('Round 1 is called "Round 1"', () => {
    expect(w.competition.rounds.find((r) => r.id === w.round1Id)!.name).toBe('Round 1');
  });

  it('Round 2 is "Round 2 - Top 10 Pitch and Demo", and keeps its categories', () => {
    const finale = (c: typeof before) => c.rounds.find((r) => r.roundType === 'finale')!;
    expect(finale(w.competition).name).toBe('Round 2 - Top 10 Pitch and Demo');
    expect(finale(w.competition).rubric.name).toBe('Top 10 Pitch and Demo Rubric (50 Points Total)');
    expect(finale(w.competition).rubric.criteria).toEqual(finale(before).rubric.criteria);
  });

  it('the header shows the Round 1 judging dates, without a "Round 1 judging:" label, and "Virtual"', () => {
    expect(w.competition.date).toBe('Wednesday, December 16, 2026 to Tuesday, January 5, 2027');
    expect(w.competition.location).toBe('Virtual');
  });

  // EH finale (Rounds 2 and 3): a second upload must not turn Round 3 into a
  // second "Round 2", and the old picked teams go with the old teams.
  it('with Rounds 2 and 3 set up, only Round 2 is renamed, and picked teams are emptied', () => {
    const r2 = before.rounds.find((r) => r.roundType === 'finale')!;
    const withR3 = {
      ...before,
      rounds: [
        ...before.rounds.map((r) => (r.id === r2.id ? { ...r, teamIds: ['old-team'] } : r)),
        { ...r2, id: 'round-3', name: 'Round 3 - Top 5', teamIds: ['old-team'] },
      ],
    };
    const out = ehUploadWrites(withR3, plan).competition;
    const finales = out.rounds.filter((r) => r.roundType === 'finale');
    expect(finales.map((r) => r.name)).toEqual(['Round 2 - Top 10 Pitch and Demo', 'Round 3 - Top 5']);
    expect(finales[1].rubric).toEqual(r2.rubric);
    expect(finales.map((r) => r.teamIds)).toEqual([[], []]);
    // Rounds without picked teams stay without them.
    expect(w.competition.rounds.every((r) => r.teamIds === undefined)).toBe(true);
  });
});

describe('What the upload script saves on the competition record', () => {
  const plan = planEhUpload(practiceFile(), 1);
  const w = ehUploadWrites({ ...INITIAL_COMPETITION, name: 'Old', date: 'Old date', location: 'Old place' }, plan);
  const saved = ehCompetitionUpdate(w);

  it('saves the title, date and place, not only rounds, teams and judges', () => {
    expect(saved['competition.name']).toBe(EH_TITLE);
    expect(saved['competition.date']).toBe(w.competition.date);
    expect(saved['competition.location']).toBe('Virtual');
    expect(saved['competition.rounds']).toBe(w.competition.rounds);
    expect(saved['competition.teams']).toBe(w.competition.teams);
    expect(saved['competition.judges']).toBe(w.competition.judges);
    expect(saved.round1Sections).toBe(w.round1Sections);
  });

  it("saves the rubric copy the database checks Round 1 scores against", () => {
    const round1 = w.competition.rounds.find((r) => r.id === w.round1Id)!;
    expect(saved[`rubricLimits.${w.round1Id}`]).toEqual(rubricLimitsFor(round1));
  });

  it('saves nothing else (the finale timer and PIN rounds are left alone)', () => {
    expect(Object.keys(saved).sort()).toEqual(
      [
        'competition.date',
        'competition.judges',
        'competition.location',
        'competition.name',
        'competition.rounds',
        'competition.teams',
        'round1Sections',
        `rubricLimits.${w.round1Id}`,
      ].sort()
    );
  });
});

describe('The EH Round 1 rubric (100 points)', () => {
  const plan = planEhUpload(practiceFile(), 1);
  const w = ehUploadWrites(INITIAL_COMPETITION, plan);
  const rubric = w.competition.rounds.find((r) => r.id === w.round1Id)!.rubric;

  it('Round 1 gets the five EH categories, 100 points in all', () => {
    expect(rubric).toBe(EH_ROUND1_RUBRIC);
    expect(rubric.name).toBe('EH Round 1 Rubric (100 Points Total)');
    expect(rubric.criteria.map((c) => [c.id, c.title, c.maxPoints])).toEqual([
      ['eh-impact', 'Impact & Feasibility', 25],
      ['eh-innovation', 'Innovation & Use of AI', 20],
      ['eh-venture', 'Venture Readiness & Sustainability', 15],
      ['eh-app', 'App Functionality', 15],
      ['eh-design', 'Design, Creativity & Presentation', 25],
    ]);
    expect(rubric.criteria.reduce((a, c) => a + c.maxPoints, 0)).toBe(100);
  });

  it('each category says what judges look for, word for word', () => {
    expect(rubric.criteria.map((c) => c.description)).toEqual([
      'Defines a clear Alabama challenge and who it affects. Explains measurable impact, practical application, and sustainability.',
      'Uses AI in an original way to solve a real problem, with clear safeguards for fairness, privacy, transparency, and accountability.',
      'Shows how the idea could be implemented, including partnerships, funding, and next steps.',
      'Clearly explains how the app would work, its core features, and the user experience. Includes visuals such as wireframes or mockups.',
      'Concept and visuals are clear and engaging. The team presents with confidence and professionalism.',
    ]);
  });

  it('every category has five point definitions that cover each score once', () => {
    for (const c of rubric.criteria) {
      expect(c.scaleAnchors!.map((b) => b.label)).toEqual(['Exceptional', 'Strong', 'Developing', 'Unclear', 'Not Addressed']);
      expect(bandIssues(c.scaleAnchors!, c.maxPoints)).toEqual([]);
    }
    const ranges = (max: number) => rubric.criteria.find((c) => c.maxPoints === max)!.scaleAnchors!.map((b) => b.range);
    expect(ranges(25)).toEqual(['21–25', '16–20', '11–15', '6–10', '1–5']);
    expect(ranges(20)).toEqual(['17–20', '13–16', '9–12', '5–8', '1–4']);
    expect(ranges(15)).toEqual(['13–15', '10–12', '7–9', '4–6', '1–3']);
  });

  it('the database can check it (8 categories or fewer)', () => {
    expect(rubricLimitsFor({ ...w.competition.rounds[0], rubric })!.max.slice(0, 5)).toEqual([25, 20, 15, 15, 25]);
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
      'Teams, row 2: "https://example.com/video" is not a link to a YouTube video. Use the link to one video.'
    );
    expect(problemsFor((t) => (t.Teams[1][11] = 'https://youtu.be/aqz-KE-bpKQ'))).toEqual([]);
  });

  // Tab 4 bonus: links that aren't a single YouTube video get a message the
  // student coordinator can pass on as it is.
  it('a playlist link', () => {
    const link = 'https://www.youtube.com/playlist?list=PLexample123';
    expect(problemsFor((t) => (t.Teams[1][11] = link))).toContain(`Teams, row 2: "${link}" is a playlist. Use the link to one video.`);
  });

  it('a channel link', () => {
    for (const link of [
      'https://www.youtube.com/@ExampleTeam',
      'https://www.youtube.com/channel/UCexample123',
      'https://www.youtube.com/c/ExampleTeam',
      'https://www.youtube.com/user/ExampleTeam',
    ]) {
      expect(problemsFor((t) => (t.Teams[1][11] = link))).toContain(
        `Teams, row 2: "${link}" is a YouTube channel. Use the link to one video.`
      );
    }
  });

  it('a link missing https:// at the start', () => {
    for (const link of ['www.youtube.com/watch?v=aqz-KE-bpKQ', 'youtube.com/watch?v=aqz-KE-bpKQ', 'youtu.be/aqz-KE-bpKQ']) {
      expect(problemsFor((t) => (t.Teams[1][11] = link))).toContain(
        `Teams, row 2: "${link}" is missing https:// at the start. Add it, or copy the link again from YouTube.`
      );
    }
  });

  it('accepted: youtu.be, Shorts, a timestamp, and a video opened from a playlist', () => {
    for (const link of [
      'https://youtu.be/aqz-KE-bpKQ',
      'https://www.youtube.com/shorts/aqz-KE-bpKQ',
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=30s',
      'https://youtu.be/aqz-KE-bpKQ?t=30',
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ&list=PLexample123',
    ]) {
      expect(problemsFor((t) => (t.Teams[1][11] = link))).toEqual([]);
    }
  });

  it('capitals behave the same in the upload and on the judge screen', () => {
    const links = [
      'HTTPS://WWW.YOUTUBE.COM/WATCH?V=aqz-KE-bpKQ',
      'https://www.YouTube.com/Watch?v=aqz-KE-bpKQ',
      'HTTPS://YOUTU.BE/aqz-KE-bpKQ',
      'https://www.youtube.com/SHORTS/aqz-KE-bpKQ',
      'https://www.youtube.com/PLAYLIST?list=PLexample123',
      'https://EXAMPLE.com/video',
    ];
    for (const link of links) {
      const uploadAccepts = problemsFor((t) => (t.Teams[1][11] = link)).length === 0;
      expect(uploadAccepts, link).toBe(youtubeId(link) !== null);
    }
    expect(problemsFor((t) => (t.Teams[1][11] = links[0]))).toEqual([]);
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

// Before Dec 16: YouTube is asked whether each team's video plays inside the
// app. These tests stand in for YouTube's answers; none calls YouTube.
describe("The video check: every team's video must play inside the app", () => {
  const teams = [
    { name: 'Team Example 1', youtubeUrl: SAMPLE_VIDEO },
    { name: 'Team Example 2', youtubeUrl: 'https://youtu.be/privateVid1' },
    { name: 'Team Example 3', youtubeUrl: 'https://youtu.be/deletedVid1' },
  ];
  // YouTube's answer for each video, by the team's link as typed in the sheet.
  const youtube = (answers: Record<string, number | 'offline'>) => async (url: string) => {
    const asked = new URL(url).searchParams.get('url')!;
    const link = Object.keys(answers).find((l) => oembedUrlFor(l) === url);
    expect(asked).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=/);
    const a = link ? answers[link] : undefined;
    if (a === 'offline') throw new Error('fetch failed');
    return a ?? 200;
  };

  it("asks YouTube's public oEmbed address about the one video, in YouTube's standard form", () => {
    const asked = `https://www.youtube.com/oembed?url=${encodeURIComponent(SAMPLE_VIDEO)}&format=json`;
    expect(oembedUrlFor(SAMPLE_VIDEO)).toBe(asked);
    for (const same of [
      'https://youtu.be/aqz-KE-bpKQ',
      'HTTPS://WWW.YOUTUBE.COM/WATCH?V=aqz-KE-bpKQ',
      'https://www.youtube.com/shorts/aqz-KE-bpKQ',
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=30s&list=PLexample123',
    ])
      expect(oembedUrlFor(same), same).toBe(asked);
  });

  it('what each answer means', () => {
    expect(videoProblem('Team Example 1', 200)).toBeNull();
    expect(videoProblem('Team Example 2', 401)).toBe(
      "Team Example 2: the video is private or can't be played inside the app. Ask the team to make it Public or Unlisted and allow embedding."
    );
    expect(videoProblem('Team Example 2', 403)).toMatch(/private or can't be played inside the app/);
    expect(videoProblem('Team Example 3', 404)).toBe(
      "Team Example 3: the video can't be found (deleted, or a wrong link). Ask the team for a working link."
    );
    expect(videoProblem('Team Example 3', 400)).toMatch(/can't be found/);
    expect(videoProblem('Team Example 1', 500)).toBe('unchecked');
    expect(videoProblem('Team Example 1', 429)).toBe('unchecked');
  });

  it('the practice sheet\'s sample video passes', async () => {
    const plan = planEhUpload(readXlsx(readFileSync(PRACTICE_SHEET_PATH)), 1);
    const seen: string[] = [];
    const r = await checkVideos(plan.teams, async (url) => {
      seen.push(url);
      return 200;
    });
    expect(r).toEqual({ problems: [], unchecked: [] });
    expect(seen).toHaveLength(plan.teams.length);
  });

  it('lists every problem, naming each team', async () => {
    const r = await checkVideos(teams, youtube({ 'https://youtu.be/privateVid1': 401, 'https://youtu.be/deletedVid1': 404 }));
    expect(r.problems).toEqual([
      "Team Example 2: the video is private or can't be played inside the app. Ask the team to make it Public or Unlisted and allow embedding.",
      "Team Example 3: the video can't be found (deleted, or a wrong link). Ask the team for a working link.",
    ]);
    expect(r.unchecked).toEqual([]);
  });

  it('no connection, or no clear answer, never passes: those teams are listed as unchecked', async () => {
    const r = await checkVideos(teams, youtube({ [SAMPLE_VIDEO]: 'offline', 'https://youtu.be/privateVid1': 503 }));
    expect(r.unchecked).toEqual(['Team Example 1', 'Team Example 2']);
  });
});
