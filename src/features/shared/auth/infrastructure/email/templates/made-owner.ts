import { APP_DISPLAY_NAME } from "@/config/app-name.js";

export type MadeOwnerEmail = {
  subject: string;
  text: string;
  html: string;
};

/**
 * Sent to a member who was just made an owner (ADR-0154). It names neither the organization
 * nor who did it: a name is something a user chose.
 */
export const buildMadeOwnerEmail = (): MadeOwnerEmail => {
  const subject = `You are now an owner of an organization on ${APP_DISPLAY_NAME}`;
  const text = [
    "Hi,",
    "",
    `One of the owners of an organization you belong to on ${APP_DISPLAY_NAME} just made you an owner too. You can now invite people, change their roles and remove people, other owners included.`,
    "",
    "If you don't want to be an owner, you can change your own role on the organization's page.",
    "",
    `— The ${APP_DISPLAY_NAME} team`,
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1f2937; line-height: 1.5;">
    <p>Hi,</p>
    <p>One of the owners of an organization you belong to on ${APP_DISPLAY_NAME} just made you an owner too. You can now invite people, change their roles and remove people, other owners included.</p>
    <p>If you don't want to be an owner, you can change your own role on the organization's page.</p>
    <p>— The ${APP_DISPLAY_NAME} team</p>
  </body>
</html>`;

  return { subject, text, html };
};
