import { cleanText, truncateText } from './text';
import type { DimensionMap, DimensionValue } from './types';

/** Matomo stores custom dimension values up to 255 characters. */
export const MAX_DIMENSION_LENGTH = 255;

/** A dimension id and its value; `null` means "remove it". */
export type DimensionEntry = readonly [id: number, value: string | null];

export function normalizeDimensionValue(value: DimensionValue): string | null {
  if (value === null || value === undefined) return null;
  const text = cleanText(String(value));
  return text.length > 0 ? truncateText(text, MAX_DIMENSION_LENGTH) : null;
}

/** Valid entries of a dimension map, in ascending id order. Invalid ids are skipped. */
export function toDimensionEntries(dimensions: DimensionMap | undefined): DimensionEntry[] {
  return Object.keys(dimensions ?? {})
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0)
    .sort((left, right) => left - right)
    .map((id): DimensionEntry => [id, normalizeDimensionValue((dimensions as DimensionMap)[id])]);
}

export function dimensionCommand([id, value]: DimensionEntry): unknown[] {
  return value === null ? ['deleteCustomDimension', id] : ['setCustomDimension', id, value];
}

/** Dimensions for one hit, keyed the way matomo.js reads them from its custom data. Blank values are left out. */
export type HitDimensions = Record<`dimension${number}`, string>;

/**
 * The custom data argument of `trackPageView`, `trackEvent` and `trackSiteSearch` that sends these dimensions with
 * that hit only, or `undefined` when none has a value. matomo.js sends such a value instead of a dimension of the
 * same id set before, for that hit, and sets nothing that outlives it.
 */
export function hitDimensions(dimensions: DimensionMap | undefined): HitDimensions | undefined {
  const entries = toDimensionEntries(dimensions).filter(
    (entry): entry is readonly [number, string] => entry[1] !== null,
  );
  if (entries.length === 0) return undefined;

  const result: HitDimensions = {};
  entries.forEach(([id, value]) => {
    result[`dimension${id}`] = value;
  });
  return result;
}
