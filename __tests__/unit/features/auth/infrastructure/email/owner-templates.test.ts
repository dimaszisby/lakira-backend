import { APP_DISPLAY_NAME } from "@/config/app-name.js";
import { buildMadeOwnerEmail } from "@/features/auth/infrastructure/email/templates/made-owner.js";
import { buildOwnerAddedEmail } from "@/features/auth/infrastructure/email/templates/owner-added.js";

// #464, ADR-0154. Like the invite email, neither names an organization or a person: a
// name is something a user chose.
describe("the owner templates", () => {
  it("tells a new owner what they may do now", () => {
    const { subject, text, html } = buildMadeOwnerEmail();

    expect(subject).toBe(
      `You are now an owner of an organization on ${APP_DISPLAY_NAME}`,
    );
    for (const body of [text, html]) {
      expect(body).toContain("remove people, other owners included");
    }
  });

  it("tells the other owners, and what to do if they did not expect it", () => {
    const { subject, text, html } = buildOwnerAddedEmail();

    expect(subject).toBe(
      `An owner was added to your organization on ${APP_DISPLAY_NAME}`,
    );
    for (const body of [text, html]) {
      expect(body).toContain("change your password");
    }
  });
});
