import { Client, Pool, type PoolConfig } from "pg";
import { measure } from "../../observability/telemetry.ts";

/**
 * A `pg.Pool` whose SQL statements are client operations: `SELECT sessions`, `INSERT events`,
 * `BEGIN`. Drizzle sends plain queries through the pool and a transaction's through one of its
 * clients, both as promises; `pg-pool` itself calls its clients with callbacks. Measuring only
 * the promise form therefore measures each statement once.
 *
 * A span records the parameterized SQL; the values travel separately and are never recorded.
 * Waiting for a free connection is a `pg.pool.connect` operation of its own. Statements outside
 * any trace, e.g. those of polling loops, are not recorded.
 */
export class TracedPool extends Pool {
  constructor(config: PoolConfig) {
    super({ ...config, Client: TracedClient });
    const target = describeServer(config.connectionString);
    serverOf.set(this, target);
  }
}

class TracedClient extends Client {}

/** Where the database is, for span attributes; never the credentials. */
interface ServerAttributes {
  readonly "db.namespace"?: string;
  readonly "server.address"?: string;
  readonly "server.port"?: number;
}

const serverOf = new WeakMap<object, ServerAttributes>();

function describeServer(connectionString: string | undefined): ServerAttributes {
  if (!connectionString) return {};
  const url = URL.parse(connectionString);
  if (!url) return {};
  const database = url.pathname.replace(/^\//, "");
  return {
    ...(database ? { "db.namespace": decodeURIComponent(database) } : {}),
    ...(url.hostname ? { "server.address": url.hostname } : {}),
    ...(url.port ? { "server.port": Number(url.port) } : {}),
  };
}

/** A pool's server is known from its connection string; a client's from its own settings. */
function serverAttributes(owner: object): ServerAttributes {
  const known = serverOf.get(owner);
  if (known) return known;
  const { database, host, port } = owner as { database?: string; host?: string; port?: number };
  return {
    ...(database ? { "db.namespace": database } : {}),
    ...(host ? { "server.address": host } : {}),
    ...(port ? { "server.port": port } : {}),
  };
}

type QueryArgs = unknown[];

/** A promise-style call: no callback, and not a submittable such as a query stream. */
function isPromiseCall(args: QueryArgs): boolean {
  const first = args[0] as { submit?: unknown } | undefined;
  return typeof args.at(-1) !== "function" && !(first && typeof first.submit === "function");
}

function sqlOf(args: QueryArgs): string {
  const first = args[0];
  if (typeof first === "string") return first;
  const text = (first as { text?: unknown } | undefined)?.text;
  return typeof text === "string" ? text : "";
}

const MAX_SQL_LENGTH = 2_000;

/** `SELECT sessions`, from the statement's verb and its first table. */
export function describeSql(sql: string): { name: string; operation: string; table?: string } {
  const operation = /^\s*(\w+)/.exec(sql)?.[1]?.toUpperCase() ?? "QUERY";
  const table = /\b(?:from|into|update|join)\s+"?([A-Za-z_]\w*)"?/i.exec(sql)?.[1];
  return table
    ? { name: `${operation} ${table}`, operation, table }
    : { name: operation, operation };
}

function measureQuery(
  owner: object,
  query: (...args: QueryArgs) => unknown,
  self: object,
  args: QueryArgs,
): unknown {
  if (!isPromiseCall(args)) return query.apply(self, args);
  const sql = sqlOf(args);
  const { name, operation, table } = describeSql(sql);
  return measure(
    {
      name,
      category: "db.query",
      attributes: {
        "db.system.name": "postgresql",
        "db.operation.name": operation,
        ...(table ? { "db.collection.name": table } : {}),
        "db.query.text": sql.slice(0, MAX_SQL_LENGTH),
        ...serverAttributes(owner),
      },
    },
    async (scope) => {
      const result = (await query.apply(self, args)) as { rowCount?: number | null };
      if (typeof result?.rowCount === "number") {
        scope.setAttributes({ "db.response.returned_rows": result.rowCount });
      }
      return result;
    },
    { onlyInTrace: true },
  );
}

const poolQuery = Pool.prototype.query as (...args: QueryArgs) => unknown;
const poolConnect = Pool.prototype.connect as (...args: QueryArgs) => unknown;
const clientQuery = Client.prototype.query as (...args: QueryArgs) => unknown;

Object.assign(TracedPool.prototype, {
  query(this: TracedPool, ...args: QueryArgs) {
    return measureQuery(this, poolQuery, this, args);
  },
  connect(this: TracedPool, ...args: QueryArgs) {
    // Only a caller that will wait is worth an operation: a free connection is handed out at once.
    const waits = this.idleCount === 0 && this.totalCount >= (this.options.max ?? 10);
    if (!waits || !isPromiseCall(args)) return poolConnect.apply(this, args);
    return measure(
      { name: "pg.pool.connect", category: "db.query", attributes: { ...serverAttributes(this) } },
      () => poolConnect.apply(this, args) as Promise<unknown>,
      { onlyInTrace: true },
    );
  },
});

Object.assign(TracedClient.prototype, {
  query(this: TracedClient, ...args: QueryArgs) {
    return measureQuery(this, clientQuery, this, args);
  },
});
