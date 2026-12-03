// Writes the EH Round 1 practice upload sheet (made-up data only):
//
//   npm run practice:sheet
//
// Then practise the upload against the test database on this computer:
//   npm run competition:upload -- --emulator --file practice/eh-round1-practice-upload.xlsx
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildXlsx } from './xlsxWrite';
import { PRACTICE_SHEET_PATH, ehPracticeTabs } from './ehPracticeSheet';

mkdirSync(dirname(PRACTICE_SHEET_PATH), { recursive: true });
writeFileSync(PRACTICE_SHEET_PATH, buildXlsx(ehPracticeTabs()));
console.log(`Saved ${PRACTICE_SHEET_PATH} (made-up data only).`);
