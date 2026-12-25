import { UserRepositorySequelize } from "@/features/auth/infrastructure/persistence/UserRepositorySequelize.js";
import { models, sequelize } from "@/infrastructure/db/models.js";
import {
  PASSWORD_HASH,
  createUserRow,
  truncateAllTables,
} from "../../helpers/db-fixtures.js";

const repo = new UserRepositorySequelize();
const OTHER_HASH = PASSWORD_HASH.replace("$2b$", "$2a$");

describe("UserRepositorySequelize (integration)", () => {
  beforeEach(async () => {
    await truncateAllTables();
  });

  // Developer note: happy-path creation flow verifying persistence + domain mapping.
  it("creates user rows and maps to AuthUser domain", async () => {
    const user = await repo.create({
      email: "author@example.com",
      username: "author",
      passwordHash: PASSWORD_HASH,
      isPublicProfile: true,
    });

    expect(user.email).toBe("author@example.com");
    const row = await models.User.findByPk(user.id);
    expect(row).not.toBeNull();
    expect(row?.password).toBe(PASSWORD_HASH);
    expect(row?.username).toBe("author");
  });

  it("checks uniqueness by email and username", async () => {
    await createUserRow({
      email: "dupe@example.com",
      username: "dupe",
    });

    await expect(repo.existsByEmail("dupe@example.com")).resolves.toBe(true);
    await expect(repo.existsByEmail("new@example.com")).resolves.toBe(false);
    await expect(repo.existsByUsername("dupe")).resolves.toBe(true);
    await expect(repo.existsByUsername("fresh")).resolves.toBe(false);
  });

  it("finds users by id and email, returning null for unknown values", async () => {
    const created = await createUserRow({
      email: "finder@example.com",
      username: "finder",
    });

    const byId = await repo.findById(created.id);
    const byEmail = await repo.findByEmail("finder@example.com");
    const missing = await repo.findByEmail("missing@example.com");

    expect(byId?.id).toBe(created.id);
    expect(byEmail?.email).toBe("finder@example.com");
    expect(missing).toBeNull();
  });

  it("updates persisted users via save()", async () => {
    const created = await repo.create({
      email: "edit@example.com",
      username: "edit",
      passwordHash: PASSWORD_HASH,
      isPublicProfile: true,
    });

    created.changeEmail("edited@example.com");
    created.changeUsername("edited");
    created.togglePublicProfile(false);
    created.setPasswordHash(OTHER_HASH);

    const saved = await sequelize.transaction((tx) => repo.save(created, tx));
    const row = await models.User.findByPk(saved.id);

    expect(row?.email).toBe("edited@example.com");
    expect(row?.username).toBe("edited");
    expect(row?.password).toBe(OTHER_HASH);
    expect(row?.isPublicProfile).toBe(false);
    expect(saved.passwordHash).toBe(row?.password);
  });

  // credential-changes D-11: an entity read before another request changed the
  // email does not write the old one back when it saves its own change.
  it("leaves a field it did not change as another write left it", async () => {
    const row = await createUserRow({ email: "before@example.com" });
    const stale = await repo.findById(row.id);
    await models.User.update(
      { email: "after@example.com" },
      { where: { id: row.id } },
    );

    stale!.setPasswordHash(OTHER_HASH);
    await sequelize.transaction((tx) => repo.save(stale!, tx));

    const reloaded = await models.User.findByPk(row.id);
    expect(reloaded?.email).toBe("after@example.com");
    expect(reloaded?.password).toBe(OTHER_HASH);
  });

  // #437 J48: the model hashed what it was given, at a cost of its own, so a password that
  // reached it unhashed was stored as if nothing were wrong. `PasswordHasher` hashes, and
  // the model refuses anything else.
  describe("a password that is not a hash", () => {
    const PLAIN = "Plain-Passw0rd!";
    const refusal = async (write: Promise<unknown>) => {
      const error = await write.then(
        () => undefined,
        (e: Error) => e,
      );
      expect(error?.message).toMatch(/stores a password hash/);
      expect(
        JSON.stringify([error, error?.message, error?.stack]),
      ).not.toContain(PLAIN);
    };

    it.each([
      ["a plain password", PLAIN],
      ["one that only starts like a hash", `$2b$10$${PLAIN}`],
      ["an empty one", ""],
    ])("is refused on create: %s", async (_label, passwordHash) => {
      const email = "plain@example.com";
      await refusal(
        repo.create({
          email,
          username: "plain",
          passwordHash,
          isPublicProfile: true,
        }),
      );
      expect(await repo.existsByEmail(email)).toBe(false);
    });

    it("is refused on save, and the old hash stays", async () => {
      const row = await createUserRow();
      const user = (await repo.findById(row.id))!;
      user.setPasswordHash(PLAIN);

      await refusal(sequelize.transaction((tx) => repo.save(user, tx)));

      const kept = await models.User.findByPk(row.id);
      expect(kept?.password).toBe(PASSWORD_HASH);
      expect(kept?.passwordVersion).toBe(0);
    });
  });

  // ADR-0109 (#387): every password write bumps the version in SQL, inside the
  // transaction that writes the password, so two writes that read the same version
  // still end up two apart.
  describe("the password version", () => {
    const saveIn = (user: Parameters<typeof repo.save>[0]) =>
      sequelize.transaction((tx) => repo.save(user, tx));

    it("starts at 0 and is bumped by each password save", async () => {
      const row = await createUserRow();
      const user = (await repo.findById(row.id))!;
      expect(user.passwordVersion).toBe(0);

      user.setPasswordHash(OTHER_HASH);
      const saved = await saveIn(user);
      expect(saved.passwordVersion).toBe(1);
    });

    // Review M3: B blocks on A's row lock, then bumps from A's committed value.
    it("is bumped twice by two overlapping saves that read the same version", async () => {
      const row = await createUserRow();
      const first = (await repo.findById(row.id))!;
      const second = (await repo.findById(row.id))!;
      first.setPasswordHash(OTHER_HASH);
      second.setPasswordHash(PASSWORD_HASH.replace("$2b$", "$2y$"));

      let commitA!: () => void;
      const aHeld = new Promise<void>((resolve) => {
        commitA = resolve;
      });
      let aSaved!: () => void;
      const aDone = new Promise<void>((resolve) => {
        aSaved = resolve;
      });
      const a = sequelize.transaction(async (tx) => {
        const saved = await repo.save(first, tx);
        aSaved();
        await aHeld;
        return saved;
      });
      await aDone;
      const b = sequelize.transaction((tx) => repo.save(second, tx));
      // B is waiting on A's lock; let A commit.
      await new Promise((resolve) => setTimeout(resolve, 100));
      commitA();

      expect((await a).passwordVersion).toBe(1);
      expect((await b).passwordVersion).toBe(2);
      const reloaded = await repo.findById(row.id);
      expect(reloaded?.passwordVersion).toBe(2);
    });

    it("is left alone by a save that changes no password", async () => {
      const row = await createUserRow();
      const user = (await repo.findById(row.id))!;

      user.togglePublicProfile(false);
      const saved = await repo.save(user);

      expect(saved.passwordVersion).toBe(0);
    });

    // Review L1: outside a transaction the reload could return another request's bump.
    it("refuses a password save outside a transaction, writing nothing", async () => {
      const row = await createUserRow();
      const user = (await repo.findById(row.id))!;
      user.setPasswordHash(OTHER_HASH);

      await expect(repo.save(user)).rejects.toThrow("inside a transaction");
      expect((await repo.findById(row.id))?.passwordHash).toBe(
        (await models.User.findByPk(row.id))?.password,
      );
      expect((await repo.findById(row.id))?.passwordVersion).toBe(0);
    });
  });
});
