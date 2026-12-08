# EH Round 1 go-live runbook

How to put the EH Round 1 changes live in `tac-mobile-scoring`, test with made-up data, and clear that data before the real upload.

We're merging early instead of using a separate test site. Read all four sections before starting.

- **Data:** practice data only (the practice sheet `practice/eh-round1-practice-upload.xlsx`).
- **People:** "staff" means anyone with the staff passcode.
- No real names, emails or PINs belong in this file.

## 1. What in the live database could break or be hidden

**What is probably in the live database now:**
- **The competition record:** rounds, teams, judges and booths.
- **Scores**, with their "in" records for the floor-support board.
- **Judge emails.**
- **The floor-support viewer list.**

**The upload needs a reset first.**
- `npm run competition:upload` refuses while any team or Round 1 judge exists.
- `npm run competition:reset` deletes every team, every judge (finale judges too), every booth, every score and "in" record, and the judge emails.
- **Anything real in there now is wiped, so export it first** (step 1 of section 4).
- The floor-support viewer list and the rubrics stay.

**The new rules are safe for today's data.**
- Rounds that aren't PIN rounds behave as before.
- Old scores with no Draft/Submitted state count as Submitted.
- Old scores with no version number keep working.
- Phones still on the old app keep working in rounds that aren't PIN rounds.

**Marking a round as a PIN round changes access.**
- Its existing scores can then only be read or changed after a PIN sign-in.
- Judges with no PIN can't sign in.

**The order matters:**
- **New rules with the old app:** fine for rounds that aren't PIN rounds.
- **New app with the old rules:** PIN sign-in, team entries, the countdown and scores saved from two devices all break.
- So deploy the rules first, then merge (section 4).

**Scores now carry a version number** (PIN rounds).
- The database refuses a save made from an out-of-date version, so a judge's two devices can't overwrite each other.
- A device still running an older copy of the app can't save in a PIN round until it reloads.
- **So deploy and merge while no PIN round is open,** and have everyone reload the app before scoring.

**The scores export gains a column**, "Saved at (database, CT)". Any spreadsheet that reads columns by position will be off by one.

## 2. Testing with made-up teams and judges

1. **Export, then reset** (type RESET when asked).
2. **Upload the practice sheet.** Check first, then upload (type UPLOAD when asked):
   ```
   npm run competition:upload -- --check --file "practice/eh-round1-practice-upload.xlsx"
   npm run competition:upload -- --file "practice/eh-round1-practice-upload.xlsx"
   ```
3. **On the admin page:** mark Round 1 as a PIN round, check the close time, and open the round.
4. **Test on phones and laptops** as the practice judges, with the practice PINs in the practice sheet.

**Things to avoid:**
- **The practice sheet:** keep real names, emails, PINs and videos out of it. Its IDs carry a time stamp, so they never match the real upload's.
- **The finale and floor-support settings:** leave them alone.
- **Deadline or grace tests:** put the close time back to **Jan 5, 5:00 PM CT** afterwards and end grace.

## 3. Removing all practice data before the real upload

1. **Close Round 1.** On the admin page, end grace and close the round. The reset refuses while a round is live.
2. **Export, then reset.**
   - Run `npm run scores:export -- --out "<shared drive folder>"` to keep a copy, then `npm run competition:reset -- --out "<shared drive folder>"`.
   - The reset removes the practice scores, "in" records, teams, judges and booths, and puts every round back to Draft.
3. **Clean up what the reset doesn't touch.** It leaves the new EH data. In the Firebase console (project `tac-mobile-scoring`, Firestore Database):
   - **Delete these collections:** `pinAttempts` and `judgeSessions`. Only the console can do this, because no rule lets staff delete them from the app.
   - **Delete these too:** `entries`, `entriesPrivate`, and `rounds` → Round 1 → `judges` (the practice PINs). The real upload would replace them anyway, but this means no practice data sits there in between.
   - **If you practised the finale with PINs:** also delete `rounds` → Round 2 → `judges` and `rounds` → Round 3 → `judges`, and turn "PIN sign-in for this round" off on the Round 2 and Round 3 tabs. Real finale PINs are set after Round 1 (section 5).
   - **On the Round 1 record under `rounds`:** delete `graceUntil`, and check `closeAt` is Jan 5, 5:00 PM CT (2027-01-05 23:00 UTC). If it isn't, fix it on the admin page.
   - **Keep:** `pinRounds`, `rubricLimits` and `round1Sections`. The real upload and opening the round rewrite them.
4. **Clear every test phone and laptop.** Tap "Not you?" or Sign out, or clear the site's data. Sign out removes the judge's PIN-round scores and any kept "Changed on your other device" typing (`tac-score-conflicts`) from the device.
5. **Run the real upload,** with `--check` first.
6. **Check in the console:**
   - no practice team or judge names anywhere;
   - `pinAttempts` and `judgeSessions` are empty;
   - there are 0 scores.

## 4. The safe order

**Pick a time when no PIN round is open.**

1. **Export the live database as it is now:**
   ```
   npm run scores:export -- --out "<shared drive folder>"
   ```
   - Save the files to the shared drive, never inside the project folder.
   - The full backup can hold judge emails. The project's `.gitignore` also keeps these files out of Git (see below).
2. **Deploy the rules only:**
   ```
   npx firebase-tools@13 deploy --only firestore:rules --project tac-mobile-scoring
   ```
   Check the live app still works on a round that isn't a PIN round.
3. **Merge the pull request** into `main`. GitHub Pages redeploys within a few minutes. Hard-refresh every device that will be used.
4. **Practice:** reset, upload the practice sheet, test (section 2).
5. **Clean up** as in section 3.
6. **Real upload on Dec 16.** Check it with the round in Draft; the PIN screen already keeps out anyone without a PIN.
7. **Set up the finale rounds and open Round 1 on Dec 16** (section 5). Judging starts Friday, Dec 18.

**A lost or borrowed device:** on the admin page, next to the judge's Unlock, use **Sign out everywhere**. It shows how many devices the judge is signed in on, asks to confirm, and signs them out on all of them. Anything not yet saved on those devices is lost. The judge signs in again with their PIN. For practice clean-up, `judgeSessions` is still deleted in the console (section 3).

**If something goes wrong:** revert the merge on GitHub first, then redeploy the old `firestore.rules` from before the merge if needed. Undo the app before the rules.

## Export files and Git

`npm run scores:export`, `scores:clear` and `competition:reset` write three files to the `--out` folder: `results_*.csv`, `scores-by-judge_*.csv` and `full-backup_*.json`. `.gitignore` ignores all three names in any folder, and also any `exports/` folder, so they can't be committed by mistake even if saved inside the project.

## 5. Running the EH finale

Step by step, for one person running it alone. "Admin page" is the staff page (Coordinator Admin); "Live Results" is the tab next to it. Rounds are picked with the round buttons at the top of the admin page; Live Results shows the round picked there.

**Never open two rounds at once.** The app refuses to open Round 2 while Round 1 is open, and Round 3 while Round 2 is open.

### Dec 16: before Round 1 judging starts on Dec 18

1. Export, then reset (type RESET), then the real upload, with `--check` first (sections 3 and 4).
2. On the admin page, Round 1: check "PIN sign-in for this round" is on and "Scores due" is Jan 5, 2027, 5:00 PM CT.
3. Press **Set up EH Rounds 2 and 3**, then OK. Rounds 2 and 3 appear as Draft, each with the same 100-point rubric as Round 1. The header date line reads "Friday, December 18, 2026 to Tuesday, January 5, 2027".
4. Round 1: press **Open Round (LIVE)**, then OK. Don't open Round 2 or Round 3.
5. Check on one phone: the judge link, "I'm a judge", your test judge's name, the PIN. You should see the teams. Sign out.
6. **No floor helpers during Round 1.** The reset does not empty the floor support list, so last event's people are still on it. Admin page, **Floor support access** → **Show the list** → press the bin (**Remove**) next to every name until the list is empty.

### Dec 18 to Jan 5: during Round 1 judging

1. A wrong video link or a typo in a written section: admin page, **Teams**, press the pencil next to the team, fix **Video link** or the section, press **Save**. Judges see the fix without reloading. If the change matters to how the team is scored, tell that team's judges. This locks once Round 1's results are confirmed. Never re-upload or reset to fix a team: that deletes every score.

### Jan 6 to 7: close Round 1 and choose the Top 10

1. Scoring stopped by itself at 5:00 PM CT on Jan 5.
2. **Live Results** (Round 1): check every team has a score from every judge. A team's total is the sum of its judges' scores, so a missing score puts it lower. Chase missing scores now.
3. A judge who needs more time: admin page, Round 1, the yellow **Grace period** button. This only works before step 4.
4. Admin page, Round 1: press **Close Round**. Judges can no longer save, and any grace period ends.
5. **Live Results** → **Review & Confirm Results**. Type **TAC PM** as the sign-off name, so the printed results read "Confirmed Final by TAC PM". Press **Confirm Official Results**. If scores are missing, type the reason and the button reads **Confirm anyway, with this reason**. If two teams tie for the top score it asks you to pick one: pick either, it changes nothing for the finale.
6. Keep a record: **Print** on Live Results (save as PDF), or the export if it is set up on your computer.
7. Admin page, **Round 2 - Top 10 Pitch and Demo**: under **Teams in Round 2 - Top 10 Pitch and Demo**, tick 10 teams from the list (highest Round 1 total first) until it says **10 teams chosen**. Equal totals show as equal scores: you decide. Don't open Round 2.

### By Jan 20: finale judges and their PINs

1. **Judge Roster** → **Finale judges**: for each judge, type their name, tick the round(s) they judge (Round 2, Round 3 or both), press **Add**. 3 to 5 judges per round.
2. Admin page, **Round 2** tab, **Judge PINs (Round 2 - …)**:
   - Turn on **PIN sign-in for this round**.
   - For each judge listed, type a 4-digit PIN in **New PIN** and press **Save PIN**. Use a different PIN for each judge.
   - "N of N judges have a PIN" should count every judge.
3. Do the same on the **Round 3** tab. A judge on both panels can have the same PIN on both.
4. Send each judge their PIN on its own, privately (press **Show PINs** to see them, then **Hide PINs**). Never in a group message. Send the judge link with it, and tell them: "On Jan 27, open the link, tap I'm a judge, tap your name, enter your PIN."
5. A judge added later: tick them on the Judge Roster, then give them a PIN on the round's tab. A judge who can't come: untick them; they disappear from that round's sign-in list.

### By Jan 20: floor helpers for Rounds 2 and 3

Only after Round 1 is confirmed.

1. Admin page, **Floor support access**: type each helper's Google email, set **Can see** to **Round 1 and finale**, press **Add**. That choice covers Round 2 and Round 3. Don't use "Round 1 only": it shows nothing during the finale.
2. Send each helper the status page link (the app's address ending in `#/status`). They open it, press **Sign in with Google** with that same email, and see, for the open round, which judges have scored which teams ("Judge … still to score: …"). They never see scores, and they can't change anything.

### Jan 27: floor helpers on the day

- A helper who sees a missing score tells that judge.
- A judge who is locked out, forgot their PIN, or lost their phone: the helper sends them to staff. **Unlock, Show PINs and Sign out everywhere are on the staff admin page only.** Helpers can't do them.
- Between Round 2 closing and Round 3 opening, the helpers' page shows Round 1 until Round 3 opens. That's expected.
- **After Jan 27:** Floor support access → remove every helper.

### Jan 27: Round 2

1. Judges can sign in from the morning, before the round opens. They see "No round is open for scoring right now" until you open it; the screen changes by itself.
2. Admin page, Round 2: press **Open Round (LIVE)**, then OK.
3. For each team, on the timer panel (admin page or Live Results):
   - Pitch: **Start 5:00**.
   - Q&A: **Reset**, then **Start 3:00**.
   - Then **Reset** for the next team.
   - **Stop** pauses, **Resume** carries on.
4. **Problems on the day** (Round 2's tab, Judge PINs):
   - "Locked" next to a judge (5 wrong PINs): press **Unlock**, then they enter the PIN again.
   - A judge forgot their PIN: **Show PINs**, tell them privately, **Hide PINs**.
   - A lost or borrowed phone: **Sign out everywhere** next to the judge, then they sign in on another phone with the PIN. Their saved scores are kept.
5. After the last team: check Live Results until every score is in.
6. Admin page, Round 2: press **Close Round**. Then **Live Results** → **Review & Confirm Results** → type **TAC PM** → Confirm. Round 2 shows ranks only, no places.

### Jan 27: Round 3

1. Admin page, **Round 3 - Top 5 Pitch Finale**: under **Teams in Round 3…**, tick 5 teams (the list is in Round 2 order) until it says **5 teams chosen**.
2. Judges' phones go back to the sign-in list by themselves. Round 3 judges enter their PIN again (also judges who were on Round 2).
3. Round 3: press **Open Round (LIVE)**.
4. The timer may show **Resume** from Round 2: press **Reset** first. Then for each team, as in Round 2: **Start 5:00** for the pitch, **Reset** and **Start 3:00** for Q&A, then **Reset** for the next team.
5. When every score is in: Round 3, **Close Round**.
6. **Live Results** shows "1st Place" and the sign-off summary lists 1st, 2nd and 3rd, from Round 3 scores only. If two teams have the same total, the app doesn't break the tie: staff decide. Confirm with **TAC PM** as the sign-off name, and print.

