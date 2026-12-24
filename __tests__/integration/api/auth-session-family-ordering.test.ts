import sequelize from "@/config/db.js";
import { APP_SHORT_NAME } from "@/config/app-name.js";
import { models } from "@/infrastructure/db/models.js";
import { IssueRefreshToken } from "@/features/auth/application/use-cases/IssueRefreshToken.js";
import { RotateRefreshToken } from "@/features/auth/application/use-cases/RotateRefreshToken.js";
import { MembershipRepositorySequelize } from "@/features/auth/infrastructure/persistence/MembershipRepositorySequelize.js";
import { RefreshTokenRepositorySequelize } from "@/features/auth/infrastructure/persistence/RefreshTokenRepositorySequelize.js";
import { UserRepositorySequelize } from "@/features/auth/infrastructure/persistence/UserRepositorySequelize.js";
import { JwtTokenProvider } from "@/features/auth/infrastructure/providers/JwtTokenProvider.js";
import { RefreshTokenCrypto } from "@/features/auth/infrastructure/providers/RefreshTokenCrypto.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import { api, buildUserPayload } from "../helpers/test-utils.js";
import {
  createGate,
  openEveryGate,
  untilALockIsWaitedFor,
} from "../helpers/gate.js";

/**
 * ADR-0124. A session family rotates and ends one at a time: whichever of the two
 * comes second acts on what the first committed, so an ended family holds no token
 * that refreshes. One side is held inside its transaction while the other arrives.
 */

const COOKIE = `${APP_SHORT_NAME}_refresh`;

const cookieOf = (res: { headers: Record<string, unknown> }): string => {
  const cookies = (res.headers["set-cookie"] as string[] | undefined) ?? [];
  const match = cookies
    .map((c) => c.match(new RegExp(`^${COOKIE}=([^;]+)`)))
    .find(Boolean);
  if (!match) throw new Error("no refresh cookie");
  return match[1]!;
};

const refreshWith = (cookie: string) =>
  api.post("/api/v1/auth/refresh").set("Cookie", `${COOKIE}=${cookie}`);

const logoutWith = (cookie: string) =>
  api.post("/api/v1/auth/logout").set("Cookie", `${COOKIE}=${cookie}`);

const registered = async () => {
  const payload = buildUserPayload();
  const res = await api.post("/api/v1/auth/register").send(payload);
  expect(res.status).toBe(201);
  return {
    payload,
    userId: res.body.data.user.id as string,
    cookie: cookieOf(res),
  };
};

const liveTokens = (userId: string) =>
  models.RefreshToken.count({ where: { userId, revokedAt: null } });

/** The server's rotation, held once its transaction has read the token it rotates. */
const heldRotation = (cookie: string) => {
  const gate = createGate();
  class HeldMemberships extends MembershipRepositorySequelize {
    override async findByUserAndOrg(
      ...args: Parameters<MembershipRepositorySequelize["findByUserAndOrg"]>
    ) {
      const membership = await super.findByUserAndOrg(...args);
      await gate.pass();
      return membership;
    }
  }
  const tokens = new RefreshTokenRepositorySequelize();
  const hasher = new RefreshTokenCrypto();
  const limits = { unusedDays: 14, totalDays: 30 };
  const rotation = new RotateRefreshToken(
    tokens,
    new UserRepositorySequelize(),
    new HeldMemberships(),
    new JwtTokenProvider(),
    hasher,
    new IssueRefreshToken(tokens, hasher, limits),
    new SequelizeTransactionPort(),
    limits,
  ).execute({ rawToken: decodeURIComponent(cookie) });
  return { gate, rotation };
};

afterEach(openEveryGate);

describe("an ended session family holds no token that refreshes (ADR-0124)", () => {
  it("a logout ends the token a rotation was issuing when it arrived", async () => {
    const { userId, cookie } = await registered();
    const { gate, rotation } = heldRotation(cookie);
    await gate.reached;

    const logout = logoutWith(cookie).then((res) => res);
    await untilALockIsWaitedFor();
    gate.open();
    const [rotated, loggedOut] = await Promise.all([rotation, logout]);

    expect(loggedOut.status).toBe(200);
    expect(await liveTokens(userId)).toBe(0);
    expect((await refreshWith(rotated.rawRefreshToken)).status).toBe(401);
  });

  it("a spent cookie ends the token a rotation was issuing when it was presented", async () => {
    const { userId, cookie: spent } = await registered();
    const current = cookieOf(await refreshWith(spent));
    const { gate, rotation } = heldRotation(current);
    await gate.reached;

    const reuse = refreshWith(spent).then((res) => res);
    await untilALockIsWaitedFor();
    gate.open();
    const [rotated, refused] = await Promise.all([rotation, reuse]);

    expect(refused.status).toBe(401);
    expect(await liveTokens(userId)).toBe(0);
    expect((await refreshWith(rotated.rawRefreshToken)).status).toBe(401);
  });

  it("a rotation that waited for the family to end issues nothing", async () => {
    const { userId, cookie } = await registered();
    const row = await models.RefreshToken.findOne({ where: { userId } });
    const ending = await sequelize.transaction();
    let pending;
    try {
      await new RefreshTokenRepositorySequelize().revokeFamily(
        row!.familyId,
        ending,
      );
      pending = refreshWith(cookie).then((res) => res);
      await untilALockIsWaitedFor();
      await ending.commit();
    } catch (error) {
      await ending.rollback();
      throw error;
    }

    expect((await pending).status).toBe(401);
    expect(await models.RefreshToken.count({ where: { userId } })).toBe(1);
    expect(await liveTokens(userId)).toBe(0);
  });

  it("another session of the same user refreshes while one is held, and after it ends", async () => {
    const { payload, cookie } = await registered();
    const login = await api
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });
    const { gate, rotation } = heldRotation(cookie);
    await gate.reached;

    const during = await refreshWith(cookieOf(login));
    expect(during.status).toBe(200);

    gate.open();
    const rotated = await rotation;
    expect((await logoutWith(rotated.rawRefreshToken)).status).toBe(200);
    expect((await refreshWith(cookieOf(during))).status).toBe(200);
  });
});
