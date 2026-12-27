import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import {
  createInviteRouter,
  createMembershipRouter,
  createOrganizationRouter,
} from "@/features/auth/infrastructure/http/organization.router.js";

type RouterDouble = {
  get: jest.Mock;
  post: jest.Mock;
  patch: jest.Mock;
  delete: jest.Mock;
  all: jest.Mock;
};

jest.mock("express", () => ({
  Router: jest.fn(
    (): RouterDouble => ({
      get: jest.fn(),
      post: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      all: jest.fn(),
    }),
  ),
}));

const { Router: RouterMock } = jest.requireMock("express") as {
  Router: jest.Mock;
};

// Named sentinels so the assertion reads as the chain it checks.
jest.mock("@/shared/middleware/rate-limiter.js", () => ({
  userRateLimiter: "userRateLimiter",
  inviteRateLimiter: "inviteRateLimiter",
  credentialRateLimiter: "credentialRateLimiter",
}));

jest.mock("@/shared/middleware/require-json-object.js", () => ({
  requireJsonObjectBody: jest.fn(() => "requireJsonObjectBody"),
}));

jest.mock("@/shared/middleware/validation.js", () => ({
  validate: jest.fn(() => "validate"),
}));

jest.mock("@/shared/middleware/method-guard.js", () => ({
  methodNotAllowed: jest.fn(() => "methodNotAllowed"),
}));

jest.mock("@/features/auth/infrastructure/http/authMiddleware.js", () => ({
  authMiddleware: "authMiddleware",
}));

jest.mock(
  "@/features/auth/infrastructure/http/requireVerifiedEmail.js",
  () => ({
    requireVerifiedEmail: "requireVerifiedEmail",
  }),
);

jest.mock(
  "@/features/auth/infrastructure/http/organization.controller.js",
  () => {
    const handlers = {
      createInvite: "createInvite",
      acceptInvite: "acceptInvite",
      removeMembership: "removeMembership",
      changeMemberRole: "changeMemberRole",
      makeOwner: "makeOwner",
      listMembers: "listMembers",
      listMyOrganizations: "listMyOrganizations",
      listInvites: "listInvites",
      cancelInvite: "cancelInvite",
    };
    return { createOrganizationController: jest.fn(() => handlers) };
  },
);

const routerFor = (create = createOrganizationRouter): RouterDouble => {
  create({} as any);
  return RouterMock.mock.results[RouterMock.mock.results.length - 1]
    .value as RouterDouble;
};

describe("organization router", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // #373 Y11: each invite mails an address the caller names, so the route has an
  // hourly per-user budget of its own, after authMiddleware sets the user and
  // before anything reads the body.
  it("puts the invite limiter after auth and the per-user limiter on POST /:id/invites", () => {
    const router = routerFor();
    const call = router.post.mock.calls.find(([p]) => p === "/:id/invites");

    expect(call).toEqual([
      "/:id/invites",
      "authMiddleware",
      "userRateLimiter",
      "inviteRateLimiter",
      "requireVerifiedEmail",
      "requireJsonObjectBody",
      "validate",
      "createInvite",
    ]);
  });

  // #514: neither mails anyone, so neither asks for a verified address or spends the
  // hourly invite budget.
  it("puts auth and the per-user limiter ahead of the list and the cancel", () => {
    expect(
      routerFor().get.mock.calls.find(([p]) => p === "/:id/invites"),
    ).toEqual([
      "/:id/invites",
      "authMiddleware",
      "userRateLimiter",
      "validate",
      "listInvites",
    ]);
    expect(routerFor(createInviteRouter).delete.mock.calls).toEqual([
      ["/:id", "authMiddleware", "userRateLimiter", "validate", "cancelInvite"],
    ]);
  });

  // #464: it asks for the password, so it is counted per session, as every route that does
  // (ADR-0148).
  it("puts the credential limiter after auth on POST /:id/make-owner", () => {
    expect(routerFor(createMembershipRouter).post.mock.calls).toEqual([
      [
        "/:id/make-owner",
        "authMiddleware",
        "credentialRateLimiter",
        "requireJsonObjectBody",
        "validate",
        "makeOwner",
      ],
    ]);
  });
});
