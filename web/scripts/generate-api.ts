/**
 * Generates `src/api/schema.gen.ts` from `openapi.json`, which the backend exports with
 * `bun run generate:openapi`. `src/api/schema.test.ts` fails while the file is out of date.
 */
import path from "node:path";
import openapiTS, { astToString } from "openapi-typescript";

export const SPEC_FILE = path.resolve(import.meta.dir, "../openapi.json");
export const SCHEMA_FILE = path.resolve(import.meta.dir, "../src/api/schema.gen.ts");

const HEADER = "// Generated from openapi.json by `bun run generate:api`. Do not edit.\n\n";

export async function generateSchema(): Promise<string> {
  const spec = await Bun.file(SPEC_FILE).json();
  return HEADER + astToString(await openapiTS(spec, { alphabetize: true }));
}

if (import.meta.main) {
  await Bun.write(SCHEMA_FILE, await generateSchema());
  console.log(`wrote ${path.relative(process.cwd(), SCHEMA_FILE)}`);
}
