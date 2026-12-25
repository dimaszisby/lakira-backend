import { ConflictError } from "@/shared/domain/errors/DomainError.js";
import {
  RefreshToken,
  USER_AGENT_MAX_LENGTH,
} from "@/features/auth/domain/entities/RefreshToken.js";

const LIMITS = { unusedDays: 14, totalDays: 30 };

describe("RefreshToken entity", () => {
  const makeToken = (
    overrides: Partial<Parameters<typeof RefreshToken.fromPersistence>[0]> = {},
  ) =>
    RefreshToken.fromPersistence({
      id: "rt-1",
      userId: "user-1",
      organizationId: "org-1",
      familyId: "fam-1",
      tokenHash: "abc123",
      issuedAt: new Date("2026-01-01"),
      expiresAt: new Date("2026-01-31"),
      revokedAt: null,
      replacedById: null,
      userAgent: "Mozilla/5.0",
      ip: "127.0.0.1",
      ...overrides,
    });

  it("exposes all getters", () => {
    const rt = makeToken();
    expect(rt.id).toBe("rt-1");
    expect(rt.userId).toBe("user-1");
    expect(rt.familyId).toBe("fam-1");
    expect(rt.tokenHash).toBe("abc123");
    expect(rt.userAgent).toBe("Mozilla/5.0");
    expect(rt.ip).toBe("127.0.0.1");
    expect(rt.revokedAt).toBeNull();
    expect(rt.replacedById).toBeNull();
  });

  it("issue() creates a new token with generated id and familyId", () => {
    const rt = RefreshToken.issue("user-1", "hash-val", {
      limits: LIMITS,
      passwordVersion: 0,
    });
    expect(rt.userId).toBe("user-1");
    expect(rt.tokenHash).toBe("hash-val");
    expect(rt.id).toBeDefined();
    expect(rt.familyId).toBeDefined();
    expect(rt.revokedAt).toBeNull();
    expect(rt.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("issue() continues the session it is given", () => {
    const rt = RefreshToken.issue("user-1", "hash", {
      passwordVersion: 0,
      limits: LIMITS,
      continues: { familyId: "my-family", startedAt: new Date() },
    });
    expect(rt.familyId).toBe("my-family");
  });

  // #435 J4: the client writes it, at any length, and its column holds this much.
  it("issue() cuts the user agent to what is stored", () => {
    const issuedTo = (userAgent?: string) =>
      RefreshToken.issue("user-1", "hash", {
        passwordVersion: 0,
        limits: LIMITS,
        userAgent,
      }).userAgent;
    const longest = "A".repeat(USER_AGENT_MAX_LENGTH);

    expect(issuedTo(longest)).toBe(longest);
    expect(issuedTo(`${longest}B`)).toBe(longest);
    expect(issuedTo()).toBeNull();
  });

  // ADR-0130: 14 days unused, or 30 from the sign-in, whichever comes first.
  describe("session limits", () => {
    const SIGNED_IN = new Date("2026-01-01T00:00:00Z");
    const at = (iso: string) => new Date(`${iso}Z`);

    it.each([
      [
        "at sign-in, the unused limit",
        "2026-01-01T00:00:00",
        "2026-01-15T00:00:00",
      ],
      ["on day 16, both at once", "2026-01-17T00:00:00", "2026-01-31T00:00:00"],
      ["on day 29, the total", "2026-01-30T00:00:00", "2026-01-31T00:00:00"],
    ])("endOf() is, %s", (_label, issued, end) => {
      expect(RefreshToken.endOf(at(issued), SIGNED_IN, LIMITS)).toEqual(
        at(end),
      );
    });

    it.each([
      [
        "unused, a moment before 14 days",
        "2026-01-01T00:00:00",
        "2026-01-14T23:59:59",
        false,
      ],
      [
        "unused, at 14 days",
        "2026-01-01T00:00:00",
        "2026-01-15T00:00:00",
        true,
      ],
      [
        "used, a moment before 30 days",
        "2026-01-30T00:00:00",
        "2026-01-30T23:59:59",
        false,
      ],
      ["used, at 30 days", "2026-01-30T00:00:00", "2026-01-31T00:00:00", true],
    ])("isPastLimits() of a session %s", (_label, issued, now, past) => {
      // Stored with a later end, as a token from before the limits was.
      const rt = makeToken({
        issuedAt: at(issued),
        expiresAt: at("2026-06-01T00:00:00"),
      });
      expect(rt.isPastLimits(SIGNED_IN, LIMITS, at(now))).toBe(past);
    });
  });

  it("isRevoked() returns false when revokedAt is null", () => {
    expect(makeToken().isRevoked()).toBe(false);
  });

  it("isRevoked() returns true when revokedAt is set", () => {
    expect(makeToken({ revokedAt: new Date() }).isRevoked()).toBe(true);
  });

  it("isExpired() returns true when expiresAt is in the past", () => {
    const rt = makeToken({ expiresAt: new Date("2020-01-01") });
    expect(rt.isExpired()).toBe(true);
  });

  it("isExpired() returns false when expiresAt is in the future", () => {
    const rt = makeToken({
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    expect(rt.isExpired()).toBe(false);
  });

  it("markRevoked() sets revokedAt", () => {
    const rt = makeToken();
    const now = new Date("2026-01-15");
    rt.markRevoked(now);
    expect(rt.revokedAt).toEqual(now);
    expect(rt.isRevoked()).toBe(true);
  });

  it("replaceWith() sets replacedById", () => {
    const rt = makeToken();
    rt.replaceWith("rt-2");
    expect(rt.replacedById).toBe("rt-2");
  });

  it("replaceWith() throws when already replaced", () => {
    const rt = makeToken({ replacedById: "rt-2" });
    expect(() => rt.replaceWith("rt-3")).toThrow("already replaced");
  });

  // #320 Y46: a plain Error was answered as a 500.
  it("refuses a second replacement as a conflict", () => {
    const rt = makeToken({ replacedById: "rt-2" });
    expect(() => rt.replaceWith("rt-3")).toThrow(ConflictError);
  });
});
