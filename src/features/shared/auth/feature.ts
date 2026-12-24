import { env } from "@/config/envManager.js";
import { redisClient } from "@/utils/redis-client.js";
import logger from "@/utils/logger.js";
import { QUEUES } from "@/shared/application/messaging/job-routes.js";
import { runOnceThenSend } from "@/shared/application/messaging/run-once-then-send.js";
import {
  reserveLoginAttempt,
  resetLockout,
  type LockoutRedisClient,
} from "./infrastructure/providers/loginLockout.js";
import { UserRepositorySequelize } from "./infrastructure/persistence/UserRepositorySequelize.js";
import { PasswordResetTokenRepositorySequelize } from "./infrastructure/persistence/PasswordResetTokenRepositorySequelize.js";
import { RefreshTokenRepositorySequelize } from "./infrastructure/persistence/RefreshTokenRepositorySequelize.js";
import { EmailVerificationTokenRepositorySequelize } from "./infrastructure/persistence/EmailVerificationTokenRepositorySequelize.js";
import { EmailChangeTokenRepositorySequelize } from "./infrastructure/persistence/EmailChangeTokenRepositorySequelize.js";
import { BcryptPasswordHasher } from "./infrastructure/providers/BcryptPasswordHasher.js";
import type { PasswordHasher } from "./application/ports/PasswordHasher.js";
import { JwtTokenProvider } from "./infrastructure/providers/JwtTokenProvider.js";
import { ConsoleEmailSender } from "./infrastructure/providers/ConsoleEmailSender.js";
import { ResendEmailSender } from "./infrastructure/providers/ResendEmailSender.js";
import { MailpitEmailSender } from "./infrastructure/providers/MailpitEmailSender.js";
import {
  EMAIL_JOB_STALE_AFTER_MS,
  TimeoutEmailSender,
} from "./infrastructure/providers/TimeoutEmailSender.js";
import { EmailSender } from "./application/ports/EmailSender.js";
import type { LoginAttemptsPort } from "./application/ports/LoginAttemptsPort.js";
import { OrganizationRepositorySequelize } from "./infrastructure/persistence/OrganizationRepositorySequelize.js";
import { MembershipRepositorySequelize } from "./infrastructure/persistence/MembershipRepositorySequelize.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import { RegisterUser } from "./application/use-cases/RegisterUser.js";
import { LoginUser } from "./application/use-cases/LoginUser.js";
import { GetProfile } from "./application/queries/GetProfile.js";
import { UpdateProfile } from "./application/use-cases/UpdateProfile.js";
import { ChangePassword } from "./application/use-cases/ChangePassword.js";
import { ConfirmCurrentPassword } from "./application/use-cases/ConfirmCurrentPassword.js";
import type { CredentialAttemptsPort } from "./application/ports/CredentialAttemptsPort.js";
import { credentialAttemptCounter } from "./infrastructure/providers/credentialAttempts.js";
import { RequestPasswordReset } from "./application/use-cases/RequestPasswordReset.js";
import { ResetPassword } from "./application/use-cases/ResetPassword.js";
import { RequestEmailVerification } from "./application/use-cases/RequestEmailVerification.js";
import { VerifyEmail } from "./application/use-cases/VerifyEmail.js";
import { IssueRefreshToken } from "./application/use-cases/IssueRefreshToken.js";
import { RotateRefreshToken } from "./application/use-cases/RotateRefreshToken.js";
import { RevokeRefreshTokenFamily } from "./application/use-cases/RevokeRefreshTokenFamily.js";
import { SwitchOrganization } from "./application/use-cases/SwitchOrganization.js";
import { ListSessions } from "./application/queries/ListSessions.js";
import { EndSession } from "./application/use-cases/EndSession.js";
import { EndOtherSessions } from "./application/use-cases/EndOtherSessions.js";
import { InviteUserToOrganization } from "./application/use-cases/InviteUserToOrganization.js";
import { AcceptInvite } from "./application/use-cases/AcceptInvite.js";
import { RemoveMembership } from "./application/use-cases/RemoveMembership.js";
import { ChangeMemberRole } from "./application/use-cases/ChangeMemberRole.js";
import { ListOrganizationMembers } from "./application/queries/ListOrganizationMembers.js";
import { ListUserOrganizations } from "./application/queries/ListUserOrganizations.js";
import { OrganizationInviteRepositorySequelize } from "./infrastructure/persistence/OrganizationInviteRepositorySequelize.js";
import { RefreshTokenCrypto } from "./infrastructure/providers/RefreshTokenCrypto.js";
import { LinkTokenCrypto } from "./infrastructure/providers/LinkTokenCrypto.js";
import { buildPasswordResetEmail } from "./infrastructure/email/templates/password-reset.js";
import { buildEmailVerificationEmail } from "./infrastructure/email/templates/email-verification.js";
import { buildOrganizationInviteEmail } from "./infrastructure/email/templates/organization-invite.js";
import { ScheduleEmailVerification } from "./application/use-cases/ScheduleEmailVerification.js";
import { SendVerificationEmailHandler } from "./application/use-cases/SendVerificationEmailHandler.js";
import { SendPasswordResetEmailHandler } from "./application/use-cases/SendPasswordResetEmailHandler.js";
import { SendInviteEmailHandler } from "./application/use-cases/SendInviteEmailHandler.js";
import { RequestEmailChange } from "./application/use-cases/RequestEmailChange.js";
import { SendEmailChangeEmailHandler } from "./application/use-cases/SendEmailChangeEmailHandler.js";
import { ConfirmEmailChange } from "./application/use-cases/ConfirmEmailChange.js";
import { ScheduleAccountNotice } from "./application/use-cases/ScheduleAccountNotice.js";
import { SendAccountNotice } from "./application/use-cases/SendAccountNotice.js";
import { SendAccountNoticeHandler } from "./application/use-cases/SendAccountNoticeHandler.js";
import { buildEmailChangeConfirmEmail } from "./infrastructure/email/templates/email-change-confirm.js";
import { buildEmailChangeNoticeEmail } from "./infrastructure/email/templates/email-change-notice.js";
import { buildPasswordChangedEmail } from "./infrastructure/email/templates/password-changed.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import { NoopMessageQueue } from "@/shared/infrastructure/queue/NoopMessageQueue.js";
import { SequelizeMessageIdempotency } from "@/shared/infrastructure/queue/SequelizeMessageIdempotency.js";
import { runInBackground } from "@/utils/background-tasks.js";

const buildEmailSender = (): EmailSender => {
  if (env.EMAIL_PROVIDER === "resend") {
    if (!env.RESEND_API_KEY) {
      throw new Error(
        "EMAIL_PROVIDER=resend requires RESEND_API_KEY to be set.",
      );
    }
    return new ResendEmailSender(env.RESEND_API_KEY, env.EMAIL_FROM);
  }
  if (env.EMAIL_PROVIDER === "mailpit") {
    return new MailpitEmailSender(env.MAILPIT_URL, env.EMAIL_FROM);
  }
  return new ConsoleEmailSender();
};

export type AuthFeatureOverrides = {
  emailSender?: EmailSender;
  lockoutRedis?: LockoutRedisClient;
  /**
   * Where the auth emails are queued (verification, password reset, invite,
   * email change, account notices); the server passes its publisher.
   */
  messageQueue?: MessageQueuePort;
  idempotency?: MessageIdempotencyPort;
  /** For tests that hold a password check open while another request commits. */
  passwordHasher?: PasswordHasher;
};

export const buildAuthFeature = (overrides: AuthFeatureOverrides = {}) => {
  const lockoutRedis: LockoutRedisClient =
    overrides.lockoutRedis ?? redisClient;
  // LoginUser reserves each sign-in attempt before it judges it, and clears the
  // count on a verified password (#386, ADR-0116).
  const loginAttempts: LoginAttemptsPort = {
    reserve: (email) => reserveLoginAttempt(email, lockoutRedis),
    reset: (email) => resetLockout(email, lockoutRedis),
  };
  // Wrong current passwords at the credential routes, per user, on the same
  // store (credential-changes D-04). ConfirmCurrentPassword reserves and clears.
  const credentialAttemptsPort: CredentialAttemptsPort = {
    reserve: (userId) => credentialAttemptCounter.reserve(userId, lockoutRedis),
    reset: (userId) => credentialAttemptCounter.reset(userId, lockoutRedis),
  };
  const repo = new UserRepositorySequelize();
  const orgRepo = new OrganizationRepositorySequelize();
  const membershipRepo = new MembershipRepositorySequelize();
  const inviteRepo = new OrganizationInviteRepositorySequelize();
  const resetTokenRepo = new PasswordResetTokenRepositorySequelize();
  const refreshTokenRepo = new RefreshTokenRepositorySequelize();
  const emailVerificationTokenRepo =
    new EmailVerificationTokenRepositorySequelize();
  const emailChangeTokenRepo = new EmailChangeTokenRepositorySequelize();
  const hasher = overrides.passwordHasher ?? new BcryptPasswordHasher();
  const token = new JwtTokenProvider();
  // Bounded: the worker sends a queued email inside its job's transaction (ADR-0077);
  // this process sends after the commit (ADR-0105).
  const emailSender =
    overrides.emailSender ?? new TimeoutEmailSender(buildEmailSender());

  const tx = new SequelizeTransactionPort();

  const tokenHasher = new RefreshTokenCrypto();
  // The emailed links' tokens: 32 bytes, where a refresh token has 64 (#375 Z43).
  const linkTokens = new LinkTokenCrypto();
  const sessionLimits = {
    unusedDays: env.REFRESH_TOKEN_TTL_DAYS,
    totalDays: env.SESSION_MAX_DAYS,
  };
  const issueRefreshToken = new IssueRefreshToken(
    refreshTokenRepo,
    tokenHasher,
    sessionLimits,
  );
  const rotateRefreshToken = new RotateRefreshToken(
    refreshTokenRepo,
    repo,
    membershipRepo,
    token,
    tokenHasher,
    issueRefreshToken,
    tx,
    sessionLimits,
  );
  const revokeRefreshTokenFamily = new RevokeRefreshTokenFamily(
    refreshTokenRepo,
    tokenHasher,
    tx,
  );

  const requestEmailVerification = new RequestEmailVerification(
    repo,
    emailVerificationTokenRepo,
    emailSender,
    linkTokens,
    {
      frontendVerifyUrl: env.FRONTEND_VERIFY_URL,
      buildEmail: buildEmailVerificationEmail,
      ttlSec: env.EMAIL_VERIFICATION_TTL_SEC,
    },
  );
  const messageQueue = overrides.messageQueue ?? new NoopMessageQueue();
  const idempotency =
    overrides.idempotency ??
    new SequelizeMessageIdempotency({
      pendingStaleAfterMs: EMAIL_JOB_STALE_AFTER_MS,
    });
  // Queued when the server passes a queue; otherwise, and when a publish fails,
  // sent in this process after the response, as before (ADR-0067).
  const scheduleEmailVerification = new ScheduleEmailVerification(
    messageQueue,
    {
      sendInProcess: ({ userId, reason }) =>
        runInBackground(
          `verification-email:${reason}`,
          () => requestEmailVerification.execute({ userId }),
          { userId },
        ),
      sendJobInProcess: ({ userId, reason, messageId }) =>
        runInBackground(
          `verification-email:${reason}`,
          async () => {
            const outcome = await runOnceThenSend(
              idempotency,
              { messageId, queue: QUEUES.AUTH_SEND_VERIFICATION_EMAIL },
              (tx) => requestEmailVerification.prepareInTransaction(userId, tx),
              (message) => requestEmailVerification.send(message),
            );
            if (outcome !== "processed") {
              logger.info(
                "[RABBITMQ] Verification email sent, or being sent, by the worker.",
                { userId, messageId },
              );
            }
          },
          { userId },
        ),
    },
  );

  // Account notices go to the worker as the verification email does; otherwise,
  // and when a publish fails, they are sent after the response (credential-changes D-05).
  const sendAccountNotice = new SendAccountNotice(
    repo,
    emailChangeTokenRepo,
    emailSender,
    {
      buildEmailChangeNotice: buildEmailChangeNoticeEmail,
      buildPasswordChanged: buildPasswordChangedEmail,
    },
  );
  const scheduleAccountNotice = new ScheduleAccountNotice(messageQueue, {
    sendInProcess: (job) =>
      runInBackground(
        `account-notice:${job.notice}`,
        () => sendAccountNotice.execute(job),
        { userId: job.userId },
      ),
    sendJobInProcess: ({ messageId, ...job }) =>
      runInBackground(
        `account-notice:${job.notice}`,
        async () => {
          const outcome = await runOnceThenSend(
            idempotency,
            { messageId, queue: QUEUES.AUTH_SEND_ACCOUNT_NOTICE },
            (tx) => sendAccountNotice.prepareInTransaction(job, tx),
            (message) => sendAccountNotice.send(message),
          );
          if (outcome !== "processed") {
            logger.info(
              "[RABBITMQ] Account notice sent, or being sent, by the worker.",
              {
                userId: job.userId,
                messageId,
              },
            );
          }
        },
        { userId: job.userId },
      ),
  });
  // One proof for every credential route (credential-changes D-01).
  const confirmCurrentPassword = new ConfirmCurrentPassword(
    hasher,
    credentialAttemptsPort,
  );
  // The confirmation is queued as the reset email is; otherwise, and when a
  // publish fails, it is sent in the request (credential-changes D-05).
  const requestEmailChange = new RequestEmailChange(
    repo,
    emailChangeTokenRepo,
    emailSender,
    messageQueue,
    idempotency,
    confirmCurrentPassword,
    scheduleAccountNotice,
    tx,
    linkTokens,
    {
      frontendEmailChangeUrl: env.FRONTEND_EMAIL_CHANGE_URL,
      buildEmail: buildEmailChangeConfirmEmail,
    },
  );

  // Queued when the server passes a queue; otherwise, and when a publish fails,
  // sent in the request, as before (ADR-0069).
  const requestPasswordReset = new RequestPasswordReset(
    repo,
    resetTokenRepo,
    emailSender,
    messageQueue,
    idempotency,
    linkTokens,
    {
      frontendResetUrl: env.FRONTEND_RESET_URL,
      buildEmail: buildPasswordResetEmail,
    },
  );

  // Queued when the server passes a queue; otherwise the invite and the send
  // share one transaction (ADR-0070).
  const inviteUserToOrganization = new InviteUserToOrganization(
    inviteRepo,
    orgRepo,
    emailSender,
    messageQueue,
    idempotency,
    tx,
    linkTokens,
    {
      frontendInviteUrl: env.FRONTEND_INVITE_URL,
      buildEmail: buildOrganizationInviteEmail,
      ttlDays: env.INVITE_TOKEN_TTL_DAYS,
    },
  );

  return {
    registerUser: new RegisterUser(
      repo,
      orgRepo,
      membershipRepo,
      hasher,
      token,
      issueRefreshToken,
      tx,
    ),
    loginUser: new LoginUser(
      repo,
      membershipRepo,
      hasher,
      token,
      issueRefreshToken,
      loginAttempts,
    ),
    getProfile: new GetProfile(repo),
    updateProfile: new UpdateProfile(repo),
    changePassword: new ChangePassword(
      repo,
      resetTokenRepo,
      refreshTokenRepo,
      hasher,
      issueRefreshToken,
      confirmCurrentPassword,
      tx,
      emailChangeTokenRepo,
      scheduleAccountNotice,
    ),
    requestPasswordReset,
    sendPasswordResetEmailHandler: new SendPasswordResetEmailHandler(
      requestPasswordReset,
      idempotency,
    ),
    resetPassword: new ResetPassword(
      repo,
      resetTokenRepo,
      hasher,
      refreshTokenRepo,
      tx,
      emailChangeTokenRepo,
      scheduleAccountNotice,
      linkTokens,
    ),
    requestEmailChange,
    sendEmailChangeEmailHandler: new SendEmailChangeEmailHandler(
      requestEmailChange,
      idempotency,
    ),
    confirmEmailChange: new ConfirmEmailChange(
      repo,
      emailChangeTokenRepo,
      emailVerificationTokenRepo,
      resetTokenRepo,
      tx,
      linkTokens,
    ),
    scheduleAccountNotice,
    sendAccountNoticeHandler: new SendAccountNoticeHandler(
      sendAccountNotice,
      idempotency,
    ),
    requestEmailVerification,
    scheduleEmailVerification,
    sendVerificationEmailHandler: new SendVerificationEmailHandler(
      requestEmailVerification,
      idempotency,
    ),
    verifyEmail: new VerifyEmail(
      repo,
      emailVerificationTokenRepo,
      tx,
      linkTokens,
    ),
    switchOrganization: new SwitchOrganization(
      membershipRepo,
      repo,
      rotateRefreshToken,
    ),
    rotateRefreshToken,
    revokeRefreshTokenFamily,
    listSessions: new ListSessions(
      refreshTokenRepo,
      repo,
      tokenHasher,
      sessionLimits,
    ),
    endSession: new EndSession(
      refreshTokenRepo,
      repo,
      confirmCurrentPassword,
      tx,
    ),
    endOtherSessions: new EndOtherSessions(
      refreshTokenRepo,
      repo,
      tokenHasher,
      confirmCurrentPassword,
      tx,
    ),
    inviteUserToOrganization,
    sendInviteEmailHandler: new SendInviteEmailHandler(
      inviteUserToOrganization,
      idempotency,
    ),
    acceptInvite: new AcceptInvite(
      inviteRepo,
      membershipRepo,
      repo,
      tx,
      linkTokens,
    ),
    removeMembership: new RemoveMembership(membershipRepo, tx),
    changeMemberRole: new ChangeMemberRole(membershipRepo, tx),
    listOrganizationMembers: new ListOrganizationMembers(membershipRepo, repo),
    listUserOrganizations: new ListUserOrganizations(membershipRepo, orgRepo),
  };
};

/** What `buildAuthFeature` builds: the type a router and its controller are handed (ADR-0072). */
export type AuthFeature = ReturnType<typeof buildAuthFeature>;
