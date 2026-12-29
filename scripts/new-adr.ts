/**
 * Create a draft ADR: `bun run adr:new <slug>`. It gets its number when the
 * release is compiled.
 */
import { writeFileSync } from "node:fs";

import { ADR_DIR, draftAdr, localDate } from "./lib/releaseCompile.ts";

try {
  const slug = process.argv[2] ?? "";
  const text = draftAdr(slug, localDate(new Date()));
  const file = `${ADR_DIR}/draft-${slug}.md`;
  writeFileSync(file, text, { flag: "wx" });
  console.log(`Created ${file}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
