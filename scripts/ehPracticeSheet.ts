// The EH Round 1 practice upload sheet (docs/eh-round1-data-design.md,
// "Teams and written sections"), laid out exactly like the real sheet: tabs
// Teams, Round 1 Judges and Challenges, with the real column headers.
// Made-up data only: Team Example 1 to 3, Judge A and Judge B, example.com
// emails, and a public sample video, never a real submission.
//
// npm run practice:sheet writes it to practice/eh-round1-practice-upload.xlsx.
import type { FixtureSheet } from './xlsxWrite';
import { EH_CHALLENGES } from '../src/services/ehUpload';

// Big Buck Bunny, the Blender Foundation's open short film, on its official
// YouTube channel. A public sample, never a real team's pitch.
export const SAMPLE_VIDEO = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

export const PRACTICE_SHEET_PATH = 'practice/eh-round1-practice-upload.xlsx';

export const TEAMS_HEADER = [
  'Team name',
  'College (export only, not shown to judges)',
  'Team size (export only)',
  'Challenge',
  'Challenge Summary',
  'Community or User Overview',
  'AI-Driven Solution',
  'Responsible and Ethical AI Use',
  'How the Venture Will Operate',
  'Community Value and Trust',
  'Sustainability and Local Impact',
  'YouTube link',
  'Check (auto)',
  'Notes (staff only, not uploaded)',
];

// The same three challenges as the app's hand entry (src/services/ehUpload.ts).
export const CHALLENGES = EH_CHALLENGES;

// The sheet's Check column is a formula; the download keeps its last value.
const check = (row: number) => ({ value: 'OK', formula: `IF(COUNTBLANK(A${row}:L${row})=0,"OK","Missing")` });

const team = (
  row: number,
  name: string,
  college: string,
  size: string,
  challenge: string,
  sections: string[],
  note: string
) => [name, college, size, challenge, ...sections, SAMPLE_VIDEO, check(row), note];

export const ehPracticeTabs = (): Record<string, FixtureSheet> => ({
  Teams: [
    [...TEAMS_HEADER],
    team(2, 'Team Example 1', 'Example College', '3', CHALLENGES[0], [
      'Practice text. Job seekers in a made-up town miss openings because listings are scattered.',
      'Practice text. Adults returning to work, and the training centres that help them.',
      'Practice text. A matching tool suggests openings from a short skills checklist.',
      'Practice text. People review every match, and no personal data is kept after 30 days.',
      'Practice text. A small team runs it with a partner training centre.',
      'Practice text. Users can see why each opening was suggested.',
      'Practice text. Fees from employers keep it running, and local hires are tracked.',
    ], 'Practice note: staff only, never uploaded.'),
    team(3, 'Team Example 2', 'Sample University', '4', CHALLENGES[1], [
      'Practice text. Patients in a made-up county wait weeks to book a clinic visit.',
      'Practice text. Families in rural areas and the clinics that serve them.',
      'Practice text. A booking helper suggests open times by text message.',
      'Practice text. Clinic staff confirm every booking; no medical records are read.',
      'Practice text. Two clinics try it first, then more join.',
      'Practice text. Patients choose whether to use it, and can switch it off.',
      'Practice text. Clinics pay a small monthly fee; missed visits are tracked.',
    ], ''),
    team(4, 'Team Example 3', 'Practice Community College', '5', CHALLENGES[2], [
      'Practice text. Small shops in a made-up city struggle to plan for new skills.',
      'Practice text. Shop owners and the students they could hire.',
      'Practice text. A planning tool suggests short courses from shop needs.',
      'Practice text. Suggestions are explained, and owners make every choice.',
      'Practice text. Students run it with help from a local college.',
      'Practice text. Shops see the same suggestions as the students.',
      'Practice text. The college hosts it, and course sign-ups are tracked.',
    ], ''),
  ],
  'Round 1 Judges': [
    ['Name', 'Email', 'PIN'],
    ['Judge A', 'judge.a@example.com', '0000'],
    ['Judge B', 'judge.b@example.com', '0001'],
  ],
  Challenges: CHALLENGES.map((c) => [c]),
});
