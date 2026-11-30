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
 */
export function buildSiteSearchCommand(search: SiteSearch): MatomoCommand | null {
  const keyword = truncateText(cleanText(search?.keyword), MAX_SEARCH_KEYWORD_LENGTH);
  if (!keyword) return null;

  const resultsCount = isFiniteNumber(search.resultsCount) && search.resultsCount >= 0 ? search.resultsCount : undefined;
  const dimensions = hitDimensions(search.dimensions);
  // `false` is matomo.js's absent category, needed only to hold the place of an argument after it.
  const placeholder = resultsCount !== undefined || dimensions !== undefined ? false : undefined;
  const category = cleanText(search.category) || placeholder;
  return withoutTrailingUndefined(['trackSiteSearch', keyword, category, resultsCount, dimensions]);
}
