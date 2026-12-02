import { expect, test } from "bun:test";
import { generateSchema, SCHEMA_FILE } from "../../scripts/generate-api";

test("schema.gen.ts matches openapi.json (run `bun run generate:api`)", async () => {
  expect(await Bun.file(SCHEMA_FILE).text()).toBe(await generateSchema());
}, 30_000);
