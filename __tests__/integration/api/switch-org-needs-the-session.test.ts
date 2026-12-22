import {
  api,
  authHeader,
  createTestUser,
  sessionCookieOf,
  uniqueName,
} from "../helpers/test-utils.js";
import { models } from "@/infrastructure/db/models.js";

/**
 * K3 of the dated run of 2026-12-16 (ADR-0120, advisory GHSA-c85h-hc5g-2hcg). A switch
 * of organization was authenticated by the access token alone: it minted a new 30-day
 * refresh session for whoever held one, and ended every session the user had. It now
 * rotates the caller's own refresh cookie, within its family, and ends no other session.
 */

/** A second organization the user is an active member of. */
const secondOrganizationFor = async (userId: string) => {
  const org = await models.Organization.create({
    name: "Second",
    slug: uniqueName("second").toLowerCase(),
  });
  await models.Membership.create({
    userId,
    organizationId: org.id,
    role: "member",
    status: "active",
    joinedAt: new Date(),
  });
  return org.id as string;
};

const login = async (email: string, password: string) => {
  const res = await api.post("/api/v1/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  return { token: res.body.data.token as string, cookie: sessionCookieOf(res) };
};

const switchOrg = (token: string, organizationId: string, cookie?: string) => {
  const req = api
    .post("/api/v1/auth/switch-org")
    .set("Authorization", authHeader(token));
  return (cookie ? req.set("Cookie", cookie) : req).send({ organizationId });
};

const refreshWith = (cookie: string) =>
  api.post("/api/v1/auth/refresh").set("Cookie", cookie);

/** The organization an access token is scoped to: its `organizationId` claim. */
const organizationIdOf = (token: string): string =>
  (
    JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
      organizationId: string;
    }
  ).organizationId;

const tokensOf = (userId: string) =>
  models.RefreshToken.findAll({ where: { userId } });

describe("POST /auth/switch-org rotates the caller's own session (ADR-0120)", () => {
  // The audit's case: a bearer token alone, switching to the caller's own organization,
  // answered 200 with a 30-day refresh cookie.
  it("refuses an access token without the refresh cookie, and sets none", async () => {
    const { token, user } = await createTestUser();
    const [membership] = await models.Membership.findAll({
      where: { userId: user.id },
    });

    const res = await switchOrg(token, membership!.organizationId);

    expect(res.status).toBe(401);
    expect(res.headers["set-cookie"]).toBeUndefined();
    // Nothing was minted, nothing revoked: the registration's session is the only one.
    const tokens = await tokensOf(user.id);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]!.revokedAt).toBeNull();
  });

  it("rotates the caller's session into the organization, and leaves the other session", async () => {
    const { token, user, cookie, payload } = await createTestUser();
    const other = await login(payload.email, payload.password);
    const targetOrgId = await secondOrganizationFor(user.id);

    const res = await switchOrg(token, targetOrgId, cookie);

    expect(res.status).toBe(200);
    const switchedCookie = sessionCookieOf(res);
    const tokens = await tokensOf(user.id);
    expect(tokens).toHaveLength(3);
    // Told apart by their links, not their timestamps: the registration's token was
    // rotated away into the switched one, in its own family.
    const registered = tokens.find((t) => t.replacedById !== null);
    const switched = tokens.find((t) => t.id === registered?.replacedById);
    const otherSession = tokens.find((t) => t !== registered && t !== switched);
    expect(registered!.revokedAt).not.toBeNull();
    expect(switched!.familyId).toBe(registered!.familyId);
    expect(switched!.organizationId).toBe(targetOrgId);
    expect(switched!.revokedAt).toBeNull();
    // The login's session, another device, is untouched and still refreshes.
    expect(otherSession!.revokedAt).toBeNull();
    expect((await refreshWith(other.cookie)).status).toBe(200);
    // The switched session refreshes in the new organization, and the access token
    // the switch answered is scoped to it.
    expect(organizationIdOf(res.body.data.token as string)).toBe(targetOrgId);
    expect((await refreshWith(switchedCookie)).status).toBe(200);
  });

  it("refuses an organization the user is not a member of, and leaves the session", async () => {
    const { token, user, cookie } = await createTestUser();
    const stranger = await createTestUser();
    const [theirs] = await models.Membership.findAll({
      where: { userId: stranger.user.id },
    });

    const res = await switchOrg(token, theirs!.organizationId, cookie);

    expect(res.status).toBe(403);
    expect(res.headers["set-cookie"]).toBeUndefined();
    const tokens = await tokensOf(user.id);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]!.revokedAt).toBeNull();
    expect((await refreshWith(cookie)).status).toBe(200);
  });

  it("refuses a cookie whose session was logged out, minting nothing", async () => {
    const { token, user, cookie } = await createTestUser();
    const [membership] = await models.Membership.findAll({
      where: { userId: user.id },
    });
    const loggedOut = await api
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie);
    expect(loggedOut.status).toBe(200);

    const res = await switchOrg(token, membership!.organizationId, cookie);

    expect(res.status).toBe(401);
    expect(res.headers["set-cookie"]).toBeUndefined();
    const tokens = await tokensOf(user.id);
    expect(tokens).toHaveLength(1);
  });

  it("treats a cookie already rotated away as reuse, ending its family", async () => {
    const { token, user, cookie } = await createTestUser();
    const targetOrgId = await secondOrganizationFor(user.id);
    const first = await switchOrg(token, targetOrgId, cookie);
    expect(first.status).toBe(200);
    const switchedCookie = sessionCookieOf(first);

    const replayed = await switchOrg(token, targetOrgId, cookie);

    expect(replayed.status).toBe(401);
    expect(replayed.headers["set-cookie"]).toBeUndefined();
    // The family the replayed cookie came from is over, its newest token with it.
    expect((await refreshWith(switchedCookie)).status).toBe(401);
  });

  it("refuses another user's cookie, and leaves that user's session working", async () => {
    const caller = await createTestUser();
    const victim = await createTestUser();
    const [membership] = await models.Membership.findAll({
      where: { userId: caller.user.id },
    });

    const res = await switchOrg(
      caller.token,
      membership!.organizationId,
      victim.cookie,
    );

    expect(res.status).toBe(401);
    expect(res.headers["set-cookie"]).toBeUndefined();
    const victimTokens = await tokensOf(victim.user.id);
    expect(victimTokens).toHaveLength(1);
    expect(victimTokens[0]!.revokedAt).toBeNull();
    expect((await refreshWith(victim.cookie)).status).toBe(200);
  });
});
