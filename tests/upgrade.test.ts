import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pickRelease, type PublishedRelease } from "../src/application/upgrade/channels.ts";
import { listReleases, upgradePackage } from "../src/application/upgrade/upgrade.ts";
import { HttpClient } from "../src/platform/http/client.ts";

const DOWNLOAD = "https://github.com/wnnce/agent-orchestrator/releases/download";

function packageUrl(version: string): string {
  return `${DOWNLOAD}/v${version}/agent-orchestrator-${version}.tgz`;
}

function releases(...versions: string[]): PublishedRelease[] {
  return versions.map((version) => ({ version, packageUrl: packageUrl(version) }));
}

/** A GitHub release as the API returns it. */
function githubRelease(tag: string, options: { draft?: boolean; asset?: boolean } = {}) {
  const version = tag.slice(1);
  return {
    tag_name: tag,
    draft: options.draft ?? false,
    assets:
      options.asset === false
        ? []
        : [
            {
              name: `agent-orchestrator-${version}.tgz`,
              browser_download_url: packageUrl(version),
            },
          ],
  };
}

/** An HttpClient answering the releases API with `body`, recording what was asked. */
function fakeGitHub(body: unknown) {
  const requests: Array<{ url: string; headers: Headers }> = [];
  const http = new HttpClient({
    transport: async (url, init) => {
      requests.push({ url, headers: new Headers(init.headers) });
      return Response.json(body);
    },
  });
  return { http, requests };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function repository(manifest: Record<string, unknown>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "upgrade-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return dir;
}

async function manifestOf(dir: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
}

describe("release channels", () => {
  test("latest is the highest release, prereleases left out", () => {
    expect(pickRelease(releases("1.0.0", "1.2.0-rc.1", "1.1.0", "1.0.1"), "latest")?.version).toBe(
      "1.1.0",
    );
  });

  test("next follows a release once it is newer than every prerelease", () => {
    expect(pickRelease(releases("1.1.0-rc.1", "1.1.0-rc.2"), "next")?.version).toBe("1.1.0-rc.2");
    expect(pickRelease(releases("1.1.0-rc.2", "1.1.0"), "next")?.version).toBe("1.1.0");
    expect(pickRelease(releases("1.1.0", "1.1.1-rc.1"), "next")?.version).toBe("1.1.1-rc.1");
  });

  test("prerelease numbers compare numerically", () => {
    expect(pickRelease(releases("1.1.0-rc.9", "1.1.0-rc.10"), "next")?.version).toBe("1.1.0-rc.10");
  });

  test("a channel without releases has none", () => {
    expect(pickRelease(releases("1.0.0-rc.1"), "latest")).toBeUndefined();
    expect(pickRelease([], "next")).toBeUndefined();
  });
});

describe("listing releases", () => {
  test("keeps release tags, leaves out drafts and other tags, and finds each package", async () => {
    const { http, requests } = fakeGitHub([
      githubRelease("v1.2.0", { draft: true }),
      githubRelease("v1.1.0"),
      githubRelease("v1.1.0-rc.1", { asset: false }),
      { tag_name: "nightly", draft: false, assets: [] },
    ]);

    expect(await listReleases(http, "secret")).toEqual([
      { version: "1.1.0", packageUrl: packageUrl("1.1.0") },
      { version: "1.1.0-rc.1", packageUrl: undefined },
    ]);
    expect(requests[0]!.headers.get("authorization")).toBe("Bearer secret");
  });

  test("asks anonymously without a token", async () => {
    const { http, requests } = fakeGitHub([]);
    await listReleases(http);
    expect(requests[0]!.headers.has("authorization")).toBe(false);
  });
});

describe("upgrading a project repository", () => {
  const github = () =>
    fakeGitHub([githubRelease("v1.1.1-rc.1"), githubRelease("v1.1.0"), githubRelease("v1.0.0")]);

  function installer() {
    const installed: string[] = [];
    return { installed, install: async (dir: string) => void installed.push(dir) };
  }

  test("moves the dependency to the newest release of the channel and installs it", async () => {
    const dir = await repository({
      name: "crew",
      dependencies: { "agent-orchestrator": packageUrl("1.0.0"), zod: "^4.0.0" },
    });
    const { installed, install } = installer();

    const result = await upgradePackage({ dir }, { http: github().http, install });

    expect(result).toEqual({
      channel: "latest",
      version: "1.1.0",
      from: packageUrl("1.0.0"),
      to: packageUrl("1.1.0"),
      changed: true,
    });
    expect(await manifestOf(dir)).toEqual({
      name: "crew",
      dependencies: { "agent-orchestrator": packageUrl("1.1.0"), zod: "^4.0.0" },
    });
    expect(installed).toEqual([dir]);
  });

  test("follows the channel package.json names", async () => {
    const dir = await repository({
      dependencies: { "agent-orchestrator": packageUrl("1.0.0") },
      agentOrchestrator: { channel: "next" },
    });
    const result = await upgradePackage({ dir }, { http: github().http, ...installer() });
    expect(result.version).toBe("1.1.1-rc.1");
  });

  test("saves a channel given on the command line", async () => {
    const dir = await repository({ dependencies: { "agent-orchestrator": packageUrl("1.0.0") } });
    await upgradePackage({ dir, channel: "next" }, { http: github().http, ...installer() });
    expect((await manifestOf(dir)).agentOrchestrator).toEqual({ channel: "next" });
  });

  test("changes nothing when already on the newest release", async () => {
    const dir = await repository({ dependencies: { "agent-orchestrator": packageUrl("1.1.0") } });
    const { installed, install } = installer();
    const result = await upgradePackage({ dir }, { http: github().http, install });
    expect(result.changed).toBe(false);
    expect(installed).toEqual([]);
  });

  test("a dry run reports the release without touching anything", async () => {
    const manifest = { dependencies: { "agent-orchestrator": packageUrl("1.0.0") } };
    const dir = await repository(manifest);
    const { installed, install } = installer();
    const result = await upgradePackage({ dir, dryRun: true }, { http: github().http, install });
    expect(result).toMatchObject({ version: "1.1.0", changed: true });
    expect(await manifestOf(dir)).toEqual(manifest);
    expect(installed).toEqual([]);
  });

  test("leaves a linked or workspace dependency alone", async () => {
    const dir = await repository({
      dependencies: { "agent-orchestrator": "link:agent-orchestrator" },
    });
    await expect(upgradePackage({ dir }, { http: github().http, ...installer() })).rejects.toThrow(
      "not a release package URL",
    );
  });

  test("fails clearly without a dependency, a release, or a package", async () => {
    const none = await repository({ dependencies: {} });
    await expect(
      upgradePackage({ dir: none }, { http: github().http, ...installer() }),
    ).rejects.toThrow("has no agent-orchestrator dependency");

    const dir = await repository({ dependencies: { "agent-orchestrator": packageUrl("1.0.0") } });
    const onlyRc = fakeGitHub([githubRelease("v1.1.0-rc.1")]).http;
    await expect(upgradePackage({ dir }, { http: onlyRc, ...installer() })).rejects.toThrow(
      "no release on the latest channel yet",
    );
    const noAsset = fakeGitHub([githubRelease("v1.1.0", { asset: false })]).http;
    await expect(upgradePackage({ dir }, { http: noAsset, ...installer() })).rejects.toThrow(
      "release v1.1.0 has no agent-orchestrator package attached",
    );
  });
});
