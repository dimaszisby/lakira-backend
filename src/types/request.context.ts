import { Request } from "express";
import { UserDomain } from "@/types/domain/user.domain.js";

export type ValidatedBag = {
  body?: unknown;
  query?: unknown;
  params?: unknown;
};

export type MembershipInfo = {
  id: string;
  role: "owner" | "admin" | "member";
  organizationId: string;
  userId: string;
};

export interface AuthRequest extends Request {
  user?: UserDomain;
  organizationId?: string;
  membership?: MembershipInfo;
  /**
   * The password version the access token was signed under (ADR-0109). An organization
   * switch refuses a token whose version is behind the user's; the session it rotates
   * keeps its own refresh cookie's version (ADR-0120).
   */
  tokenPasswordVersion?: number;
  /**
   * The session the access token names, by its token family's id: what wrong passwords
   * are counted by, with the user (ADR-0148). Null for a token signed before it named one.
   */
  sessionId?: string | null;
}
