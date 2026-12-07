#!/usr/bin/env bun
/**
 * The `orchestrator` command. It runs from the directory of a project repository, whose
 * `orchestrator.config.ts` configures the service.
 */
import { parseArgs } from "node:util";
import { checkProjects } from "./application/project/check.ts";
import { releaseChannelSchema } from "./application/upgrade/channels.ts";
import { PACKAGE_NAME, upgradePackage } from "./application/upgrade/upgrade.ts";
import { startOrchestrator } from "./orchestrator.ts";
import { loadConfig } from "./platform/config/config.ts";
import { httpClient } from "./platform/http/client.ts";
import { migrateDatabase } from "./platform/persistence/migrate.ts";

const DEFAULT_CONFIG = "orchestrator.config.ts";

const USAGE = `Usage: orchestrator <command> [options]

Commands:
  start        start the service
  db migrate   apply the database migrations
  check        load the configuration and all project code without starting anything,
               and report what fails to load
  upgrade      move the ${PACKAGE_NAME} dependency in ./package.json to the newest release
               of its channel and install it

Options:
  -c, --config <file>          the service configuration (default: ${DEFAULT_CONFIG})
      --channel <latest|next>  upgrade: follow this channel from now on (default: the one in
                               package.json, else latest)
      --dry-run                upgrade: show the release without changing anything
  -h, --help                   show this help`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      config: { type: "string", short: "c", default: DEFAULT_CONFIG },
      channel: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const command = positionals.join(" ");
  if (values.help || !command) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }
  switch (command) {
    case "start":
      return start(values.config);
    case "db migrate":
      return migrate(values.config);
    case "check":
      return check(values.config);
    case "upgrade":
      return upgrade(values.channel, values["dry-run"]);
    default:
      console.error(`unknown command: ${command}\n\n${USAGE}`);
      return 2;
  }
}

async function start(configFile: string): Promise<number> {
  const orchestrator = await startOrchestrator(await loadConfig(configFile));
  const stopped = Promise.withResolvers<void>();
  const stop = () => void orchestrator.stop().then(stopped.resolve, stopped.reject);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await stopped.promise;
  return 0;
}

async function migrate(configFile: string): Promise<number> {
  const config = await loadConfig(configFile);
  if (!config.storage.databaseUrl) {
    console.error("storage.databaseUrl is not set; there is no database to migrate");
    return 1;
  }
  await migrateDatabase(config.storage.databaseUrl);
  console.log("database migrations applied");
  return 0;
}

async function check(configFile: string): Promise<number> {
  const report = await checkProjects(await loadConfig(configFile));
  for (const project of report.projects) {
    const { id, ...counts } = project;
    const summary = Object.entries(counts)
      .map(([kind, count]) => `${count} ${kind}`)
      .join(", ");
    console.log(`${id}: ${summary}`);
  }
  console.log(
    `shared: ${report.shared.listeners} listeners, ${report.shared.extensions} extensions`,
  );
  if (report.problems.length === 0) {
    console.log("no problems found");
    return 0;
  }
  console.error(`\n${report.problems.length} problems:`);
  for (const problem of report.problems) console.error(`- ${problem}`);
  return 1;
}

async function upgrade(channelOption: string | undefined, dryRun: boolean): Promise<number> {
  const parsed = releaseChannelSchema.optional().safeParse(channelOption);
  if (!parsed.success) {
    console.error(`--channel must be one of: ${releaseChannelSchema.options.join(", ")}`);
    return 2;
  }
  const channel = parsed.data;
  const result = await upgradePackage(
    { dir: process.cwd(), channel, dryRun },
    {
      http: httpClient,
      githubToken: process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
      install: installDependencies,
    },
  );
  const release = `v${result.version} (${result.channel})`;
  if (!result.changed) {
    console.log(`${PACKAGE_NAME} is already on ${release}`);
  } else if (dryRun) {
    console.log(`${PACKAGE_NAME} would move to ${release}: ${result.to}`);
  } else {
    console.log(
      `${PACKAGE_NAME} moved to ${release}; check it, then commit package.json and bun.lock`,
    );
  }
  return 0;
}

async function installDependencies(dir: string): Promise<void> {
  const install = Bun.spawn([process.execPath, "install"], {
    cwd: dir,
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await install.exited;
  if (code !== 0) throw new Error(`bun install failed with exit code ${code}`);
}

let exitCode: number;
try {
  exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
}
// The command owns the process: whatever is still open after it is done does not keep it.
process.exit(exitCode);
