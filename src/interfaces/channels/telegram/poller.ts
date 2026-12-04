import { z } from "zod";
import { ServiceUnavailableError, TooManyRequestsError } from "../../../domain/errors.ts";
import type { Logger } from "../../../platform/observability/logger.ts";
import { apiErrorFields, TelegramApiError, type TelegramClient, type Wait } from "./client.ts";

const botSchema = z.object({
  id: z.int().positive(),
  username: z.string().optional(),
  active_usernames: z.array(z.string()).optional(),
});
const updateSchema = z.object({
  update_id: z.int().nonnegative(),
  message: z.unknown().optional(),
  stopped_message_generation: z.unknown().optional(),
});
const batchSchema = z.array(updateSchema);

export type TelegramBot = z.infer<typeof botSchema>;
export type TelegramUpdate = z.infer<typeof updateSchema>;

interface PollDeps {
  client: TelegramClient;
  logger: Logger;
  wait: Wait;
  onBot: (bot: TelegramBot) => void;
  onUpdate: (update: TelegramUpdate, bot: TelegramBot) => Promise<void>;
}

const LONG_POLL_SECONDS = 30;
const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

export async function pollTelegram(deps: PollDeps, signal: AbortSignal): Promise<void> {
  const { client, logger } = deps;
  let bot: TelegramBot | undefined;
  let offset: number | undefined;
  let backoffMs = MIN_BACKOFF_MS;
  while (!signal.aborted) {
    try {
      if (!bot) {
        const result = botSchema.safeParse(await client.call("getMe", {}, signal));
        if (!result.success) throw new TelegramApiError("getMe", undefined, "response");
        bot = result.data;
        deps.onBot(bot);
        await registerCommands(deps, signal);
      }
      const result = batchSchema.safeParse(
        await client.call(
          "getUpdates",
          {
            offset,
            timeout: LONG_POLL_SECONDS,
            allowed_updates: ["message", "stopped_message_generation"],
          },
          signal,
        ),
      );
      if (!result.success) throw new TelegramApiError("getUpdates", undefined, "response");
      for (const update of result.data.sort((a, b) => a.update_id - b.update_id)) {
        if (signal.aborted) return;
        if (offset !== undefined && update.update_id < offset) continue;
        await deps.onUpdate(update, bot);
        offset = update.update_id + 1;
      }
      // An empty poll confirmed the previous batch. Telegram may reassign update IDs after a week.
      if (!result.data.length) offset = undefined;
      backoffMs = MIN_BACKOFF_MS;
    } catch (error) {
      if (signal.aborted || error instanceof ServiceUnavailableError) return;
      if (error instanceof TelegramApiError && error.status === 409) {
        logger.error("telegram polling conflict; check for another poller or an active webhook");
        return;
      }
      const inboxFull = error instanceof TooManyRequestsError;
      const apiError = error instanceof TelegramApiError ? error : undefined;
      const status = apiError?.status;
      const retryable =
        inboxFull || (apiError && (status === undefined || status === 429 || status >= 500));
      if (!retryable) {
        logger.error("telegram polling stopped", apiErrorFields(error));
        return;
      }
      const delayMs = apiError?.retryAfterSeconds ? apiError.retryAfterSeconds * 1_000 : backoffMs;
      logger.warn("telegram polling will retry", {
        ...(inboxFull ? { kind: "inbox_full" } : apiErrorFields(error)),
        delayMs,
      });
      await deps.wait(delayMs, signal).catch((error) => {
        if (!signal.aborted) throw error;
      });
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
    }
  }
}

async function registerCommands({ client, logger }: PollDeps, signal: AbortSignal): Promise<void> {
  try {
    await client.call(
      "setMyCommands",
      {
        scope: { type: "all_private_chats" },
        commands: [
          { command: "cancel", description: "Cancel the current turn" },
          { command: "close", description: "Close this session" },
        ],
      },
      signal,
    );
  } catch (error) {
    if (!signal.aborted) logger.warn("telegram command registration failed", apiErrorFields(error));
  }
}
