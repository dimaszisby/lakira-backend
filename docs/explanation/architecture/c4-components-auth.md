# C4 Level 3 — Components of the auth slice

`src/features/shared/auth/` is the largest slice and the one every other slice depends on. It is
also where multi-tenancy lives: organizations, memberships, and invites are auth concerns because
they decide _who may act in which tenant_.

```mermaid
graph TB
    subgraph http ["infrastructure/http — the edge"]
        router["router.ts<br/>organization.router.ts"]
        schema["schema.zod.ts<br/><small>validates + feeds OpenAPI</small>"]
        ctrl["controller.ts<br/>organization.controller.ts"]
        mw["authMiddleware<br/>requireOrgRole<br/>requireVerifiedEmail"]
    end

    subgraph app ["application — orchestration"]
        uc["use-cases/<br/><small>RegisterUser · LoginUser<br/>RotateRefreshToken · AcceptInvite<br/>SwitchOrganization · LeaveOrganization<br/>ChangePassword<br/>RequestEmailChange · ConfirmEmailChange<br/>VerifyEmail…</small>"]
        q["queries/<br/><small>GetProfile<br/>ListOrganizationMembers</small>"]
        ports["ports/<br/><small>TokenProvider · PasswordHasher<br/>TokenHasher · EmailSender</small>"]
    end

    subgraph dom ["domain — rules, no I/O"]
        ent["entities/<br/><small>AuthUser · Organization · Membership<br/>RefreshToken · OrganizationInvite…</small>"]
        repoif["repositories/<br/><small>interfaces only</small>"]
    end

    subgraph inf ["infrastructure — adapters"]
        repos["persistence/<br/><small>*RepositorySequelize</small>"]
        models["persistence/models/<br/><small>Sequelize models</small>"]
        prov["providers/<br/><small>JwtTokenProvider<br/>BcryptPasswordHasher<br/>Resend/Mailpit/ConsoleEmailSender<br/>loginLockout · credentialAttempts</small>"]
        maps["mappers/<br/><small>row ⇄ entity</small>"]
    end

    feature["<b>feature.ts</b><br/><small>manual DI — constructs everything</small>"]

    router --> schema --> ctrl --> uc
    router -.-> mw
    ctrl --> q
    uc --> repoif
    uc --> ports
    q --> repoif
    repoif -.->|implemented by| repos
    ports -.->|implemented by| prov
    repos --> maps --> ent
    repos --> models
    uc --> ent
    feature -.->|injects| ctrl

    classDef d fill:#0d7a5f,stroke:#0a5d48,color:#fff
    classDef a fill:#1f6feb,stroke:#1a4f8a,color:#fff
    classDef i fill:#6e7781,stroke:#4a5058,color:#fff
    classDef e fill:#8250df,stroke:#6639ac,color:#fff
    class ent,repoif d
    class uc,q,ports a
    class repos,models,prov,maps i
    class router,schema,ctrl,mw e
    class feature a
```

## The rule the picture encodes

Dependencies point **inward**. `domain/` imports nothing from the layers around it;
`application/` may import `domain/`; `infrastructure/` may import both. Nothing points outward.

The dotted edges are where that is enforced: `application/ports/` declares an interface, and
`infrastructure/providers/` implements it. A use case never imports `JwtTokenProvider` — it takes
a `TokenProvider`. That is what makes `LoginUser` unit-testable with no database, no Redis, and
no clock.

`feature.ts` is the only place the two halves meet. It constructs concrete adapters and injects
them — manual dependency injection, no container:

```ts
const repo = new UserRepositorySequelize();
const hasher = new BcryptPasswordHasher();
const token = new JwtTokenProvider();
const emailSender = overrides.emailSender ?? buildEmailSender();
```

The `overrides` parameter is the seam integration tests use to substitute a fake email sender
without touching the wiring.

## Why auth owns multi-tenancy

`Organization`, `Membership`, and `OrganizationInvite` are auth entities rather than a separate
slice because every one of them answers an authorisation question. A membership _is_ the
statement "this user may act in this organization with this role", which is what `requireOrgRole`
reads. Splitting them out would mean every request crossing a slice boundary to authorise itself.

Role lives on the membership, not the user, because the same person can own one organization and
be a member of another — see
[ADR-0030](../decisions/adr-0030-membership-role-replaces-users-role.md).

## Token handling

Four token types — refresh, password-reset, email-verification, email-change — share one shape: generate a
random value, email or return the raw token, and persist **only its SHA-256 hash**. A database
compromise yields no usable tokens
([ADR-0008](../decisions/adr-0008-hash-reset-tokens-never-store-raw.md)).

Refresh tokens add rotation with reuse detection. Each token belongs to a `family_id`; rotating
marks the old row `replaced_by_id`. Presenting an already-replaced token means it leaked, so the
whole family is revoked ([ADR-0019](../decisions/adr-0019-refresh-token-storage-and-rotation.md)).
A token revoked without being replaced is a session that ended (logout, a password reset or
change) and is refused without that alarm. An organization switch rotates the caller's token, in
its family, into the new organization, and ends no other session
([ADR-0120](../decisions/adr-0120-an-organization-switch-rotates-the-callers-session.md)). Leaving an
organization does the same, and ends the membership in that transaction
([ADR-0155](../decisions/adr-0155-anyone-but-the-last-owner-may-leave.md)). A password reset or change revokes
every token the user has, and a change issues the session making it a new one
([ADR-0097](../decisions/adr-0097-a-password-reset-or-change-ends-every-other-session.md)).

A session ends after 14 days unused, or 30 days after its sign-in, which is the issue date of its
family's first token. A refresh or a switch restarts the 14 days, never the 30
([ADR-0130](../decisions/adr-0130-a-session-ends-after-14-days-unused-or-30-in-total.md)).

A user lists their open sessions, one per family, and ends one or all the others with their current
password. Each ends through its own family's lock, so one that is refreshing at that moment ends too
([ADR-0131](../decisions/adr-0131-a-user-lists-and-ends-their-own-sessions.md)). An access token names its
session, and wrong passwords are counted per session, so none can keep another from being ended
([ADR-0148](../decisions/adr-0148-a-reset-ends-the-lockout-and-sessions-count-apart.md)).

An email-change token is minted by its job, not the request, so the raw token never travels on
the queue, and it is spent by one conditional update. The pending row keeps the old address, so
the notice reaches it even after a quick confirmation
([ADR-0099](../decisions/adr-0099-an-email-change-waits-for-the-new-address.md)).

## Known drift

This slice's `infrastructure/persistence/` is **flat** — eight `*RepositorySequelize.ts` files at
the top level, with only `models/` nested — while `metric` and `metric-log` nest theirs in
`{models, repositories, mappers}/`.

The diagram above draws that layout.
[ADR-0037](../decisions/adr-0037-resolve-canonical-ddd-layout-disagreement.md), which would have
nested this slice, was **Rejected** on 2026-12-14 (#320): the flat layout is the one in the code,
and no layout is asserted.
