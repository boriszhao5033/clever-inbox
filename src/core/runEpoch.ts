/**
 * Monotonic generation epoch used as a cancellation fence.
 *
 * Every job start / cancellation bumps the epoch. Any worker that captured an
 * epoch before doing slow async work must re-check it before touching Dexie so a
 * cancelled run can never leak "ghost" writes after the fence advanced.
 */
let runEpoch = 0;

export function getRunEpoch(): number {
  return runEpoch;
}

export function bumpRunEpoch(): number {
  runEpoch += 1;
  return runEpoch;
}
