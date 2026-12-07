import { z } from "zod";

/**
 * The releases a project repository follows: `latest` is the newest release, `next` the newest
 * build of all, prereleases (`-rc.N`) included.
 */
export const releaseChannelSchema = z.enum(["latest", "next"]);
export type ReleaseChannel = z.infer<typeof releaseChannelSchema>;

/** A published release of the package. */
export interface PublishedRelease {
  readonly version: string;
  /** The packed package attached to the release; undefined when it has none. */
  readonly packageUrl: string | undefined;
}

/** The tags `release.yml` publishes: `vX.Y.Z` and `vX.Y.Z-<prerelease>`. */
const RELEASE_TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/** The version a release tag names, or undefined for any other tag. */
export function versionOfTag(tag: string): string | undefined {
  return RELEASE_TAG.exec(tag)?.[1];
}

export function isPrerelease(version: string): boolean {
  return version.includes("-");
}

/**
 * The release a channel stands for. Semver orders 1.1.0-rc.3 < 1.1.0 < 1.1.1-rc.1, so `next` is
 * simply the highest version of all: a release newer than every prerelease is `next` as well,
 * and one older than the newest prerelease is not.
 */
export function pickRelease(
  releases: readonly PublishedRelease[],
  channel: ReleaseChannel,
): PublishedRelease | undefined {
  const candidates =
    channel === "latest" ? releases.filter((release) => !isPrerelease(release.version)) : releases;
  let newest: PublishedRelease | undefined;
  for (const release of candidates) {
    if (!newest || Bun.semver.order(release.version, newest.version) > 0) newest = release;
  }
  return newest;
}
