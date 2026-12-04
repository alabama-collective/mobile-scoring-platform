// Load booths, teams and Round 1 judges from the bulk upload sheet, for TAC
// staff (no developer needed). Steph, Oct 26.
//
// EH Round 1 (docs/eh-round1-data-design.md): a sheet with a Challenges tab is
// the EH sheet (tabs Teams, Round 1 Judges, Challenges). It loads the teams'
// written sections into entries, college and team size into entriesPrivate
// (staff only), the section list into round1Sections, and the judges and
// their PINs into the Round 1 list. EH Round 1 has no booths: every judge
// scores every team, in one group named "Round 1". Check (auto) and Notes are
// never uploaded. Practice file: practice/eh-round1-practice-upload.xlsx.
//
//   npm run competition:upload -- --check --file "<the .xlsx file>"   (only checks)
//   npm run competition:upload -- --file "<the .xlsx file>"
//
// The sheet is the Google Sheet downloaded with File, Download, Microsoft
// Excel (.xlsx). It is checked first, and every problem is listed. For the EH
// sheet, YouTube is also asked whether each team's video plays inside the app
// (needs an internet connection). Nothing is uploaded unless the whole sheet
// is clean, and only into an empty
// competition (run the reset first). Finale judges, floor support viewers,
// rubrics and the Give Classic region are not touched.
//
// Asks for the staff passcode each time and never saves it. Add --emulator to
// practise against the test database on this computer.
// Step-by-step instructions: docs/SCORES_EXPORT_AND_CLEAR.md
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  setLogLevel,
  updateDoc,
  writeBatch,
  type DocumentReference,
  type Firestore,
} from 'firebase/firestore';
import { COMPETITION_DOC_ID, STAFF_EMAIL, firebaseConfig } from '../src/config/firebase';
import { applyUpload, planUpload } from '../src/services/bulkUpload';
import { EH_ROUND1_RUBRIC, checkVideos, ehCompetitionUpdate, ehUploadWrites, isEhSheet, planEhUpload } from '../src/services/ehUpload';
import { boothList, isFinaleJudge } from '../src/services/booths';
import type { Competition } from '../src/types';
import { readXlsx } from './xlsx';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const fail = (message: string): never => {
  console.error(`\nStopped: ${message}\n`);
  process.exit(1);
};

// ---- Ask questions in the terminal (same as scripts/scores.ts) -------------

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
const pending: string[] = [];
const waiting: ((line: string) => void)[] = [];
rl.on('line', (line) => (waiting.length ? waiting.shift()!(line) : pending.push(line)));
let hideTyping = false;
(rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
  if (!hideTyping) process.stdout.write(s); // show nothing while the passcode is typed
};

const ask = async (question: string, hidden = false): Promise<string> => {
  process.stdout.write(question);
  hideTyping = hidden;
  const line = pending.length ? pending.shift()! : await new Promise<string>((done) => waiting.push(done));
  hideTyping = false;
  if (hidden) process.stdout.write('\n');
  return line.trim();
};

// ---- Main ------------------------------------------------------------------

const main = async () => {
  const emulator = flag('--emulator');
  const checkOnly = flag('--check');
  const fileArg = option('--file');
  if (!fileArg) fail('say which sheet to upload: type --file and a space, then drag the .xlsx file into this window.');
  const file = resolve(fileArg!);
  if (!existsSync(file)) fail(`there is no file at ${file}`);
  if (!file.toLowerCase().endsWith('.xlsx'))
    fail('that is not an .xlsx file. In the Google Sheet, use File, Download, Microsoft Excel (.xlsx).');

  console.log(`\nUpload booths, teams and judges${emulator ? ' (TEST DATABASE on this computer)' : ''}`);
  console.log(`Sheet: ${basename(file)}`);

  // ---- 1. Check the sheet. No passcode needed. ----
  let book;
  try {
    book = readXlsx(readFileSync(file));
  } catch {
    fail('could not read that file. In the Google Sheet, use File, Download, Microsoft Excel (.xlsx), and try again.');
  }
  if (isEhSheet(book!)) return uploadEh(book!, { emulator, checkOnly });
  const plan = planUpload(book!);
  if (plan.problems.length) {
    console.log(`\nFound ${plan.problems.length} problem(s):`);
    plan.problems.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
    console.log('\nFix them in the Google Sheet, download it again as .xlsx, and run this again.');
    fail('the sheet has problems. Nothing was uploaded.');
  }
  if (plan.notes.length) {
    console.log('\nWorth a look (these do not stop the upload):');
    plan.notes.forEach((n) => console.log(`  - ${n}`));
  }
  console.log(`\nThe sheet has no problems: ${plan.booths.length} booths, ${plan.teams.length} teams and ${plan.judges.length} Round 1 judges.`);
  if (checkOnly) {
    console.log('Nothing was uploaded, because you used --check. Run it again without --check to upload.');
    return;
  }

  // ---- 2. Sign in and look at the competition. ----
  const config = emulator ? { ...firebaseConfig, apiKey: 'demo-key', projectId: 'demo-tac-scoring' } : firebaseConfig;
  if (!config.projectId) fail('the Firebase settings are not in src/config/firebase.ts yet.');
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  setLogLevel('error');
  if (emulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  const passcode = await ask('\nStaff passcode: ', true);
  try {
    await signInWithEmailAndPassword(auth, STAFF_EMAIL, passcode);
  } catch {
    fail('that passcode is not right, or there is no internet connection.');
  }

  try {
    const compRef = doc(db, 'competitions', COMPETITION_DOC_ID);
    const snap = await getDoc(compRef);
    if (!snap.exists()) fail('there is no competition in the database yet.');
    const comp = snap.data()!.competition as Competition;

    const live = comp.rounds.filter((r) => r.status === 'live');
    if (live.length) fail(`${live.map((r) => r.name).join(', ')} is live. Close the round first. Nothing was uploaded.`);
    if (!comp.rounds.some((r) => r.roundType === 'booth')) fail('the competition has no Round 1 (booth round). Nothing was uploaded.');
    const roundOneJudges = comp.judges.filter((j) => !isFinaleJudge(j));
    if (boothList(comp).length || comp.teams.length || roundOneJudges.length)
      fail(
        `the app already has ${boothList(comp).length} booth(s), ${comp.teams.length} team(s) and ${roundOneJudges.length} Round 1 judge(s). ` +
          'Run the reset first, then run this again. Nothing was uploaded.'
      );

    // ---- 3. Show what will be added, and ask. ----
    console.log('\nThis adds:');
    for (const b of plan.booths) {
      const teams = plan.teams.filter((t) => t.boothCategory === b.name).length;
      const judges = plan.judges.filter((j) => j.boothAssigned === b.name).length;
      const about = [b.track, b.details.category, b.details.location].filter(Boolean).join(', ');
      console.log(`  ${b.name} (${about}): ${teams} team(s), ${judges} judge(s)`);
    }
    const finale = comp.judges.length - roundOneJudges.length;
    console.log(`\nFinale judges (${finale}), the floor support list, the rubrics and the Give Classic region stay as they are.`);
    const typed = await ask('Type UPLOAD to continue, or anything else to stop: ');
    if (typed !== 'UPLOAD') fail('you did not type UPLOAD. Nothing was uploaded.');

    // ---- 4. Save. Judge emails go in the staff-only contacts record, as in the app. ----
    const updated = applyUpload(comp, plan);
    const emails: Record<string, string> = {};
    const judges = updated.judges.map(({ email, ...rest }) => {
      if (email) emails[rest.id] = email;
      return rest;
    });
    const contactsRef = doc(db, 'competitions', COMPETITION_DOC_ID, 'private', 'contacts');
    const oldEmails = ((await getDoc(contactsRef)).data()?.judgeEmails ?? {}) as Record<string, string>;
    // Keep the finale judges' emails that are already there.
    const kept = Object.fromEntries(Object.entries(oldEmails).filter(([id]) => judges.some((j) => j.id === id)));
    await setDoc(contactsRef, { judgeEmails: { ...kept, ...emails }, updatedAt: serverTimestamp() });
    await updateDoc(compRef, {
      'competition.rounds': updated.rounds,
      'competition.teams': updated.teams,
      'competition.judges': judges,
    });

    // ---- 5. Read it back. ----
    const after = (await getDoc(compRef)).data()!.competition as Competition;
    const afterJudges = after.judges.filter((j) => !isFinaleJudge(j)).length;
    if (boothList(after).length !== plan.booths.length || after.teams.length !== plan.teams.length || afterJudges !== plan.judges.length)
      fail('the app does not show everything from the sheet. Run the reset, then this again, or ask for help.');
    console.log(`\nUploaded. The app now has ${plan.booths.length} booths, ${plan.teams.length} teams and ${plan.judges.length} Round 1 judges.`);
    console.log('Refresh the app to see them.');
  } finally {
    await signOut(auth).catch(() => undefined);
  }
};

// ---- EH Round 1 sheet ---------------------------------------------------------

const connect = async (emulator: boolean) => {
  const config = emulator ? { ...firebaseConfig, apiKey: 'demo-key', projectId: 'demo-tac-scoring' } : firebaseConfig;
  if (!config.projectId) fail('the Firebase settings are not in src/config/firebase.ts yet.');
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  setLogLevel('error');
  if (emulator) {
    // The test database on this computer: the usual ports, unless the
    // Firebase tool has started one somewhere else and says where.
    const [fsHost, fsPort] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
    connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`, { disableWarnings: true });
    connectFirestoreEmulator(db, fsHost, Number(fsPort));
  }
  const passcode = await ask('\nStaff passcode: ', true);
  try {
    await signInWithEmailAndPassword(auth, STAFF_EMAIL, passcode);
  } catch {
    fail('that passcode is not right, or there is no internet connection.');
  }
  return { auth, db };
};

// Saves in as few database saves as possible (one, for a normal sheet), each
// under the database's limits (500 writes, 10 MB). The competition record is
// in the last save, so the app never lists a team whose entry is missing.
type Op = { ref: DocumentReference; data?: Record<string, unknown>; update?: boolean };
const commitAll = async (db: Firestore, ops: Op[]) => {
  const MAX_OPS = 400;
  const MAX_BYTES = 8 * 1024 * 1024;
  let batch = writeBatch(db);
  let n = 0;
  let size = 0;
  for (const op of ops) {
    const bytes = JSON.stringify(op.data ?? {}).length;
    if (n && (n >= MAX_OPS || size + bytes > MAX_BYTES)) {
      await batch.commit();
      batch = writeBatch(db);
      n = 0;
      size = 0;
    }
    if (!op.data) batch.delete(op.ref);
    else if (op.update) batch.update(op.ref, op.data);
    else batch.set(op.ref, op.data);
    n++;
    size += bytes;
  }
  if (n) await batch.commit();
};

const uploadEh = async (book: Record<string, string[][]>, opts: { emulator: boolean; checkOnly: boolean }) => {
  // ---- 1. Check the sheet. Nothing is saved unless it passes. ----
  const plan = planEhUpload(book);
  if (plan.problems.length) {
    console.log(`\nFound ${plan.problems.length} problem(s):`);
    plan.problems.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
    console.log('\nFix them in the Google Sheet, download it again as .xlsx, and run this again.');
    fail('the sheet has problems. Nothing was uploaded.');
  }
  if (plan.notes.length) {
    console.log('\nWorth a look (these do not stop the upload):');
    plan.notes.forEach((n) => console.log(`  - ${n}`));
  }

  // ---- 1b. Check every team's video plays inside the app. ----
  // The sheet check only sees a link's shape; YouTube says whether the video
  // is private, deleted, wrong, or has embedding turned off.
  console.log(`\nChecking ${plan.teams.length} team video(s) with YouTube...`);
  const videos = await checkVideos(plan.teams, async (url) => (await fetch(url, { signal: AbortSignal.timeout(15000) })).status);
  if (videos.problems.length) {
    console.log(`\nFound ${videos.problems.length} video problem(s):`);
    videos.problems.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
    console.log('\nFix the links in the Google Sheet, download it again as .xlsx, and run this again.');
    fail('some videos will not play inside the app. Nothing was uploaded.');
  }
  if (videos.unchecked.length)
    fail(
      `couldn't check the videos for ${videos.unchecked.join(', ')} (no connection, or YouTube didn't answer). ` +
        'Check the internet connection and run this again. Nothing was uploaded.'
    );

  console.log(
    `\nThe EH Round 1 sheet has no problems: ${plan.teams.length} teams, ${plan.sections.length} written sections, ` +
      `${plan.challenges.length} challenges and ${plan.judges.length} Round 1 judges. Every video plays inside the app.`
  );
  if (opts.checkOnly) {
    console.log('Nothing was uploaded, because you used --check. Run it again without --check to upload.');
    return;
  }

  // ---- 2. Sign in and look at the competition. ----
  const { auth, db } = await connect(opts.emulator);
  try {
    const compRef = doc(db, 'competitions', COMPETITION_DOC_ID);
    const snap = await getDoc(compRef);
    if (!snap.exists()) fail('there is no competition in the database yet.');
    const comp = snap.data()!.competition as Competition;
    const live = comp.rounds.filter((r) => r.status === 'live');
    if (live.length) fail(`${live.map((r) => r.name).join(', ')} is live. Close the round first. Nothing was uploaded.`);
    if (!comp.rounds.some((r) => r.roundType === 'booth')) fail('the competition has no Round 1. Nothing was uploaded.');
    const roundOneJudges = comp.judges.filter((j) => !isFinaleJudge(j));
    if (comp.teams.length || roundOneJudges.length)
      fail(
        `the app already has ${comp.teams.length} team(s) and ${roundOneJudges.length} Round 1 judge(s). ` +
          'Run the reset first, then run this again. Nothing was uploaded.'
      );

    // ---- 3. Show what will be added, and ask. ----
    console.log('\nThis adds, all in one group named "Round 1" (every judge scores every team):');
    console.log(`  Teams (${plan.teams.length}): ${plan.teams.map((t) => t.name).join(', ')}`);
    console.log(`  Written sections, in this order: ${plan.sections.map((s) => s.heading).join('; ')}`);
    console.log(`  Round 1 judges, with their PINs (${plan.judges.length}): ${plan.judges.map((j) => j.name).join(', ')}`);
    console.log('College and team size are kept staff only. Check and Notes are not uploaded.');
    const typed = await ask('Type UPLOAD to continue, or anything else to stop: ');
    if (typed !== 'UPLOAD') fail('you did not type UPLOAD. Nothing was uploaded.');

    // ---- 4. Save. ----
    const w = ehUploadWrites(comp, plan);
    const contactsRef = doc(db, 'competitions', COMPETITION_DOC_ID, 'private', 'contacts');
    const oldEmails = ((await getDoc(contactsRef)).data()?.judgeEmails ?? {}) as Record<string, string>;
    const kept = Object.fromEntries(Object.entries(oldEmails).filter(([id]) => w.competition.judges.some((j) => j.id === id)));
    // Leftovers from an earlier upload (the reset clears the app's lists, not
    // these records) are removed, so only this sheet's teams and judges remain.
    const keepIds = new Set([...w.entries.map((e) => e.id), ...w.judgeRecords.map((j) => j.id)]);
    const leftovers = [
      ...(await getDocs(collection(db, 'entries'))).docs,
      ...(await getDocs(collection(db, 'entriesPrivate'))).docs,
      ...(await getDocs(collection(db, 'rounds', w.round1Id, 'judges'))).docs,
    ].filter((d) => !keepIds.has(d.id));
    const now = serverTimestamp();
    await commitAll(db, [
      ...leftovers.map((d) => ({ ref: d.ref })),
      ...w.entries.map((e) => ({ ref: doc(db, 'entries', e.id), data: { ...e.data, updatedAt: now } })),
      ...w.entriesPrivate.map((e) => ({ ref: doc(db, 'entriesPrivate', e.id), data: { ...e.data, updatedAt: now } })),
      ...w.judgeRecords.map((j) => ({ ref: doc(db, 'rounds', w.round1Id, 'judges', j.id), data: { ...j.data, updatedAt: now } })),
      { ref: contactsRef, data: { judgeEmails: { ...kept, ...w.emails }, updatedAt: now } },
      {
        ref: compRef,
        update: true,
        // The title, date, place, rounds (with the EH rubric), teams, judges,
        // sections and the rubric copy the database checks scores against.
        data: { ...ehCompetitionUpdate(w), updatedAt: now },
      },
    ]);

    // ---- 5. Read it back. ----
    const after = (await getDoc(compRef)).data()!;
    const afterComp = after.competition as Competition;
    const entries = (await getDocs(collection(db, 'entries'))).size;
    const privates = (await getDocs(collection(db, 'entriesPrivate'))).size;
    const pins = (await getDocs(collection(db, 'rounds', w.round1Id, 'judges'))).size;
    const afterJudges = afterComp.judges.filter((j) => !isFinaleJudge(j)).length;
    if (
      afterComp.teams.length !== plan.teams.length ||
      entries !== plan.teams.length ||
      privates !== plan.teams.length ||
      afterJudges !== plan.judges.length ||
      pins !== plan.judges.length ||
      (after.round1Sections ?? []).length !== plan.sections.length ||
      afterComp.name !== w.competition.name ||
      afterComp.rounds.find((r) => r.id === w.round1Id)?.rubric.criteria.length !== EH_ROUND1_RUBRIC.criteria.length
    )
      fail('the app does not show everything from the sheet. Run the reset, then this again, or ask for help.');
    console.log(
      `\nUploaded. The app now has ${plan.teams.length} teams with ${plan.sections.length} written sections, and ` +
        `${plan.judges.length} Round 1 judges with their PINs.`
    );
    console.log(`Title: ${afterComp.name}. Round 1 rubric: ${EH_ROUND1_RUBRIC.name}.`);
    console.log('Next, on the admin page: turn on PIN sign-in for Round 1, and set the close time.');
  } finally {
    await signOut(auth).catch(() => undefined);
  }
};

main()
  .then(() => {
    // The sheet has judge emails, so it should not stay in Downloads.
    console.log(flag('--check') ? '\nDone.\n' : '\nDone. The sheet has judge emails: delete the downloaded .xlsx file now.\n');
    process.exit(0);
  })
  .catch((e) => fail(e instanceof Error ? e.message : String(e)));
