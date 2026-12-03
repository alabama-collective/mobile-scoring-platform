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
6. **Real upload by Dec 16.** Check it with the round in Draft; the PIN screen already keeps out anyone without a PIN.
7. **Open Round 1 on Dec 18.**

**A lost or borrowed device:** on the admin page, next to the judge's Unlock, use **Sign out everywhere**. It shows how many devices the judge is signed in on, asks to confirm, and signs them out on all of them. Anything not yet saved on those devices is lost. The judge signs in again with their PIN. For practice clean-up, `judgeSessions` is still deleted in the console (section 3).

**If something goes wrong:** revert the merge on GitHub first, then redeploy the old `firestore.rules` from before the merge if needed. Undo the app before the rules.

## Export files and Git

`npm run scores:export`, `scores:clear` and `competition:reset` write three files to the `--out` folder: `results_*.csv`, `scores-by-judge_*.csv` and `full-backup_*.json`. `.gitignore` ignores all three names in any folder, and also any `exports/` folder, so they can't be committed by mistake even if saved inside the project.
