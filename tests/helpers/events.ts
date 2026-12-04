import {
  DOMAIN_EVENT_TYPES,
  MemoryEventBus,
  type DomainEvent,
  type DomainEventType,
} from "../../src/core/events/index.ts";
import { Logger } from "../../src/platform/observability/logger.ts";

/** An event bus for tests, logging nowhere. */
export function testEventBus(): MemoryEventBus {
  return new MemoryEventBus(new Logger({ sink: () => {} }));
}

/** Collects every event `bus` publishes for `projectId`, in order. */
export function recordEvents(
  bus: MemoryEventBus,
  projectId: string,
  types?: readonly DomainEventType[],
): DomainEvent[] {
  const events: DomainEvent[] = [];
  bus.subscribe(
    {
      projectId,
      types: types ?? DOMAIN_EVENT_TYPES,
    },
    (event) => events.push(event),
  );
  return events;
}
