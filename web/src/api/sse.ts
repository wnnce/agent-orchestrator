const RETRY_MS = [1_000, 2_000, 5_000, 10_000];

export interface EventStreamOptions {
  /** Builds the URL on every (re)connect, e.g. to resume after the last seen sequence. */
  url: () => string;
  /** Named SSE events to listen to; unnamed `message` events are always delivered. */
  events?: readonly string[];
  onMessage: (data: unknown, event: string) => void;
  onOpen?: () => void;
  onClose?: () => void;
}

/** An EventSource that reconnects with backoff until closed. Returns the close function. */
export function openEventStream(options: EventStreamOptions): () => void {
  let source: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let closed = false;

  const deliver = (message: MessageEvent<string>) => {
    try {
      options.onMessage(JSON.parse(message.data), message.type);
    } catch (error) {
      console.warn("Dropped an unreadable stream message", error);
    }
  };

  function connect() {
    if (closed) return;
    source = new EventSource(options.url());
    source.onopen = () => {
      attempt = 0;
      options.onOpen?.();
    };
    source.onmessage = deliver;
    for (const name of options.events ?? []) source.addEventListener(name, deliver);
    source.onerror = () => {
      source?.close();
      source = null;
      options.onClose?.();
      if (closed) return;
      retryTimer = setTimeout(connect, RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]);
      attempt += 1;
    };
  }

  connect();
  return () => {
    closed = true;
    clearTimeout(retryTimer);
    source?.close();
    source = null;
  };
}
