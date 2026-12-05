import type { AppConfig } from "../../platform/config/config.ts";
import type { SessionStream } from "../../core/session/stream.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type { SessionManager } from "../../core/session/index.ts";
import { FeishuChannel } from "./feishu/channel.ts";
import { TelegramChannel } from "./telegram/channel.ts";
import type { Channel } from "../../application/services/channels.ts";
import { WeComChannel } from "./wecom/channel.ts";

export interface ChannelDeps {
  readonly sessionStream: SessionStream;
  readonly sessionManager: SessionManager;
  readonly logger: Logger;
}

/** The chat channels enabled in `config`. */
export function createChannels(config: AppConfig, deps: ChannelDeps): Channel[] {
  const channels: Channel[] = [];
  const feishu = config.channels.feishu;
  if (feishu.enabled && feishu.appId && feishu.appSecret) {
    channels.push(
      new FeishuChannel(
        {
          appId: feishu.appId,
          appSecret: feishu.appSecret,
          ...(feishu.apiBaseUrl ? { apiBaseUrl: feishu.apiBaseUrl } : {}),
        },
        deps,
      ),
    );
  }
  const wecom = config.channels.wecom;
  if (wecom.enabled && wecom.botId && wecom.secret) {
    channels.push(
      new WeComChannel(
        {
          botId: wecom.botId,
          secret: wecom.secret,
          ...(wecom.wsUrl ? { wsUrl: wecom.wsUrl } : {}),
        },
        deps,
      ),
    );
  }
  const telegram = config.channels.telegram;
  if (telegram?.enabled && telegram.botToken) {
    channels.push(new TelegramChannel({ ...telegram, botToken: telegram.botToken }, deps));
  }
  return channels;
}
