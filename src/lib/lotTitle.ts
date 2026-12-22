import { isRealMake } from "../../convex/lib/make.js";

/** The fields of a lot the display title is built from. */
export interface LotTitleParts {
  make: string;
  model: string;
  title?: string;
}

/**
 * The whole words of a text, lower-cased, with punctuation dropped.
 *
 * @param text - Any text
 * @returns The words
 */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Whether a title already names a make: the whole make, or one of its telling
 * words ("Deere" for John Deere; not "New" for New Holland, nor a short
 * suffix such as "IH"). Only whole words count, so "Manure" does not name MAN.
 *
 * @param make - A real make
 * @param title - The lot's own title
 * @returns True when adding the make would repeat it
 */
function namesMake(make: string, title: string): boolean {
  const makeWords = wordsOf(make);
  const titleWords = wordsOf(title);
  const phrase = ` ${makeWords.join(" ")} `;
  return (
    ` ${titleWords.join(" ")} `.includes(phrase) ||
    makeWords.some(
      (word) => word.length >= 3 && word !== "new" && titleWords.includes(word)
    )
  );
}

/**
 * The title shown for a lot: "Make Model" when the model is known, else the
 * lot's own title (imported lots often have no parsed model) with the make in
 * front when the title does not name it, else the make. A placeholder make
 * ("Other", "Unknown") is never put in front of anything.
 *
 * @param lot - The lot's make, model and title
 * @returns The display title
 */
export function lotTitle(lot: LotTitleParts): string {
  const make = lot.make.trim();
  const model = lot.model.trim();
  if (model !== "") {
    return isRealMake(make) ? `${make} ${model}` : model;
  }
  const title = lot.title?.trim();
  if (!title) return lot.make;
  return isRealMake(make) && !namesMake(make, title)
    ? `${make} ${title}`
    : title;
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
