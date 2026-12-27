import { randomInt } from "node:crypto";
import { QueryTypes, type Sequelize } from "sequelize";
import {
  connect,
  type AuditSeed,
  type OwnedIds,
  type SeedMember,
} from "../audit-seed.js";

/** What one probe found. A failure is one line a person can act on. */
export type ProbeResult = { checks: number; failures: string[]; note?: string };

export type Answer = {
  status: number;
  headers: Headers;
  text: string;
  /** How long the answer took, in milliseconds. */
  ms: number;
};

export type Call = {
  method: string;
  path: string;
  token?: string;
  cookie?: string;
  /** Sent as it is when it is a string, so a body can hold what JSON.stringify drops. */
  body?: unknown;
  /** The whole `X-Forwarded-For`. The last address is the client, with TRUST_PROXY=1. */
  forwardedFor?: string;
};

/** Signed in, with the ids of what this member owns, a session of theirs included. */
export type SignedIn = SeedMember & {
  token: string;
  cookie: string;
  ids: OwnedIds & { session: string };
};

/**
 * An address of its own for each caller, from the range kept for tests (RFC 2544). A
 * limiter counts it from zero, so a run is not refused for what an earlier one sent.
 */
export const freshAddress = (): string =>
  `198.${randomInt(18, 20)}.${randomInt(256)}.${randomInt(1, 255)}`;

export class AuditClient {
  private readonly address = freshAddress();
  private readonly api: string;
  private readonly database: Sequelize;

  constructor(
    baseUrl: URL,
    readonly seed: AuditSeed,
  ) {
    this.api = `${baseUrl.origin}/api/v1`;
    this.database = connect(seed.connection);
  }

  async call(call: Call): Promise<Answer> {
    const started = performance.now();
    const response = await fetch(`${this.api}${call.path}`, {
      method: call.method,
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
      headers: {
        "x-forwarded-for": call.forwardedFor ?? this.address,
        ...(call.body === undefined
          ? {}
          : { "content-type": "application/json" }),
        ...(call.token ? { authorization: `Bearer ${call.token}` } : {}),
        ...(call.cookie ? { cookie: call.cookie } : {}),
      },
      body:
        call.body === undefined || typeof call.body === "string"
          ? call.body
          : JSON.stringify(call.body),
    });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      text,
      ms: performance.now() - started,
    };
  }

  /** One session. It also proves that the API serves the database the seed made. */
  async session(member: Pick<SeedMember, "key" | "email">) {
    const answer = await this.call({
      method: "POST",
      path: "/auth/login",
      body: { email: member.email, password: this.seed.password },
      forwardedFor: freshAddress(),
    });
    const cookie = answer.headers.getSetCookie()[0]?.split(";")[0];
    const data = answer.status === 200 ? JSON.parse(answer.text).data : {};
    const token: unknown = data.accessToken ?? data.token;
    if (typeof token !== "string" || !cookie) {
      throw new Error(
        `${member.key} could not sign in (${answer.status}). Is the API running on the seeded database? Start it with tmp/security/audit/api.env.`,
      );
    }
    return { token, cookie };
  }

  async signIn(member: SeedMember): Promise<SignedIn> {
    // Two sessions: the second is the one a route may end.
    await this.session(member);
    const { token, cookie } = await this.session(member);
    const [other] = await this.rows<{ family_id: string }>(
      "SELECT family_id FROM refresh_tokens WHERE user_id = $1 ORDER BY issued_at LIMIT 1",
      [member.id],
    );
    return {
      ...member,
      token,
      cookie,
      ids: { ...member.ids, session: other.family_id },
    };
  }

  async signInAll(): Promise<SignedIn[]> {
    const members: SignedIn[] = [];
    for (const member of this.seed.members) {
      members.push(await this.signIn(member));
    }
    return members;
  }

  async rows<Row extends object>(
    sql: string,
    bind: unknown[] = [],
  ): Promise<Row[]> {
    return this.database.query<Row>(sql, { bind, type: QueryTypes.SELECT });
  }

  async close(): Promise<void> {
    await this.database.close();
  }

  /** A fingerprint of every table, to show that refused requests changed no row. */
  async fingerprint(): Promise<Record<string, string>> {
    const tables = await this.rows<{ name: string }>(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
    );
    const parts = tables.map(
      ({ name }) =>
        `SELECT '${name}' AS name, count(*) || ' ' || coalesce(md5(string_agg(t::text, ',' ORDER BY t::text)), '') AS print FROM "${name}" t`,
    );
    const prints = await this.rows<{ name: string; print: string }>(
      parts.join(" UNION ALL "),
    );
    return Object.fromEntries(prints.map(({ name, print }) => [name, print]));
  }
}
