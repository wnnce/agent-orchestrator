import { pipelineStatusAlerts } from "../../../src/listeners/index.ts";

/**
 * Notifies when one of this project's pipeline runs waits for confirmation, fails or completes.
 * Pipelines send no notifications of their own; a project that wants them adds a listener like
 * this one.
 */
export default pipelineStatusAlerts({ statuses: ["waiting_confirmation", "failed", "completed"] });
