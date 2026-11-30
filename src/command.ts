import type { MatomoCommand } from './types';

/** matomo.js treats a missing trailing argument as absent, so the command keeps only what it needs. */
export function withoutTrailingUndefined(command: MatomoCommand): MatomoCommand {
  let length = command.length;
  while (length > 0 && command[length - 1] === undefined) length -= 1;
  return command.slice(0, length);
}
