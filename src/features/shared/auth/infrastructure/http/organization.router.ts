import { Router } from "express";
import { createOrganizationController } from "./organization.controller.js";
import type { AuthFeature } from "../../feature.js";
import { authMiddleware } from "./authMiddleware.js";
import { requireVerifiedEmail } from "./requireVerifiedEmail.js";
import {
  credentialRateLimiter,
  inviteRateLimiter,
  userRateLimiter,
} from "@/shared/middleware/rate-limiter.js";
import { validate } from "@/shared/middleware/validation.js";
import {
  createInviteSchema,
  acceptInviteSchema,
  changeMemberRoleSchema,
  makeOwnerSchema,
  removeMembershipSchema,
  listMembersSchema,
  listInvitesSchema,
  cancelInviteSchema,
  listMyOrganizationsSchema,
} from "./organization.schema.zod.js";
import { methodNotAllowed } from "@/shared/middleware/method-guard.js";
import { requireJsonObjectBody } from "@/shared/middleware/require-json-object.js";

export const createOrganizationRouter = (feature: AuthFeature) => {
  const controller = createOrganizationController(feature);
  const router = Router();

  router.get(
    "/",
    authMiddleware,
    userRateLimiter,
    validate(listMyOrganizationsSchema),
    controller.listMyOrganizations,
  );

  router.post(
    "/:id/invites",
    authMiddleware,
    userRateLimiter,
    // Its own hourly budget: each invite mails an address the caller names (#373 Y11).
    inviteRateLimiter,
    // An invite emails an address the caller names: only from a verified address
    // (#311, ADR-0101, amending ADR-0018 for this route).
    requireVerifiedEmail,
    requireJsonObjectBody(),
    validate(createInviteSchema),
    controller.createInvite,
  );

  router.get(
    "/:id/invites",
    authMiddleware,
    userRateLimiter,
    validate(listInvitesSchema),
    controller.listInvites,
  );

  router.get(
    "/:id/members",
    authMiddleware,
    userRateLimiter,
    validate(listMembersSchema),
    controller.listMembers,
  );

  router.all("/", methodNotAllowed(["GET"]));
  router.all("/:id/invites", methodNotAllowed(["GET", "POST"]));
  router.all("/:id/members", methodNotAllowed(["GET"]));

  return router;
};

export const createInviteRouter = (feature: AuthFeature) => {
  const controller = createOrganizationController(feature);
  const router = Router();

  router.post(
    "/accept",
    authMiddleware,
    userRateLimiter,
    requireJsonObjectBody(),
    validate(acceptInviteSchema),
    controller.acceptInvite,
  );

  // Ahead of `/:id`, which would read the word as an id.
  router.all("/accept", methodNotAllowed(["POST"]));

  router.delete(
    "/:id",
    authMiddleware,
    userRateLimiter,
    validate(cancelInviteSchema),
    controller.cancelInvite,
  );

  router.all("/:id", methodNotAllowed(["DELETE"]));

  return router;
};

export const createMembershipRouter = (feature: AuthFeature) => {
  const controller = createOrganizationController(feature);
  const router = Router();

  router.delete(
    "/:id",
    authMiddleware,
    userRateLimiter,
    validate(removeMembershipSchema),
    controller.removeMembership,
  );

  router.patch(
    "/:id",
    authMiddleware,
    userRateLimiter,
    requireJsonObjectBody(),
    validate(changeMemberRoleSchema),
    controller.changeMemberRole,
  );

  router.post(
    "/:id/make-owner",
    authMiddleware,
    credentialRateLimiter,
    requireJsonObjectBody(),
    validate(makeOwnerSchema),
    controller.makeOwner,
  );

  router.all("/:id", methodNotAllowed(["DELETE", "PATCH"]));
  router.all("/:id/make-owner", methodNotAllowed(["POST"]));

  return router;
};
