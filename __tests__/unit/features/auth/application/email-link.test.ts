import { emailLink } from "@/features/auth/application/email-link.js";

// The four emails that carry a link build it here (#437 J49).
describe("emailLink", () => {
  it.each([
    ["https://app.example/reset", "https://app.example/reset?token=a%2Bb"],
    [
      "https://app.example/reset?lang=id",
      "https://app.example/reset?lang=id&token=a%2Bb",
    ],
  ])("adds the token to %s", (page, link) => {
    expect(emailLink(page, "a+b")).toBe(link);
  });
});
