/**
 * Writes the gateway's OpenAPI document to `web/openapi.json`, where the web app generates its
 * API types from. `tests/openapi-document.test.ts` fails while the file is out of date.
 */
import path from "node:path";
import { buildContractDocument } from "../src/interfaces/gateway/openapi-document.ts";

export const OPENAPI_FILE = path.resolve(import.meta.dir, "../web/openapi.json");

export function serializeDocument(): string {
  return `${JSON.stringify(buildContractDocument(), null, 2)}\n`;
}

if (import.meta.main) {
  await Bun.write(OPENAPI_FILE, serializeDocument());
  console.log(`wrote ${path.relative(process.cwd(), OPENAPI_FILE)}`);
}
