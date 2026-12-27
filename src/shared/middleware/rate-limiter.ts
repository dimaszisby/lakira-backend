import { env } from "@/config/envManager.js";
import rateLimit, {
  type IncrementResponse,
  type Options,
  type Store,
} from "express-rate-limit";
import { Response, NextFunction, type RequestHandler } from "express";
import { redisClient } from "@/utils/redis-client.js";
import { withinDeadline } from "@/utils/redis-deadline.js";
import { FixedWindowCounts } from "@/utils/fixed-window-counts.js";
import { AuthRequest } from "@/types/request.context.js";
import logger from "@/utils/logger.js";
import { hashEmail } from "@/utils/email-hash.js";
import { clientIpKey, logClient } from "@/utils/client-ip.js";
import { sendError } from "@/shared/utils/error-envelope.js";

// Moved to `@/utils/client-ip.js` so a log line elsewhere names a client the
// same way (#317 Y3); re-exported for the limiters' callers and tests.
export { clientIpKey };

const noopRateLimiter: RequestHandler = (_req, _res, next) => next();
let disableNoticeLogged = false;

const maybeLogDisableNotice = () => {
  if (env.DISABLE_RATE_LIMITING && !disableNoticeLogged) {
    logger.info(
      "[RATE LIMITER] DISABLE_RATE_LIMITING=true — skipping throttling (contract tests / fuzzing runs).",
    );
    disableNoticeLogged = true;
  }
};

/** Who a limiter counted, as a log line may name them: ids and hashes only. */
type LimitSubject =
  | { userId: string }
  | { emailHash: string }
  | { client: string };

/** The client, as the limiter keyed it (#317 Y3, kit D-02). */
const byClient = (req: AuthRequest): LimitSubject => logClient(req.ip);

/** The user when there is one, else the client: what a per-user limiter counts. */
const byUser = (req: AuthRequest): LimitSubject =>
  req.user?.id ? { userId: req.user.id } : logClient(req.ip);

/**
 * The one way a limiter answers: log who was throttled, then the shared error
 * envelope — `429 {status: "fail", message}`. express-rate-limit sets the
 * `RateLimit-*` headers before it calls a handler, so they are kept. Every
 * limiter below spreads this into its options; `architecture.test.ts` fails on
 * one that does not (ADR-0057).
 *
 * The log line's message is fixed, and who was throttled goes in its metadata:
 * message text is never redacted, and it held the raw address (#317 Y3).
 */
const limitExceeded = (
  message: string,
  logMessage: string,
  subject: (req: AuthRequest) => LimitSubject,
): Pick<Options, "message" | "handler"> => ({
  message,
  handler: (req: AuthRequest, res: Response, _next: NextFunction, options) => {
    logger.warn(logMessage, subject(req));
    sendError(res, options.statusCode, message);
  },
});

/** What a limiter's store sends to Redis; `redisClient` is one. */
export type LimiterRedisClient = {
  /** Connected and not reconnecting: a command sent now is answered. */
  readonly isReady: boolean;
  eval(
    script: string,
    options: { keys: string[]; arguments: string[] },
  ): Promise<unknown>;
  decr(key: string): Promise<unknown>;
  del(key: string): Promise<unknown>;
};

/**
 * A fixed window that starts at the first hit, under the keys `rate-limit-redis`
 * 4.3.1 wrote and with its reply, so the counts already in Redis carry across. A
 * key left with no expiry starts a new window rather than counting on forever. Sent with `EVAL` on every hit: nothing is loaded ahead, so
 * building a store sends nothing, and nothing can reject unawaited (ADR-0121).
 */
const INCREMENT_SCRIPT = `
local windowMs = tonumber(ARGV[1])
local timeToExpire = redis.call("PTTL", KEYS[1])
if timeToExpire <= 0 then
  redis.call("SET", KEYS[1], 1, "PX", windowMs)
  return { 1, windowMs }
end
local totalHits = redis.call("INCR", KEYS[1])
return { totalHits, timeToExpire }
`.trim();

const toInt = (value: unknown): number =>
  typeof value === "number" ? value : Number.parseInt(String(value), 10);

/** The script's `{ hits, ms left }`, as express-rate-limit takes it. */
const parseIncrement = (reply: unknown): IncrementResponse => {
  if (!Array.isArray(reply) || reply.length !== 2) {
    throw new TypeError("Unexpected reply from the rate-limit script");
  }
  const [hits, msLeft] = reply.map(toInt);
  if (!Number.isFinite(hits) || !Number.isFinite(msLeft)) {
    throw new TypeError("Unexpected reply from the rate-limit script");
  }
  return { totalHits: hits!, resetTime: new Date(Date.now() + msLeft!) };
};

/**
 * Where the limiters of a process count. Shared, so a switch is one log line for
 * the process, not one per limiter, and never one per request (ADR-0121).
 */
export class StoreMode {
  private inMemory = false;

  /** Called on every call that counted in memory; logs only the switch. */
  toMemory(meta: Record<string, unknown>): void {
    if (this.inMemory) return;
    this.inMemory = true;
    logger.warn(
      "[RATE LIMITER] Redis not ready; counting in memory, per instance.",
      meta,
    );
  }

  /** Called on every call that counted in Redis; logs only the switch back. */
  toRedis(meta: Record<string, unknown>): void {
    if (!this.inMemory) return;
    this.inMemory = false;
    logger.info("[RATE LIMITER] Redis ready; counting in Redis again.", meta);
  }
}

const processStoreMode = new StoreMode();

/**
 * A limiter's store: counts in Redis while the client is ready, and in memory,
 * per instance, while it is not or a command fails, whatever `REDIS_REQUIRED`
 * says. `REDIS_REQUIRED` decides only whether the process stops after the
 * client's retry budget (ADR-0121). Each limiter counts under its own prefix:
 * with the library default, "rl:", the global limiter and an IP fallback wrote
 * the same key (register-rate-limiter D-07).
 */
export class RedisOrMemoryStore implements Store {
  readonly prefix: string;
  /** Counts in Redis are shared between instances; express-rate-limit reads it. */
  readonly localKeys = false;
  private windowMs = 60 * 1000;
  private readonly memory = new FixedWindowCounts(this.windowMs);

  constructor(
    private readonly name: string,
    private readonly client: LimiterRedisClient = redisClient,
    private readonly mode: StoreMode = processStoreMode,
  ) {
    this.prefix = `rl:${name}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
    this.memory.setWindow(options.windowMs);
  }

  async increment(key: string): Promise<IncrementResponse> {
    const reply = await this.inRedis((client) =>
      client.eval(INCREMENT_SCRIPT, {
        keys: [this.prefix + key],
        arguments: [String(this.windowMs)],
      }),
    );
    if (reply.counted) {
      try {
        const counted = parseIncrement(reply.value);
        this.mode.toRedis({ limiter: this.name });
        return counted;
      } catch (err) {
        this.mode.toMemory({ limiter: this.name, op: "increment", err });
      }
    } else {
      this.mode.toMemory({
        limiter: this.name,
        op: "increment",
        ...(reply.err !== undefined && { err: reply.err }),
      });
    }
    const { count, resetAt } = this.memory.hit(key);
    return { totalHits: count, resetTime: resetAt };
  }

  // Neither of these decides where the limiter counts: only increment does, so
  // the switch is logged by the call that counts.
  async decrement(key: string): Promise<void> {
    const reply = await this.inRedis((client) =>
      client.decr(this.prefix + key),
    );
    if (!reply.counted) this.memory.undo(key);
  }

  async resetKey(key: string): Promise<void> {
    // Both: a count left in memory from an outage is this key's too.
    this.memory.forget(key);
    await this.inRedis((client) => client.del(this.prefix + key));
  }

  /**
   * Runs a command when the client is ready, within `REDIS_COMMAND_DEADLINE_MS`;
   * never throws. A socket that stopped answering stays "ready" until it dies.
   */
  private async inRedis(
    command: (client: LimiterRedisClient) => Promise<unknown>,
  ): Promise<
    { counted: true; value: unknown } | { counted: false; err?: unknown }
  > {
    if (!this.client.isReady) return { counted: false };
    try {
      return {
        counted: true,
        value: await withinDeadline(command(this.client)),
      };
    } catch (err) {
      return { counted: false, err };
    }
  }
}

/** Under NODE_ENV=test the limiters count in express-rate-limit's own memory. */
const maybeCreateStore = (name: string) =>
  env.NODE_ENV === "test" ? undefined : new RedisOrMemoryStore(name);

export const createGlobalRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => clientIpKey(req.ip),
        store: maybeCreateStore("global"),
        windowMs: 15 * 60 * 1000,
        max: env.RATE_LIMIT_GLOBAL_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many requests, please try again later.",
          "[RATE LIMITER] Global limit hit",
          byClient,
        ),
      });

export const globalRateLimiter = createGlobalRateLimiter();

export const createUserRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => {
          return req.user?.id ? `user:${req.user.id}` : clientIpKey(req.ip);
        },
        store: maybeCreateStore("user"),
        windowMs: 15 * 60 * 1000,
        max: env.RATE_LIMIT_USER_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many requests, please try again later.",
          "[RATE LIMITER] User limit hit",
          byUser,
        ),
      });

export const userRateLimiter = createUserRateLimiter();

/**
 * The password change, the list of sessions, both ways to end one, and making an owner:
 * per user and session, with the user limiter's numbers. Under the user limiter a user's sessions
 * shared one budget, with every other write they made (ADR-0148).
 */
export const createCredentialRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => {
          if (!req.user?.id) return clientIpKey(req.ip);
          return req.sessionId
            ? `credential:${req.user.id}:${req.sessionId}`
            : `credential:${req.user.id}`;
        },
        store: maybeCreateStore("credential"),
        windowMs: 15 * 60 * 1000,
        max: env.RATE_LIMIT_USER_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many requests, please try again later.",
          "[RATE LIMITER] Credential limit hit",
          byUser,
        ),
      });

export const credentialRateLimiter = createCredentialRateLimiter();

export const createAnalyticsRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => {
          return req.user?.id
            ? `analytics:${req.user.id}`
            : clientIpKey(req.ip);
        },
        store: maybeCreateStore("analytics"),
        windowMs: 60 * 1000,
        max: env.RATE_LIMIT_ANALYTICS_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many visualization requests, slow down.",
          "[RATE LIMITER] Analytics limit hit",
          byUser,
        ),
      });

export const analyticsRateLimiter = createAnalyticsRateLimiter();

export const createSwitchOrgRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => {
          return req.user?.id
            ? `switch-org:${req.user.id}`
            : clientIpKey(req.ip);
        },
        store: maybeCreateStore("switch-org"),
        windowMs: 15 * 60 * 1000,
        max: env.RATE_LIMIT_SWITCH_ORG_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many organization switch requests, please try again later.",
          "[RATE LIMITER] Switch-org limit hit",
          byUser,
        ),
      });

export const switchOrgRateLimiter = createSwitchOrgRateLimiter();

// POST /auth/change-email sends mail to an address the caller names, so it has a
// budget of its own, per user per hour (credential-changes D-06, D-10).
export const createEmailChangeRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => {
          return req.user?.id
            ? `email-change:${req.user.id}`
            : clientIpKey(req.ip);
        },
        store: maybeCreateStore("email-change"),
        windowMs: 60 * 60 * 1000,
        max: env.RATE_LIMIT_EMAIL_CHANGE_USER_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many email change requests, please try again later.",
          "[RATE LIMITER] Email change limit hit",
          byUser,
        ),
      });

export const emailChangeRateLimiter = createEmailChangeRateLimiter();

// POST /organizations/:id/invites emails an address the caller names, so it has a
// budget of its own, per user per hour, as an email change does (#373 Y11).
export const createInviteRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => {
          return req.user?.id ? `invite:${req.user.id}` : clientIpKey(req.ip);
        },
        store: maybeCreateStore("invite"),
        windowMs: 60 * 60 * 1000,
        max: env.RATE_LIMIT_INVITE_USER_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many invitations, please try again later.",
          "[RATE LIMITER] Invite limit hit",
          byUser,
        ),
      });

export const inviteRateLimiter = createInviteRateLimiter();

const normalizeEmailKey = (email: unknown): string | null => {
  if (typeof email !== "string") return null;
  const trimmed = email.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

/**
 * `POST /auth/forgot-password`, per address, whoever asks. The window is no longer than a
 * reset link's life (`RESET_TOKEN_TTL_MINUTES`), so while a request is refused the newest
 * email still holds a working link, and the refusal says so, for every address alike
 * (ADR-0148).
 */
export const createPasswordResetEmailRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => {
          const email = normalizeEmailKey(
            (req.body as { email?: unknown } | undefined)?.email,
          );
          return email
            ? `password-reset:email:${hashEmail(email)}`
            : `password-reset:ip:${clientIpKey(req.ip)}`;
        },
        store: maybeCreateStore("password-reset-email"),
        windowMs: 15 * 60 * 1000,
        max: env.RATE_LIMIT_PASSWORD_RESET_EMAIL_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many password reset requests. If this address has an account, the link in the newest email still works.",
          "[RATE LIMITER] Password reset email limit hit",
          (req) => {
            const email = normalizeEmailKey(
              (req.body as { email?: unknown } | undefined)?.email,
            );
            // Never the address itself: a hash, as the key holds it.
            return email ? { emailHash: hashEmail(email) } : byClient(req);
          },
        ),
      });

export const passwordResetEmailRateLimiter =
  createPasswordResetEmailRateLimiter();

export const createPasswordResetIpRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string =>
          `password-reset-ip:${clientIpKey(req.ip)}`,
        store: maybeCreateStore("password-reset-ip"),
        windowMs: 60 * 60 * 1000,
        max: env.RATE_LIMIT_PASSWORD_RESET_IP_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many password reset requests, please try again later.",
          "[RATE LIMITER] Password reset IP limit hit",
          byClient,
        ),
      });

export const passwordResetIpRateLimiter = createPasswordResetIpRateLimiter();

export const createEmailVerificationEmailRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string => {
          const email =
            typeof req.user?.email === "string" ? req.user.email : null;
          return email
            ? `email-verification:email:${hashEmail(email)}`
            : `email-verification:ip:${clientIpKey(req.ip)}`;
        },
        store: maybeCreateStore("email-verification-email"),
        windowMs: 60 * 60 * 1000,
        max: env.RATE_LIMIT_EMAIL_VERIFICATION_EMAIL_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many verification email requests, please try again later.",
          "[RATE LIMITER] Email verification email limit hit",
          byUser,
        ),
      });

export const emailVerificationEmailRateLimiter =
  createEmailVerificationEmailRateLimiter();

export const createEmailVerificationIpRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string =>
          `email-verification-ip:${clientIpKey(req.ip)}`,
        store: maybeCreateStore("email-verification-ip"),
        windowMs: 60 * 60 * 1000,
        max: env.RATE_LIMIT_EMAIL_VERIFICATION_IP_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many verification email requests, please try again later.",
          "[RATE LIMITER] Email verification IP limit hit",
          byClient,
        ),
      });

export const emailVerificationIpRateLimiter =
  createEmailVerificationIpRateLimiter();

/**
 * `POST /auth/register` — unauthenticated, and every registration emails the
 * address it is given. Keyed by IP because an attacker chooses the address; one
 * hour, like the other email-sending limiters (ADR-0053, audit R1).
 */
export const createRegisterIpRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string =>
          `register-ip:${clientIpKey(req.ip)}`,
        store: maybeCreateStore("register-ip"),
        windowMs: 60 * 60 * 1000,
        max: env.RATE_LIMIT_REGISTER_IP_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many registration attempts, please try again later.",
          "[RATE LIMITER] Registration IP limit hit",
          byClient,
        ),
      });

export const registerIpRateLimiter = createRegisterIpRateLimiter();

/**
 * `POST /auth/login`, per client IP. It shared `userRateLimiter` with refresh and
 * logout: none has a user, so all three counted by IP in one bucket, and refreshes
 * spent the logins' budget (api-tooling-residuals D-08, audit X26). The per-email
 * lockout bounds guessing one account; this bounds an address.
 */
export const createLoginRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string =>
          `login:${clientIpKey(req.ip)}`,
        store: maybeCreateStore("login"),
        windowMs: 15 * 60 * 1000,
        max: env.RATE_LIMIT_LOGIN_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many login attempts, please try again later.",
          "[RATE LIMITER] Login limit hit",
          byClient,
        ),
      });

export const loginRateLimiter = createLoginRateLimiter();

/**
 * `POST /auth/refresh` and `POST /auth/logout`, per client IP: they run before any
 * user is known, the refresh token being checked by the handler (D-08).
 */
export const createAuthSessionRateLimiter = () =>
  env.DISABLE_RATE_LIMITING
    ? (maybeLogDisableNotice(), noopRateLimiter)
    : rateLimit({
        keyGenerator: (req: AuthRequest): string =>
          `auth-session:${clientIpKey(req.ip)}`,
        store: maybeCreateStore("auth-session"),
        windowMs: 15 * 60 * 1000,
        max: env.RATE_LIMIT_AUTH_SESSION_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        ...limitExceeded(
          "Too many requests, please try again later.",
          "[RATE LIMITER] Session limit hit",
          byClient,
        ),
      });

export const authSessionRateLimiter = createAuthSessionRateLimiter();
