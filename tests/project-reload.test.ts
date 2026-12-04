import { expect, test } from "bun:test";
import { ProjectReload } from "../src/application/project/reload.ts";

test("shares pending reloads by kind and continues in request order after a failure", async () => {
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const calls: string[] = [];
  const reloads = new ProjectReload("demo", {
    tasks: async () => {
      calls.push("tasks");
      started.resolve();
      await gate.promise;
      return 3;
    },
    hooks: async () => {
      calls.push("hooks");
      if (!calls.includes("pipelines")) throw new Error("scan failed");
      return 1;
    },
    listeners: async () => 0,
    pipelines: async () => {
      calls.push("pipelines");
      return 2;
    },
    extensions: async () => 0,
    memory: async () => 0,
  });
  reloads.start();

  const tasks = reloads.reload("tasks");
  const hooks = reloads.reload("hooks");
  const pipelines = reloads.reload("pipelines");
  const failure = Promise.allSettled([hooks, reloads.reload("hooks")]);
  try {
    await started.promise;
    expect(reloads.reload("tasks")).toBe(tasks);
    expect(calls).toEqual(["tasks"]);
  } finally {
    gate.resolve();
    await reloads.stop();
  }

  expect(await tasks).toBe(3);
  const error = {
    status: "rejected" as const,
    reason: expect.objectContaining({ message: "scan failed" }),
  };
  expect(await failure).toEqual([error, error]);
  expect(await pipelines).toBe(2);
  expect(calls).toEqual(["tasks", "hooks", "pipelines"]);

  reloads.start();
  try {
    expect(await reloads.reload("hooks")).toBe(1);
    expect(calls).toEqual(["tasks", "hooks", "pipelines", "hooks"]);
  } finally {
    await reloads.stop();
  }
});

test("stopping closes admission and drains accepted reloads while other projects remain independent", async () => {
  const gate = Promise.withResolvers<number>();
  const handlers = {
    tasks: async () => 1,
    hooks: async () => 2,
    listeners: async () => 3,
    pipelines: async () => 4,
    extensions: async () => 5,
    memory: async () => 6,
  };
  const first = new ProjectReload("first", { ...handlers, tasks: () => gate.promise });
  const second = new ProjectReload("second", handlers);
  first.start();
  second.start();
  const loading = first.reload("tasks");
  const queued = first.reload("hooks");
  let stopped = false;
  const stopping = first.stop().then(() => {
    stopped = true;
  });
  try {
    await expect(first.reload("tasks")).rejects.toMatchObject({ code: "service_unavailable" });
    expect(await second.reload("tasks")).toBe(1);
    expect(stopped).toBe(false);
  } finally {
    gate.resolve(7);
    await stopping;
    await second.stop();
  }
  expect(await loading).toBe(7);
  expect(await queued).toBe(2);
  expect(stopped).toBe(true);
});
