import { isRealMake } from "../../convex/lib/make.js";

/** The fields of a lot the display title is built from. */
export interface LotTitleParts {
  make: string;
  model: string;
  title?: string;
}

/**
 * Puts a real make in front of a title that does not already name it, so two
 * lots both called "Tractor" can be told apart.
 *
 * @param make - The stored make
 * @param title - The lot's own, non-empty title
 * @returns The title, with the make when it adds something
 */
function withMake(make: string, title: string): string {
  const name = make.trim();
  if (!isRealMake(name)) return title;
  const lower = title.toLowerCase();
  const firstWord = name.toLowerCase().split(/\s+/)[0];
  return lower.includes(name.toLowerCase()) ||
    lower.split(/\s+/).includes(firstWord)
    ? title
    : `${name} ${title}`;
}

/**
 * The title shown for a lot: "Make Model" when the model is known, else the
 * lot's own title with the make (imported lots often have no parsed model),
 * else the make.
 *
 * @param lot - The lot's make, model and title
 * @returns The display title
 */
export function lotTitle(lot: LotTitleParts): string {
  const model = lot.model.trim();
  if (model !== "") return `${lot.make} ${model}`.trim();
  const title = lot.title?.trim();
  return title && title !== "" ? withMake(lot.make, title) : lot.make;
}

/**
 * The title with the model year in front when it is known ("2016 John Deere
 * 8370RT"), as used on the featured-lot photo and the cost-box example.
 *
 * @param lot - The lot's year, make, model and title
 * @returns The display title
 */
export function lotTitleWithYear(
  lot: LotTitleParts & { year: number }
): string {
  const title = lotTitle(lot);
  return lot.year > 0 ? `${String(lot.year)} ${title}` : title;
}
