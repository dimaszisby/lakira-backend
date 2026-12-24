import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  jest,
} from "@jest/globals";
import { Op } from "sequelize";
import { MetricLogQueryRepositorySequelize } from "@/features/metric-log/infrastructure/persistence/repositories/MetricLogQueryRepositorySequelize.js";
import { models } from "@/infrastructure/db/models.js";

const TEST_ORG_ID = "org-test-id";

const repo = new MetricLogQueryRepositorySequelize();

type AsyncMock<T = unknown> = jest.MockedFunction<
  (...args: any[]) => Promise<T>
>;

const makeRawLog = (
  overrides: Partial<ReturnType<typeof baseRawLog>> = {},
) => ({
  ...baseRawLog(),
  ...overrides,
});

const baseRawLog = () => ({
  id: "log-1",
  metricId: "metric-1",
  logValue: 10,
  type: "manual" as const,
  loggedAt: new Date("2025-01-01T00:00:00.000Z"),
  createdAt: new Date("2025-01-01T00:00:00.000Z"),
  updatedAt: new Date("2025-01-02T00:00:00.000Z"),
});

const metricLogModel = {
  findAll: jest.fn() as AsyncMock<any[]>,
  count: jest.fn() as AsyncMock<number>,
};
const originalModel = models.MetricLog;

beforeAll(() => {
  (models as any).MetricLog = metricLogModel;
});

afterAll(() => {
  (models as any).MetricLog = originalModel;
});

describe("MetricLogQueryRepositorySequelize", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("returns paginated logs with cursor and total count when requested", async () => {
    metricLogModel.count.mockResolvedValue(5);
    const rows = [
      makeRawLog({ id: "log-10" }),
      makeRawLog({
        id: "log-11",
        createdAt: new Date("2025-01-02T00:00:00.000Z"),
      }),
    ];
    metricLogModel.findAll.mockResolvedValue(rows);

    const result = await repo.listLogs({
      userId: "user-9",
      organizationId: TEST_ORG_ID,
      limit: 1,
      sort: "-createdAt",
      includeTotal: true,
    });

    expect(metricLogModel.count).toHaveBeenCalledWith(
      expect.objectContaining({ include: expect.any(Array) }),
    );
    expect(metricLogModel.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        limit: 2,
        order: [
          ["createdAt", "DESC"],
          ["id", "DESC"],
        ],
        include: expect.arrayContaining([
          expect.objectContaining({
            where: {
              userId: "user-9",
              organizationId: TEST_ORG_ID,
              deletedAt: null,
            },
          }),
        ]),
      }),
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe("log-10");
    expect(result.limit).toBe(1);
    expect(result.totalCount).toBe(5);
    expect(result.nextCursor).toBeDefined();

    const decoded = JSON.parse(
      Buffer.from(result.nextCursor!, "base64url").toString("utf8"),
    );
    expect(decoded).toMatchObject({
      sort: "-createdAt",
      id: "log-10",
      createdAt: new Date(rows[0].createdAt).toISOString(),
    });
  });

  it("applies filters, numeric search, cursor predicates, and clamps limit", async () => {
    metricLogModel.findAll.mockResolvedValue([]);
    const afterPayload = {
      sort: "-logValue",
      // A UUID: the cursor codec refuses any other id (ADR-0112).
      id: "00000000-0000-4000-8000-000000000077",
      logValue: 42,
    };
    const after = Buffer.from(JSON.stringify(afterPayload)).toString(
      "base64url",
    );

    await repo.listLogs({
      userId: "user-1",
      organizationId: TEST_ORG_ID,
      limit: 200,
      sort: "-logValue",
      filter: { metricId: "metric-1", logValue: 5 },
      q: "5",
      after,
      includeTotal: false,
    });

    const args = metricLogModel.findAll.mock.calls[0][0];
    expect(args.limit).toBe(101); // clamp to 100 + 1
    expect(args.order).toEqual([
      ["logValue", "DESC"],
      ["id", "DESC"],
    ]);
    const [baseWhere, cursorWhere] = args.where[Op.and];
    expect(baseWhere[Op.and]).toEqual(
      expect.arrayContaining([
        { metricId: "metric-1" },
        { logValue: 5 },
        { logValue: { [Op.eq]: 5 } },
      ]),
    );
    expect(cursorWhere[Op.or]).toBeDefined();
    expect(metricLogModel.count).not.toHaveBeenCalled();
  });

  // #416: `0` was dropped as falsy, and the list answered every log.
  it("filters and searches for logs of value 0", async () => {
    metricLogModel.findAll.mockResolvedValue([]);
    metricLogModel.count.mockResolvedValue(0);

    await repo.listLogs({
      userId: "user-1",
      organizationId: TEST_ORG_ID,
      limit: 20,
      sort: "-createdAt",
      filter: { logValue: 0 },
      q: "0",
      includeTotal: true,
    });

    const expected = [{ logValue: 0 }, { logValue: { [Op.eq]: 0 } }];
    expect(metricLogModel.findAll.mock.calls[0][0].where[Op.and]).toEqual(
      expected,
    );
    expect(metricLogModel.count.mock.calls[0][0].where[Op.and]).toEqual(
      expected,
    );
  });

  // #416 (ADR-0136): `Number(q)` read "0x10" as 16, and text matched every log.
  it.each(["morning", "0x10", "Infinity", "1e400"])(
    "answers an empty page to a search for %j, without a query",
    async (q) => {
      const result = await repo.listLogs({
        userId: "user-1",
        organizationId: TEST_ORG_ID,
        limit: 20,
        sort: "-createdAt",
        filter: { metricId: "metric-1" },
        q,
        includeTotal: true,
      });

      expect(result).toEqual({
        items: [],
        nextCursor: undefined,
        sort: "-createdAt",
        limit: 20,
        q,
        filter: { metricId: "metric-1" },
        totalCount: 0,
      });
      expect(metricLogModel.findAll).not.toHaveBeenCalled();
      expect(metricLogModel.count).not.toHaveBeenCalled();
    },
  );

  it("leaves the total out of an empty search that did not ask for it", async () => {
    const result = await repo.listLogs({
      userId: "user-1",
      organizationId: TEST_ORG_ID,
      limit: 20,
      sort: "-createdAt",
      q: "morning",
    });

    expect(result).not.toHaveProperty("totalCount");
  });
});
