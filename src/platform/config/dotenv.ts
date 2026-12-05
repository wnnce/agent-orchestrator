import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

/** The variables of a `.env` file: `KEY=value` lines, quoted and multi-line values, `#` comments. */
export function parseDotenv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = content.split(/\r?\n/);
  let currentKey: string | null = null;
  let currentValue = "";
  let inMultiLine = false;
  let quoteChar: string | null = null;

  for (const line of lines) {
    if (!inMultiLine) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;

      const eqIndex = line.indexOf("=");
      if (eqIndex === -1) continue;

      const key = line.slice(0, eqIndex).trim();
      let val = line.slice(eqIndex + 1).trim();

      if (val.startsWith('"') || val.startsWith("'")) {
        const openingQuote = val.startsWith('"') ? '"' : "'";
        quoteChar = openingQuote;
        val = val.slice(1);
        if (
          val.endsWith(openingQuote) &&
          (val.length === 1 || !val.endsWith("\\" + openingQuote))
        ) {
          // Single-line quoted value
          val = val.slice(0, -1);
          if (quoteChar === '"') {
            val = val
              .replace(/\\n/g, "\n")
              .replace(/\\r/g, "\r")
              .replace(/\\t/g, "\t")
              .replace(/\\"/g, '"');
          }
          result[key] = val;
          quoteChar = null;
        } else {
          // Multiline value started
          inMultiLine = true;
          currentKey = key;
          currentValue = val;
        }
      } else {
        const hashIdx = val.indexOf("#");
        if (hashIdx !== -1) {
          val = val.slice(0, hashIdx).trim();
        }
        result[key] = val;
      }
    } else {
      if (line.endsWith(quoteChar!) && !line.endsWith("\\" + quoteChar)) {
        currentValue += "\n" + line.slice(0, -1);
        if (quoteChar === '"') {
          currentValue = currentValue
            .replace(/\\n/g, "\n")
            .replace(/\\r/g, "\r")
            .replace(/\\t/g, "\t")
            .replace(/\\"/g, '"');
        }
        if (currentKey) {
          result[currentKey] = currentValue;
        }
        inMultiLine = false;
        currentKey = null;
        quoteChar = null;
      } else {
        currentValue += "\n" + line;
      }
    }
  }

  return result;
}

/** The variables of the `.env` file at `envPath`; none when there is no such file. */
export async function loadDotenvFile(envPath: string): Promise<Record<string, string>> {
  if (!existsSync(envPath)) return {};
  return parseDotenv(await readFile(envPath, "utf8"));
}
