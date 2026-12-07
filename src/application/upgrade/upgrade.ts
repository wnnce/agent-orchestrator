import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { NotFoundError, ValidationError } from "../../domain/errors.ts";
import type { HttpClient } from "../../platform/http/client.ts";
import {
  pickRelease,
  releaseChannelSchema,
  versionOfTag,
  type PublishedRelease,
  type ReleaseChannel,
} from "./channels.ts";

export const PACKAGE_NAME = "agent-orchestrator";

/**
 * The newest releases come first; a hundred reach back far enough to hold the newest of each
 * channel.
 */
const RELEASES_URL = "https://api.github.com/repos/wnnce/agent-orchestrator/releases?per_page=100";

const githubReleaseSchema = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.string() })),
});

/** The parts of a project repository's package.json the upgrade reads. */
const manifestSchema = z.looseObject({
  dependencies: z.record(z.string(), z.string()).optional(),
  agentOrchestrator: z.looseObject({ channel: releaseChannelSchema.optional() }).optional(),
});

export interface UpgradeDeps {
  readonly http: HttpClient;
  /** A GitHub token, which raises the API's rate limit for anonymous requests. */
  readonly githubToken?: string | undefined;
  /** Installs the dependencies of the repository at `dir`, updating its lockfile. */
  install(dir: string): Promise<void>;
}

export interface UpgradeOptions {
  /** The project repository, holding package.json. */
  readonly dir: string;
  /** Follow this channel from now on, instead of the one package.json names. */
  readonly channel?: ReleaseChannel | undefined;
  /** Find the release without changing anything. */
  readonly dryRun?: boolean | undefined;
}

export interface UpgradeResult {
  readonly channel: ReleaseChannel;
  readonly version: string;
  /** The dependency before and after the upgrade: release package URLs. */
  readonly from: string;
  readonly to: string;
  /** Whether package.json was (or, in a dry run, would be) changed. */
  readonly changed: boolean;
}

/** The releases published on GitHub, drafts and tags of other shapes left out. */
export async function listReleases(
  http: HttpClient,
  githubToken?: string,
): Promise<PublishedRelease[]> {
  const body = await http.json<unknown>(RELEASES_URL, {
    operation: "github.list_releases",
    headers: {
      accept: "application/vnd.github+json",
      ...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}),
    },
  });
  const releases: PublishedRelease[] = [];
  for (const release of z.array(githubReleaseSchema).parse(body)) {
    const version = versionOfTag(release.tag_name);
    if (release.draft || !version) continue;
    const asset = release.assets.find((a) => a.name === `${PACKAGE_NAME}-${version}.tgz`);
    releases.push({ version, packageUrl: asset?.browser_download_url });
  }
  return releases;
}

/**
 * Moves the repository's `agent-orchestrator` dependency to the newest release of its channel and
 * installs it. package.json names the channel in `agentOrchestrator.channel` (`latest` when
 * absent); the dependency itself is always a fixed release's URL, so the lockfile pins one
 * immutable package.
 */
export async function upgradePackage(
  options: UpgradeOptions,
  deps: UpgradeDeps,
): Promise<UpgradeResult> {
  const file = path.join(options.dir, "package.json");
  const raw = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  const manifest = manifestSchema.parse(raw);

  const from = manifest.dependencies?.[PACKAGE_NAME];
  if (!from) throw new ValidationError(`${file} has no ${PACKAGE_NAME} dependency`);
  if (!/^https?:\/\//.test(from)) {
    throw new ValidationError(
      `${PACKAGE_NAME} is "${from}", not a release package URL; replace it by hand to switch`,
    );
  }

  const savedChannel = manifest.agentOrchestrator?.channel;
  const channel = options.channel ?? savedChannel ?? "latest";
  const release = pickRelease(await listReleases(deps.http, deps.githubToken), channel);
  if (!release) throw new NotFoundError(`no release on the ${channel} channel yet`);
  if (!release.packageUrl) {
    throw new NotFoundError(`release v${release.version} has no ${PACKAGE_NAME} package attached`);
  }

  const saveChannel = options.channel !== undefined && options.channel !== savedChannel;
  const changed = from !== release.packageUrl || saveChannel;
  if (changed && !options.dryRun) {
    raw.dependencies = { ...manifest.dependencies, [PACKAGE_NAME]: release.packageUrl };
    if (saveChannel) raw.agentOrchestrator = { ...manifest.agentOrchestrator, channel };
    await writeFile(file, `${JSON.stringify(raw, null, 2)}\n`);
    await deps.install(options.dir);
  }
  return { channel, version: release.version, from, to: release.packageUrl, changed };
}
