import { Organization } from "@/features/auth/domain/entities/Organization.js";

const makeOrg = (
  overrides: Partial<Parameters<typeof Organization.fromPersistence>[0]> = {},
) =>
  Organization.fromPersistence({
    id: "org-1",
    name: "Acme Corp",
    slug: "acme-corp-abcd1234",
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-01T00:00:00Z"),
    deletedAt: null,
    ...overrides,
  });

describe("Organization entity", () => {
  it("exposes all properties via getters", () => {
    const org = makeOrg();
    expect(org.id).toBe("org-1");
    expect(org.name).toBe("Acme Corp");
    expect(org.slug).toBe("acme-corp-abcd1234");
    expect(org.deletedAt).toBeNull();
  });
});
