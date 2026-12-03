# EH Round 1 Data Design

Option A, chosen in Coaching Session 1 on November 30, 2026, with the Session 1 decisions added. Practice data only: Judge A, Judge B, Team Example 1, PIN 0000.

## Key dates (Central time)

| What | When | Stored as (UTC) |
| --- | --- | --- |
| Round 1 opens | Fri Dec 18 | set when staff open the round |
| Scores due (close time) | Tue Jan 5, 5:00 PM CT | 2027-01-05T23:00:00Z |
| Grace period ends (if staff press the grace button) | Wed Jan 6, 11:59 PM CT (Central time) | 2027-01-07T05:59:00Z |

## Sign-in: phones keep the automatic sign-in, and the rules check the PIN

Phones keep the automatic anonymous sign-in the app uses today. Entering a PIN creates a session record that ties that phone to one judge.

### Records

- `rounds/{roundId}/judges/{judgeId}`: staff-only. Holds `pin` (4 digits, stored as text so a leading 0 is kept). This one record is both the PIN and "this judge is on the Round 1 list." Only staff (Steph, Charisse, Damian) can read it.
- `pinAttempts/{judgeId}`: `count`, `guess`, `uid`, `at`. Staff can read it; judges can't.
- `judgeSessions/{uid}`: `judgeId`, `roundId`, `startedAt`. One per signed-in device.

### Where PINs live

- Staff assign a unique PIN to each judge on the admin page.
- No duplicate PIN check in the code. There are only 3 or 4 judges, and staff assign the PINs.
- PINs are plain text in the staff-only record. Hashing gains little with only 10,000 possible PINs.
- A signed-in judge can never read any PIN, including their own.

### Signing in, in two steps

1. **The phone records a try.** It writes the PIN guess to `pinAttempts/{judgeId}`. The rules allow this only if `count` goes up by exactly 1 and was below 5 before. The guess and the new count save together, in one step, so nobody can sneak in extra tries.
2. **The phone asks to open a session.** It creates `judgeSessions/{uid}`. The rules allow it only if this phone's latest guess matches the stored PIN. The rules can read the staff-only PIN record even though the phone can't. On success, `count` resets to 0.

### Wrong PIN and the 5-try lock

- A wrong PIN shows: "That PIN doesn't match. Contact the TAC team at TAC-PM@tidalits.com."
- Each guess costs one counted write, so a sixth try is refused by the database, even with the correct PIN. The screen shows that the name is locked.

### Unlocking

- Staff unlock a name by setting its `count` back to 0 from the admin page.
- **Who unlocks (decided Dec 1):** Steph, Charisse and Damian, the same people who can see PINs.

## Scores follow the judge, not the device

- Keep the current record: `submissions/{roundId}__{teamId}__{judgeId}`.
- Add `state`: `draft` or `submitted`.
- The rules accept or show a score only when the phone's session `judgeId` matches the score's `judgeId`.
- **Saving (still open, recommended):** drafts save by themselves about 2 seconds after the judge stops typing, or when the judge leaves a team. The screen shows "Saved" after each save.

### Switching devices

- When a judge signs in on a second device, that device gets a new session for the same judge and loads the same saved scores.
- The judge screen shows a note: wait for "Saved" before switching devices.
- Signing out deletes that device's session and returns to the name list.

## Teams and written sections

- `entries/{teamId}`: `challenge`, `youtubeUrl`, `sections` (each section's key mapped to its text). Only staff, and a device signed in with a PIN for a judge on the round's list, can read it.
- `entriesPrivate/{teamId}`: staff-only. `college`, `teamSize`. The export reads it. It is a separate record because the rules can hide a whole record but not one field.
- The section list lives on the competition record as `round1Sections: [{key, heading, order}]`. The bulk upload builds it from the sheet's column headers, and the judge screen draws whatever it says. Adding, renaming or reordering sections needs no code change.
- The team count comes from the upload. It is never fixed in the code.
- The upload check refuses any team over about 900 KB, so no record gets near Firebase's 1 MB limit.
- YouTube links stay as text. Nothing is uploaded, so storage stays inside the Spark plan.

## Judge screen

- Rubric first, at the top.
- Then a labeled "Pitch video" and a labeled "Written summary." On a laptop they sit side by side; on a narrow screen they stack, video on top.
- The video can go full screen inside the app.
- Judges never see college or team size.

## Database rules for scores

- **Rubric copy:** staff saves also write `rubricLimits.{roundId}` with `ids: [...]` and `max: [...]`, padded to 8 slots (unused slots get max 0). The rules check slots 0 to 7 one by one.
- **Category above its points:** each score must be a whole number from 0 to that slot's maximum, and only rubric categories are allowed. A submitted score must have every category; a draft may be partial.
- **Total doesn't add up:** `rawTotal` must equal the sum of the slots, with a missing slot counting as 0.
- **Judge not on the Round 1 list:** refused unless `rounds/{roundId}/judges/{judgeId}` exists.
- **Round must be live.**
- **Deadline:** refused after the round's `closeAt` (Jan 5, 5:00 PM CT), checked against the database's own clock.
- **Grace period:** the yellow staff button sets `graceUntil` (Jan 6, 11:59 PM) for each judge who has not finished, stored on the round's own record (`rounds/{roundId}.graceUntil.{judgeId}`, beside `closeAt`) so the judge's phone can read it for the countdown. A judge with `graceUntil` can still save until that time; everyone else stays closed.

## Counts

- **Judge status bar ("X of N scored"):** counts the judge's submitted scores against the team list. N comes from the upload.
- **Staff progress view:** groups all scores by judge. Extra, only if time.

## Countdown

- Days left only, read from `closeAt`. Note under it: "Scores are due Tuesday, January 5 at 5:00 PM CT."
- Green Dec 18 to 23; orange Dec 24 to 29; red Dec 30 to Jan 5; yellow during the grace period.

## Ranking

- By average across judges.
- A tie at the Top 10 cutoff shows on the staff side only. The TAC team makes the final call.

## Still open

1. ~~How scores save: by themselves after a short pause (recommended), or a Save button per team.~~ **Settled:** by themselves, 2 seconds after the judge stops typing and right away when they leave a team. "Saved" shows only after the database accepts it.
2. ~~Grace period time zone: Central (recommended). Can staff end it early?~~ **Settled:** Central time (ends Wed Jan 6, 11:59 PM CT), and yes, staff can end it early by pressing the Grace period button again.
3. When results reach Charisse, and who runs the test scripts.
