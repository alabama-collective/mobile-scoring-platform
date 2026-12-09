// EH Round 1 bulk upload (docs/eh-round1-data-design.md, "Teams and written
// sections"). Reads the EH sheet (tabs Teams, Round 1 Judges and Challenges)
// and works out exactly what to save. Plain functions with no database, so
// they can be tested; scripts/upload.ts does the saving.
//
// - EH Round 1 has no booths: every judge scores every team, in one group
//   named "Round 1", so no judge ever sees "Ask staff to assign you a booth".
// - The team count comes from the upload; it is never fixed in the code.
// - The written sections come from the Teams tab's column headers, in sheet
//   order, so adding, renaming or reordering one needs no code change.
// - "Check (auto)" and "Notes (staff only, not uploaded)" are never read.
// - Every problem is listed, and nothing is saved unless the sheet is clean.
import type { Competition, Criterion, Judge, Rubric, Team } from '../types';
import { columnKey, findTab, key, type Rows } from './bulkUpload';
import { rubricLimitsFor } from './judgeScores';
import { readYoutubeLink, youtubeId } from './pitchVideo';
import { defaultBands } from './scoringBands';

export const EH_GROUP = 'Round 1';
// The upload sets the competition's title and Round 1's name, so no screen
// keeps the previous event's names (the reset keeps them).
export const EH_TITLE = 'Entrepreneurship Hackathon 2026-2027';
export const EH_ROUND1_NAME = 'Round 1';
// The header's date and location lines (the competition's date and location).
export const EH_DATE = 'Friday, December 18, 2026 to Tuesday, January 5, 2027';
export const EH_LOCATION = 'Virtual';
// Round 2 keeps its categories; only the names change.
export const EH_ROUND2_NAME = 'Round 2 - Top 10 Pitch and Demo';
export const EH_ROUND2_RUBRIC_NAME = 'Top 10 Pitch and Demo Rubric';
// EH Pitch Finale (Jan 27): Round 3, and the 100-point rubric Rounds 2 and 3
// share with Round 1 ("Set up EH Rounds 2 and 3", storageService.setUpEhFinale).
export const EH_ROUND3_NAME = 'Round 3 - Top 5 Pitch Finale';
export const EH_FINALE_RUBRIC_NAME = 'EH Finale Rubric (100 Points Total)';

// The EH Round 1 rubric, 100 points. Each category's point definitions are
// the official five bands split evenly over its points (25: 21-25 ... 1-5);
// staff can reword them in Point Definitions.
const ehCriterion = (id: string, title: string, maxPoints: number, description: string): Criterion => ({
  id,
  title,
  description,
  maxPoints,
  scaleAnchors: defaultBands(maxPoints),
});
export const EH_ROUND1_RUBRIC: Rubric = {
  id: 'rubric-eh-round1',
  name: 'EH Round 1 Rubric (100 Points Total)',
  criteria: [
    ehCriterion('eh-impact', 'Impact & Feasibility', 25,
      'Defines a clear Alabama challenge and who it affects. Explains measurable impact, practical application, and sustainability.'),
    ehCriterion('eh-innovation', 'Innovation & Use of AI', 20,
      'Uses AI in an original way to solve a real problem, with clear safeguards for fairness, privacy, transparency, and accountability.'),
    ehCriterion('eh-venture', 'Venture Readiness & Sustainability', 15,
      'Shows how the idea could be implemented, including partnerships, funding, and next steps.'),
    ehCriterion('eh-app', 'App Functionality', 15,
      'Clearly explains how the app would work, its core features, and the user experience. Includes visuals such as wireframes or mockups.'),
    ehCriterion('eh-design', 'Design, Creativity & Presentation', 25,
      'Concept and visuals are clear and engaging. The team presents with confidence and professionalism.'),
  ],
};
export const MAX_TEAM_BYTES = 900 * 1024;

export interface Round1Section {
  key: string;
  heading: string;
  order: number;
}

export interface EhTeam {
  id: string;
  name: string;
  college: string;
  teamSize: number;
  challenge: string;
  youtubeUrl: string;
  sections: Record<string, string>;
}

export interface EhJudge {
  id: string;
  name: string;
  email?: string;
  pin: string;
}

export interface EhUploadPlan {
  teams: EhTeam[];
  judges: EhJudge[];
  sections: Round1Section[];
  challenges: string[];
  problems: string[];
  notes: string[];
}

// The EH sheet is the one with a Challenges tab.
export const isEhSheet = (book: Record<string, Rows>): boolean => !!findTab(book, 'Challenges');

// The Teams columns that are not written sections. Matched ignoring spacing,
// capitals and words in brackets, as the other upload does.
const KNOWN: Record<string, string[]> = {
  name: ['teamname', 'team'],
  college: ['college'],
  teamSize: ['teamsize'],
  challenge: ['challenge'],
  youtube: ['youtubelink', 'youtube', 'youtubeurl', 'videolink', 'video'],
  check: ['check'],
  notes: ['notes'],
};
const REQUIRED_TEAM_FIELDS: [string, string][] = [
  ['name', 'Team name'],
  ['college', 'College'],
  ['teamSize', 'Team size'],
  ['challenge', 'Challenge'],
  ['youtube', 'YouTube link'],
];
const NEVER_READ = ['check', 'notes'];

// "AI-Driven Solution" -> "ai-driven-solution".
export const sectionKey = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

// EH Round 1 hand entry (no upload): the three challenges and the seven
// written sections, exactly as on the EH sheet. The keys are the ones the
// upload makes from the same column headers, so either way gives the same
// entries.
export const EH_CHALLENGES = ['Talent Without Barriers', 'Healthy Communities, Smarter Access', 'Future-Ready Alabama'];
export const EH_SECTION_HEADINGS = [
  'Challenge Summary',
  'Community or User Overview',
  'AI-Driven Solution',
  'Responsible and Ethical AI Use',
  'How the Venture Will Operate',
  'Community Value and Trust',
  'Sustainability and Local Impact',
];
export const EH_ROUND1_SECTIONS: Round1Section[] = EH_SECTION_HEADINGS.map((heading, i) => ({
  key: sectionKey(heading),
  heading,
  order: i + 1,
}));

// "Set up Round 1 for hand entry": what the upload did to the competition
// record, without any teams or judges. The one team group "Round 1", the
// title, date line, place and Round 1's name, and the EH Round 1 rubric
// (only if Round 1 has another rubric, so edits to its point definitions
// stay). Every Round 1 team and judge joins the group, so every judge
// scores every team. Finale rounds and finale judges are not touched.
export const handEntrySetup = (comp: Competition): Competition => {
  const round1 = comp.rounds.find((r) => r.roundType === 'booth');
  if (!round1) return comp;
  return {
    ...comp,
    name: EH_TITLE,
    date: EH_DATE,
    location: EH_LOCATION,
    rounds: comp.rounds.map((r) =>
      r.id === round1.id
        ? {
            ...r,
            name: EH_ROUND1_NAME,
            ...(r.rubric.id === EH_ROUND1_RUBRIC.id ? {} : { rubric: EH_ROUND1_RUBRIC }),
            boothCategories: [EH_GROUP],
            boothDetails: {},
          }
        : r
    ),
    teams: comp.teams.map((t) => (t.boothCategory === EH_GROUP ? t : { ...t, boothCategory: EH_GROUP })),
    judges: comp.judges.map((j) => (j.roster === 'finale' || j.boothAssigned === EH_GROUP ? j : { ...j, boothAssigned: EH_GROUP })),
  };
};

// The button shows while anything above is missing, or there are no section
// headings yet.
export const handEntrySetupNeeded = (comp: Competition, sections: Round1Section[]): boolean =>
  !sections.length || JSON.stringify(handEntrySetup(comp)) !== JSON.stringify(comp);

// Why a link isn't one YouTube video, in words the student coordinator can
// pass on as they are. null: it plays on the judge screen (the same rule,
// youtubeId, so the two never disagree).
export const videoLinkProblem = (link: string): string | null => {
  if (youtubeId(link)) return null;
  const MISSING_HTTPS = 'is missing https:// at the start. Add it, or copy the link again from YouTube.';
  const ONE_VIDEO = 'Use the link to one video.';
  if (!/^[a-z]+:\/\//i.test(link.trim()) && youtubeId(`https://${link.trim()}`)) return MISSING_HTTPS;
  const read = readYoutubeLink(link);
  if (read && read.host === 'youtube.com') {
    if (read.first === 'playlist') return `is a playlist. ${ONE_VIDEO}`;
    if (read.first.startsWith('@') || ['channel', 'c', 'user'].includes(read.first)) return `is a YouTube channel. ${ONE_VIDEO}`;
  }
  return `is not a link to a YouTube video. ${ONE_VIDEO}`;
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

// A team's entry over 900 KB is refused, by the upload and by the Teams pencil
// alike (a Firestore record holds at most 1 MiB).
export const entryTooBig = (entry: { challenge: string; youtubeUrl: string; sections: Record<string, string> }): boolean =>
  bytes(entry) > MAX_TEAM_BYTES;

export const planEhUpload = (book: Record<string, Rows>, idStamp = Date.now()): EhUploadPlan => {
  const problems: string[] = [];
  const notes: string[] = [];

  // ---- Challenges: one per row (one per cell, never split on commas) ----
  const challenges: string[] = [];
  const challengeRows = findTab(book, 'Challenges');
  if (!challengeRows) problems.push('There is no "Challenges" tab in the file.');
  (challengeRows ?? []).forEach((cells, i) => {
    const c = (cells ?? []).map((x) => (x ?? '').trim()).find((x) => x !== '') ?? '';
    if (!c || ['challenge', 'challenges'].includes(columnKey(c))) return;
    if (challenges.some((x) => key(x) === key(c))) problems.push(`Challenges, row ${i + 1}: ${c} is on the tab twice.`);
    else challenges.push(c.replace(/\s+/g, ' '));
  });
  if (challengeRows && !challenges.length) problems.push('The Challenges tab has no challenges.');

  // ---- Teams: find the header row, then the sections from its headers ----
  const teams: EhTeam[] = [];
  const sections: Round1Section[] = [];
  const teamRows = findTab(book, 'Teams');
  if (!teamRows) problems.push('There is no "Teams" tab in the file.');
  let headerAt = -1;
  const at: Record<string, number> = {};
  const sectionCols: { col: number; section: Round1Section }[] = [];
  for (let h = 0; teamRows && h < Math.min(teamRows.length, 10); h++) {
    const headers = (teamRows[h] ?? []).map((x) => (x ?? '').trim());
    const found: Record<string, number> = {};
    headers.forEach((text, i) => {
      const field = Object.keys(KNOWN).find((f) => KNOWN[f].includes(columnKey(text)));
      if (field && !(field in found)) found[field] = i;
    });
    if (REQUIRED_TEAM_FIELDS.every(([f]) => f in found)) {
      headerAt = h;
      Object.assign(at, found);
      headers.forEach((text, i) => {
        if (!text || Object.values(found).includes(i)) return;
        const k = sectionKey(text);
        if (!k) problems.push(`Teams, column ${colName(i)}: the header "${text}" has no letters or numbers.`);
        else if (sectionCols.some((s) => s.section.key === k))
          problems.push(`Teams, column ${colName(i)}: "${text}" is the same section as another column.`);
        else sectionCols.push({ col: i, section: { key: k, heading: text.replace(/\s+/g, ' '), order: sectionCols.length + 1 } });
      });
      break;
    }
  }
  if (teamRows && headerAt < 0)
    problems.push(
      `The "Teams" tab needs a header row with these columns: ${REQUIRED_TEAM_FIELDS.map(([, l]) => `"${l}"`).join(', ')}.`
    );
  sections.push(...sectionCols.map((s) => s.section));
  if (headerAt >= 0 && !sections.length) problems.push('The Teams tab has no written section columns.');

  if (teamRows && headerAt >= 0) {
    const header = teamRows[headerAt] ?? [];
    const readCols = [...Object.entries(at).filter(([f]) => !NEVER_READ.includes(f)).map(([, i]) => i), ...sectionCols.map((s) => s.col)];
    const names = new Map<string, number>();
    teamRows.slice(headerAt + 1).forEach((cells, i) => {
      const row = headerAt + i + 2;
      const get = (col: number | undefined) => (col === undefined ? '' : (cells?.[col] ?? '').trim());
      // A row with nothing in the columns that are read is not a team.
      if (readCols.every((c) => get(c) === '')) return;
      // Text in a column with no header would be lost.
      (cells ?? []).forEach((v, c) => {
        if ((v ?? '').trim() && !(header[c] ?? '').trim()) problems.push(`Teams, row ${row}, column ${colName(c)}: there is text but no header.`);
      });
      const place = `Teams, row ${row}`;
      const name = get(at.name).replace(/\s+/g, ' ');
      if (!name) problems.push(`${place}: the team name is empty.`);
      else if (names.has(key(name))) problems.push(`${place}: ${name} is also on row ${names.get(key(name))}.`);
      else names.set(key(name), row);

      const college = get(at.college);
      if (!college) problems.push(`${place}: the college is empty.`);
      const sizeText = get(at.teamSize);
      const teamSize = Number(sizeText);
      if (!/^\d+$/.test(sizeText) || teamSize < 1) problems.push(`${place}: the team size is "${sizeText}". Use a whole number, such as 4.`);

      const typed = get(at.challenge);
      const challenge = challenges.find((c) => key(c) === key(typed));
      if (!typed) problems.push(`${place}: the challenge is empty.`);
      else if (!challenge && challenges.length) problems.push(`${place}: "${typed}" is not on the Challenges tab.`);

      const youtubeUrl = get(at.youtube);
      if (!youtubeUrl) problems.push(`${place}: the YouTube link is empty.`);
      else {
        const linkProblem = videoLinkProblem(youtubeUrl);
        if (linkProblem) problems.push(`${place}: "${youtubeUrl}" ${linkProblem}`);
      }

      const text: Record<string, string> = {};
      for (const s of sectionCols) {
        text[s.section.key] = get(s.col);
        if (!text[s.section.key] && name) notes.push(`${name} has no text for "${s.section.heading}".`);
      }
      const entry = { challenge: challenge ?? typed, youtubeUrl, sections: text };
      if (entryTooBig(entry))
        problems.push(`${place}: ${name || 'this team'} has too much text (over 900 KB). Shorten the sections.`);

      teams.push({ id: `team-${idStamp}-${teams.length + 1}`, name, college, teamSize, ...entry });
    });
    if (!teams.length) problems.push('The Teams tab has no teams.');
  }
  for (const c of challenges) if (teams.length && !teams.some((t) => t.challenge === c)) notes.push(`No team has the challenge ${c}.`);

  // ---- Round 1 judges: name, email and PIN (kept as text) ----
  const judges: EhJudge[] = [];
  const judgeRows = findTab(book, 'Round 1 Judges');
  if (!judgeRows) problems.push('There is no "Round 1 Judges" tab in the file.');
  const J: Record<string, string[]> = { name: ['name', 'judgename', 'judge'], email: ['email', 'emailaddress'], pin: ['pin'] };
  let jHeader = -1;
  const jAt: Record<string, number> = {};
  for (let h = 0; judgeRows && h < Math.min(judgeRows.length, 10); h++) {
    const headers = (judgeRows[h] ?? []).map((x) => columnKey(x ?? ''));
    const found: Record<string, number> = {};
    for (const f of Object.keys(J)) {
      const i = headers.findIndex((x) => J[f].includes(x));
      if (i >= 0) found[f] = i;
    }
    if ('name' in found && 'pin' in found) {
      jHeader = h;
      Object.assign(jAt, found);
      break;
    }
  }
  if (judgeRows && jHeader < 0) problems.push('The "Round 1 Judges" tab needs a header row with these columns: "Name", "PIN".');
  if (judgeRows && jHeader >= 0) {
    const names = new Map<string, number>();
    judgeRows.slice(jHeader + 1).forEach((cells, i) => {
      const row = jHeader + i + 2;
      const get = (f: string) => (f in jAt ? (cells?.[jAt[f]] ?? '').trim() : '');
      if (!get('name') && !get('email') && !get('pin')) return;
      const place = `Round 1 Judges, row ${row}`;
      const name = get('name').replace(/\s+/g, ' ');
      if (!name) problems.push(`${place}: the judge name is empty.`);
      else if (names.has(key(name))) problems.push(`${place}: ${name} is also on row ${names.get(key(name))}.`);
      else names.set(key(name), row);
      const email = get('email');
      if (email && !EMAIL.test(email)) problems.push(`${place}: "${email}" is not an email address.`);
      const pin = get('pin');
      if (!/^\d{4}$/.test(pin)) {
        problems.push(
          /^\d{1,3}$/.test(pin)
            ? `${place}: the PIN is "${pin}". The sheet may have turned a PIN like 0000 into a number: format the PIN column as Plain text and type it again.`
            : `${place}: the PIN is "${pin}". Use exactly 4 digits.`
        );
      }
      judges.push({ id: `judge-${idStamp}-${judges.length + 1}`, name, ...(email ? { email } : {}), pin });
    });
    if (!judges.length) problems.push('The Round 1 Judges tab has no judges.');
  }

  return { teams, judges, sections, challenges, problems, notes };
};

// ---- Checking each team's video before upload -------------------------------
// The sheet check only sees a link's shape. A real-looking YouTube link can
// still be private, deleted, wrong, or have embedding turned off, and then
// judges see YouTube's own error inside the player on Dec 18. The upload asks
// YouTube's public oEmbed address (free, no key) about every link first.

export const OEMBED_URL = 'https://www.youtube.com/oembed';
// Asks about the one video in YouTube's standard form, so capitals, youtu.be,
// Shorts or a timestamp in the sheet's link can't change the answer.
export const oembedUrlFor = (link: string): string => {
  const watch = `https://www.youtube.com/watch?v=${youtubeId(link) ?? ''}`;
  return `${OEMBED_URL}?url=${encodeURIComponent(watch)}&format=json`;
};

// What YouTube's answer means for one team. null: it plays inside the app.
// 'unchecked': YouTube didn't give a clear answer (busy or down), so the check
// can't pass.
export const videoProblem = (teamName: string, status: number): string | null | 'unchecked' => {
  if (status === 200) return null;
  if (status === 401 || status === 403)
    return `${teamName}: the video is private or can't be played inside the app. Ask the team to make it Public or Unlisted and allow embedding.`;
  if (status === 404 || status === 400)
    return `${teamName}: the video can't be found (deleted, or a wrong link). Ask the team for a working link.`;
  return 'unchecked';
};

// Asks about every team's video, one by one. get returns the answer's status
// code and throws when there is no connection. unchecked: at least one video
// couldn't be checked, so the upload must stop rather than pass by mistake.
export const checkVideos = async (
  teams: Pick<EhTeam, 'name' | 'youtubeUrl'>[],
  get: (url: string) => Promise<number>
): Promise<{ problems: string[]; unchecked: string[] }> => {
  const problems: string[] = [];
  const unchecked: string[] = [];
  for (const t of teams) {
    let result: string | null | 'unchecked';
    try {
      result = videoProblem(t.name, await get(oembedUrlFor(t.youtubeUrl)));
    } catch {
      result = 'unchecked';
    }
    if (result === 'unchecked') unchecked.push(t.name);
    else if (result) problems.push(result);
  }
  return { problems, unchecked };
};

// ---- What the upload saves --------------------------------------------------

export interface EhUploadWrites {
  // The competition record: teams (id and name only: judges can read it),
  // Round 1 judges (no emails), and the one group "Round 1".
  competition: Competition;
  round1Id: string;
  round1Sections: Round1Section[];
  // entries/{teamId}: staff and PIN-signed-in judges can read it.
  entries: { id: string; data: { challenge: string; youtubeUrl: string; sections: Record<string, string> } }[];
  // entriesPrivate/{teamId}: staff only; the export reads it.
  entriesPrivate: { id: string; data: { college: string; teamSize: number } }[];
  // rounds/{round1Id}/judges/{judgeId}: the PIN and "on the Round 1 list".
  judgeRecords: { id: string; data: { pin: string; name: string } }[];
  // Staff-only contacts.
  emails: Record<string, string>;
}

export const ehUploadWrites = (comp: Competition, plan: EhUploadPlan): EhUploadWrites => {
  const round1 = comp.rounds.find((r) => r.roundType === 'booth');
  if (!round1) throw new Error('The competition has no Round 1.');
  const firstFinaleId = comp.rounds.find((r) => r.roundType === 'finale')?.id;
  const teams: Team[] = plan.teams.map((t) => ({ id: t.id, name: t.name, boothCategory: EH_GROUP, bonusPoints: 0 }));
  const judges: Judge[] = plan.judges.map((j) => ({ id: j.id, name: j.name, boothAssigned: EH_GROUP }));
  return {
    competition: {
      ...comp,
      name: EH_TITLE,
      date: EH_DATE,
      location: EH_LOCATION,
      rounds: comp.rounds.map((r) => {
        if (r.id === round1.id) {
          return { ...r, name: EH_ROUND1_NAME, rubric: EH_ROUND1_RUBRIC, boothCategories: [EH_GROUP], boothDetails: {} };
        }
        // The new teams replace the old: teams picked for a finale round go too.
        const picked = r.teamIds ? { teamIds: [] } : {};
        // Only the first finale round is Round 2; an EH Round 3 keeps its name.
        if (r.id === firstFinaleId) {
          const points = r.rubric.criteria.reduce((a, c) => a + c.maxPoints, 0);
          return { ...r, ...picked, name: EH_ROUND2_NAME, rubric: { ...r.rubric, name: `${EH_ROUND2_RUBRIC_NAME} (${points} Points Total)` } };
        }
        return r.roundType === 'finale' ? { ...r, ...picked } : r;
      }),
      teams,
      judges: [...comp.judges.filter((j) => j.roster === 'finale'), ...judges],
    },
    round1Id: round1.id,
    round1Sections: plan.sections,
    entries: plan.teams.map((t) => ({ id: t.id, data: { challenge: t.challenge, youtubeUrl: t.youtubeUrl, sections: t.sections } })),
    entriesPrivate: plan.teams.map((t) => ({ id: t.id, data: { college: t.college, teamSize: t.teamSize } })),
    judgeRecords: plan.judges.map((j) => ({ id: j.id, data: { pin: j.pin, name: j.name } })),
    emails: Object.fromEntries(plan.judges.flatMap((j) => (j.email ? [[j.id, j.email]] : []))),
  };
};

// Exactly the fields scripts/upload.ts updates on the competition record.
// Everything else there (the finale timer, PIN rounds, other rounds' rubric
// copies) is left alone. The rubric copy is what the database checks every
// Round 1 score against, so it must match the new rubric.
export const ehCompetitionUpdate = (w: EhUploadWrites): Record<string, unknown> => {
  const round1 = w.competition.rounds.find((r) => r.id === w.round1Id)!;
  return {
    'competition.name': w.competition.name,
    'competition.date': w.competition.date,
    'competition.location': w.competition.location,
    'competition.rounds': w.competition.rounds,
    'competition.teams': w.competition.teams,
    'competition.judges': w.competition.judges,
    round1Sections: w.round1Sections,
    [`rubricLimits.${w.round1Id}`]: rubricLimitsFor(round1),
  };
};
