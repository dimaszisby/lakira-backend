import type { AuditClient, ProbeResult, SignedIn } from "./client.js";
import {
  isLeaving,
  operations,
  requestFor,
  withPassword,
  type IdKind,
  type Operation,
} from "./operations.js";

/**
 * LC-AUTHZ-01 and LC-AUTHZ-02, inside one organization. Who may call each route that
 * has a role rule, and that nobody can give themselves a role.
 */

type Role = "owner" | "admin" | "member";
const EVERYONE: Role[] = ["owner", "admin", "member"];

/** Who may: `.claude/rules/security.md`, and each use case. */
export const ALLOWED: Record<string, Role[]> = {
  "POST /organizations/{id}/invites": ["owner", "admin"],
  "GET /organizations/{id}/invites": ["owner", "admin"],
  "DELETE /invites/{id}": ["owner", "admin"],
  "GET /organizations/{id}/members": EVERYONE,
  "PATCH /memberships/{id}": ["owner"],
  "DELETE /memberships/{id}": ["owner"],
  "POST /memberships/{id}/make-owner": ["owner"],
  "GET /admin/_ping": ["owner", "admin"],
  // Into the caller's own organization.
  "POST /auth/switch-org": EVERYONE,
  // But the last owner. Asked at the end, of people who are there only for it.
  "POST /auth/leave-org": EVERYONE,
};

export const roles = async (client: AuditClient): Promise<ProbeResult> => {
  const members = (await client.signInAll()).filter(({ org }) => org === "a");
  const failures: string[] = [];
  let checks = 0;

  const idFor = (kind: IdKind, caller: SignedIn): string => {
    if (kind === "membership") return client.seed.spareMemberships.a[0];
    if (kind === "invite") return client.seed.spareInvites[caller.role];
    return caller.ids[kind];
  };
  const isDelete = ({ method }: Operation) => Number(method === "DELETE");

  // Deletions last: every other route needs the spare member.
  const ruled = operations()
    .filter(({ signedIn, statuses }) => signedIn && statuses.includes("403"))
    .toSorted((a, b) => isDelete(a) - isDelete(b));
  for (const operation of ruled) {
    checks += 1;
    if (!ALLOWED[operation.label]) {
      failures.push(
        `${operation.label} can answer 403, and scripts/security/probes/roles.ts does not say who may call it`,
      );
      continue;
    }
    if (isLeaving(operation)) continue;
    // Refused roles first, so what an allowed one changes is still there.
    for (const caller of members.toReversed()) {
      checks += 1;
      const answer = await client.call({
        ...requestFor(
          operation,
          ({ kind }) => idFor(kind, caller),
          withPassword(operation, client.seed.password),
        ),
        token: caller.token,
        cookie: caller.cookie,
      });
      const allowed = ALLOWED[operation.label].includes(caller.role);
      if (allowed ? answer.status >= 300 : answer.status !== 403) {
        failures.push(
          `${operation.label} by ${caller.key}: answered ${answer.status}, and ${allowed ? "should work" : "should be 403"}`,
        );
      }
    }
  }

  // The profile route ignores a field it does not know, so the database is the judge.
  const [, admin, member] = members;
  await client.call({
    method: "PUT",
    path: "/auth/profile",
    body: { role: "owner", organizationId: member.ids.organization },
    token: member.token,
  });
  checks += 1;
  const invite = await client.call({
    method: "POST",
    path: `/organizations/${admin.ids.organization}/invites`,
    body: { email: "new-owner@audit.example.com", role: "owner" },
    token: admin.token,
  });
  if (invite.status !== 400) {
    failures.push(
      `An admin inviting an owner: answered ${invite.status}, and should be 400`,
    );
  }
  const held = await client.rows<{ id: string; role: string }>(
    "SELECT id, role FROM memberships WHERE id = ANY($1)",
    [members.map(({ ids }) => ids.membership)],
  );
  for (const { key, role, ids } of members) {
    checks += 1;
    if (held.find(({ id }) => id === ids.membership)?.role !== role) {
      failures.push(`${key} no longer has the role it was seeded with`);
    }
  }

  // Each role may leave, but the last owner. The two who leave are there only for this.
  const { ids, ...owner } = members.find(({ role }) => role === "owner")!;
  const leaving = [
    { ...owner, membership: ids.membership, status: 400, left: 1 },
    ...client.seed.leavers.map((one) => ({ ...one, status: 200, left: 0 })),
  ];
  for (const { membership, status, left, ...person } of leaving) {
    checks += 1;
    const answer = await client.call({
      method: "POST",
      path: "/auth/leave-org",
      body: { organizationId: ids.organization },
      ...(await client.session(person)),
    });
    const found = await client.rows(
      "SELECT id FROM memberships WHERE id = $1",
      [membership],
    );
    if (answer.status !== status || found.length !== left) {
      failures.push(
        `POST /auth/leave-org by ${person.key}: answered ${answer.status} with ${found.length} memberships left, and should be ${status} with ${left}`,
      );
    }
  }

  return { checks, failures };
};
