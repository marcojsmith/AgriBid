/**
 * Whether a stored make is a real make, worth a filter chip or a place in a
 * lot's title. Blank and placeholder values ("Other", "Unknown") are not:
 * "Other" is a category.
 *
 * @param make - The stored make.
 * @returns True for a real make.
 */
export function isRealMake(make: string): boolean {
  return !/^(|other|unknown|n\/a|none|various|-)$/i.test(make.trim());
}
