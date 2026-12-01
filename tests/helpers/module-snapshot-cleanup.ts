import { afterAll } from "bun:test";
import { removeProjectModuleSnapshots } from "../../src/modules/project-modules.ts";

// Bun's test runner does not emit the process exit event.
afterAll(removeProjectModuleSnapshots);
