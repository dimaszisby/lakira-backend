import { APP_DISPLAY_NAME } from "@/config/app-name.js";

export type OwnerAddedEmail = {
  subject: string;
  text: string;
  html: string;
};

/**
 * Sent to every other owner, the one who did it included, after a member was made an owner
 * (ADR-0154): it is how someone learns that their password was used for it.
 */
export const buildOwnerAddedEmail = (): OwnerAddedEmail => {
  const subject = `An owner was added to your organization on ${APP_DISPLAY_NAME}`;
  const text = [
    "Hi,",
    "",
    `A member of an organization you own on ${APP_DISPLAY_NAME} was just made an owner too. An owner can invite people, change their roles and remove people, other owners included.`,
    "",
    "If you didn't expect this, look at the organization's members now. If you think someone used your account to do it, change your password.",
    "",
    `— The ${APP_DISPLAY_NAME} team`,
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1f2937; line-height: 1.5;">
    <p>Hi,</p>
    <p>A member of an organization you own on ${APP_DISPLAY_NAME} was just made an owner too. An owner can invite people, change their roles and remove people, other owners included.</p>
    <p>If you didn't expect this, look at the organization's members now. If you think someone used your account to do it, change your password.</p>
    <p>— The ${APP_DISPLAY_NAME} team</p>
  </body>
</html>`;

  return { subject, text, html };
};
