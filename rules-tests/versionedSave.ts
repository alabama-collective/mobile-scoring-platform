// Two-device saves (firestore.rules, versionOk): in a PIN round every save
// names the saved version it started from. Test setup only: give a score the
// version fields the app would, starting from what the database holds now,
// so a test can save the same score many times in a row. A score that already
// has version fields is left as it is.
import { doc, getDoc } from 'firebase/firestore';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';

let n = 0;
export const withVersion = async (
  env: RulesTestEnvironment,
  path: string,
  s: Record<string, unknown>
): Promise<Record<string, unknown>> => {
  if ('version' in s || 'saveId' in s || 'basedOn' in s) return s;
  let cur: Record<string, unknown> | undefined;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await getDoc(doc(ctx.firestore(), path));
    cur = snap.exists() ? snap.data() : undefined;
  });
  const basedOn = typeof cur?.saveId === 'string' ? cur.saveId : '';
  const version = basedOn ? Number(cur?.version ?? 0) + 1 : 1;
  return { ...s, version, saveId: `test-save-${++n}`, basedOn };
};
