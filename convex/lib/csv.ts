/**
 * CSV for the accounting exports (ADR 0046): safe to open in a spreadsheet.
 * Text is always quoted and neutralised against formula injection; numbers are
 * written bare so they stay numbers. Pure, with no Convex runtime imports.
 */

import { roundToCents } from "./money";
import { SAST_OFFSET_MS } from "./sastDay";

/** Put before the header so Excel reads the file as UTF-8. */
export const CSV_BOM = "\uFEFF";

/** A number, already formatted. Only {@link csvMoney} and {@link csvNumber} make one. */
export interface CsvNumber {
  readonly number: string;
}

/** One field: text, a number, or blank. */
export type CsvCell = string | CsvNumber | undefined;

/**
 * Where a spreadsheet would read a formula: at the start of a value, and after
 * a `;`, tab or line break, which some locales split a cell on. Leading spaces
 * don't hide one, since an import may trim them.
 */
const FORMULA_START =
  /^(?=\s*[=+\-@]|[\t\r\n])|(?<=[;\t\r\n])(?=[^\S\t\r\n]*[=+\-@])/g;

/**
 * Makes text inert in a spreadsheet by putting `'` before anything that would
 * run as a formula.
 *
 * @param value - The text
 * @returns The safe text (unquoted)
 */
export function csvTextValue(value: string): string {
  return value.replace(FORMULA_START, "'");
}

/**
 * A rand amount with exactly two decimals.
 *
 * @param amount - Rand, or undefined for a blank field
 * @returns The cell
 */
export function csvMoney(amount: number | undefined): CsvNumber | undefined {
  return amount === undefined
    ? undefined
    : { number: roundToCents(amount).toFixed(2) };
}

/**
 * A plain number, such as a lot number.
 *
 * @param value - The number, or undefined for a blank field
 * @returns The cell
 */
export function csvNumber(value: number | undefined): CsvNumber | undefined {
  return value === undefined ? undefined : { number: String(value) };
}

/**
 * The South African date and time of an instant: "2026-12-01 14:05".
 *
 * @param ms - Epoch ms, or undefined
 * @returns The text; blank when there is no date
 */
export function csvDateTime(ms: number | undefined): string {
  if (ms === undefined) return "";
  return new Date(ms + SAST_OFFSET_MS)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
}

/**
 * One CSV record with its line ending.
 *
 * @param cells - The fields
 * @returns The line
 */
export function csvLine(cells: readonly CsvCell[]): string {
  const fields = cells.map((cell) => {
    if (cell === undefined || cell === "") return "";
    if (typeof cell !== "string") return cell.number;
    return `"${csvTextValue(cell).replaceAll('"', '""')}"`;
  });
  return `${fields.join(",")}\r\n`;
}
