// Staff "Sign out everywhere" (PIN rounds), on a judge's device. Kept apart
// from cloud.ts so it can be tested without a database.
import { storageService } from './storageService';
import { writeConflicts } from './scoreConflicts';

// The device's session was there and is now gone, and the device didn't sign
// itself out ("Not you?", Sign out, or a new PIN sign-in): staff removed it.
export const removedByStaff = (opts: {
  hadSession: boolean;
  hasSession: boolean;
  selfSignOut: boolean;
  pendingWrite: boolean;
}): boolean => opts.hadSession && !opts.hasSession && !opts.selfSignOut && !opts.pendingWrite;

// A device staff signed out isn't trusted: the judge's PIN-round scores leave
// its copy, as on a normal sign-out, and so does any typing kept from the
// two-device fix.
export const clearAfterStaffSignOut = (pinRounds: Record<string, boolean>): void => {
  storageService.removeRoundSubmissions(Object.keys(pinRounds).filter((id) => pinRounds[id]));
  writeConflicts({});
};
