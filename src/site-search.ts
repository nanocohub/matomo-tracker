import { withoutTrailingUndefined } from './command';
import { hitDimensions } from './dimensions';
import { isFiniteNumber } from './event';
import { cleanText, truncateText } from './text';
import type { MatomoCommand, SiteSearch } from './types';

export const MAX_SEARCH_KEYWORD_LENGTH = 100;

/**
 * Builds the `trackSiteSearch` command, or returns `null` for a blank keyword.
 *
 * matomo.js sends whatever it is given for the results count, so an unknown count must be
 * left out entirely (`undefined`): passing `false` would be recorded as `search_count=false`, a zero.
 * An absent category is `false`, but only when it holds the place of a count or dimensions.
 */
export function buildSiteSearchCommand(search: SiteSearch): MatomoCommand | null {
  const keyword = truncateText(cleanText(search?.keyword), MAX_SEARCH_KEYWORD_LENGTH);
  if (!keyword) return null;

  const category = cleanText(search.category) || undefined;
  const resultsCount = isFiniteNumber(search.resultsCount) && search.resultsCount >= 0 ? search.resultsCount : undefined;
  const command = withoutTrailingUndefined([
    'trackSiteSearch',
    keyword,
    category,
    resultsCount,
    hitDimensions(search.dimensions),
  ]);
  if (category === undefined && command.length > 3) command[2] = false;
  return command;
}
