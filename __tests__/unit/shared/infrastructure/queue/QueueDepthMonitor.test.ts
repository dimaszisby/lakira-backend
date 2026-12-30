import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { EventEmitter } from "events";
import {
  QUEUE_CHECK_INTERVAL_MS,
  QueueDepthMonitor,
} from "@/shared/infrastructure/queue/QueueDepthMonitor.js";
import { QUEUES } from "@/shared/application/messaging/job-routes.js";
import logger from "@/utils/logger.js";

type Depth = { messageCount: number; consumerCount: number };

/** The library's ChannelWrapper, whose setup runs on a raw channel the test can close. */
class FakeWrapper extends EventEmitter {
  checkQueue = jest.fn<(queue: string) => Promise<Depth>>();
  close = jest.fn(async () => {
    this.raw?.emit("close");
  });
  raw: EventEmitter | null = null;
  setup: (channel: unknown) => Promise<void> = async () => undefined;

  /** The library's own connect: a new raw channel, its setup, then the event. */
  async connect() {
    this.raw = new EventEmitter();
    await this.setup(this.raw);
    this.emit("connect");
    await jest.advanceTimersByTimeAsync(0);
  }
}
let wrapper: FakeWrapper;

jest.mock("@/shared/infrastructure/queue/RabbitMQConnection.js", () => ({
  absorbChannelErrors: jest.fn(),
  connectRabbitMQ: () => ({
    createChannel: ({ setup }: { setup: FakeWrapper["setup"] }) => {
      wrapper.setup = setup;
      return wrapper;
    },
    // Down until the library itself reconnects, so nothing is reopened meanwhile.
    isConnected: () => false,
  }),
}));
jest.mock("@/shared/infrastructure/queue/topology.js", () => {
  const { QUEUES } = jest.requireActual<
    typeof import("@/shared/application/messaging/job-routes.js")
  >("@/shared/application/messaging/job-routes.js");
  return { QUEUES, assertTopology: jest.fn(async () => undefined) };
});
jest.mock("@/utils/error-report.js", () => ({ reportError: jest.fn() }));
jest.mock("@/utils/logger.js", () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const EMAILS = QUEUES.AUTH_SEND_VERIFICATION_EMAIL;
const of = (monitor: QueueDepthMonitor, queue: string) =>
  monitor.readings.find((reading) => reading.queue === queue);

/** #561: jobs that pile up behind slow sends, or with no worker, are seen from the API. */
describe("QueueDepthMonitor", () => {
  let monitor: QueueDepthMonitor;

  const depth = (messageCount: number, consumerCount = 1) =>
    wrapper.checkQueue.mockImplementation(async () => ({
      messageCount,
      consumerCount,
    }));

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    wrapper = new FakeWrapper();
    monitor = new QueueDepthMonitor();
  });

  afterEach(async () => {
    await monitor.close();
    jest.useRealTimers();
  });

  it("has nothing to say before its channel is up, and asks nothing", async () => {
    await jest.advanceTimersByTimeAsync(QUEUE_CHECK_INTERVAL_MS * 2);

    expect(monitor.readings).toEqual([]);
    expect(wrapper.checkQueue).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("reads every queue as soon as its channel is up, and again every 30 seconds", async () => {
    depth(3, 2);
    await wrapper.connect();
    expect(monitor.readings.map(({ queue }) => queue)).toEqual(
      Object.values(QUEUES),
    );
    expect(of(monitor, EMAILS)).toEqual({
      queue: EMAILS,
      waiting: 3,
      consumers: 2,
    });

    depth(7, 0);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(of(monitor, EMAILS)).toEqual({
      queue: EMAILS,
      waiting: 7,
      consumers: 0,
    });
  });

  it("leaves the workers out of the parking queue's reading, which has none by design", async () => {
    depth(1, 0);
    await wrapper.connect();

    expect(of(monitor, QUEUES.PARKING)).toEqual({
      queue: QUEUES.PARKING,
      waiting: 1,
    });
  });

  it("forgets its readings while the broker is away, and reads again when it is back", async () => {
    depth(3);
    await wrapper.connect();
    wrapper.raw!.emit("close");

    expect(monitor.readings).toEqual([]);
    wrapper.checkQueue.mockClear();
    await jest.advanceTimersByTimeAsync(QUEUE_CHECK_INTERVAL_MS);
    expect(wrapper.checkQueue).not.toHaveBeenCalled();

    await wrapper.connect();
    expect(of(monitor, EMAILS)?.waiting).toBe(3);
  });

  it("logs a reading that fails, throws nothing, and keeps no old number", async () => {
    depth(3);
    await wrapper.connect();
    wrapper.checkQueue.mockRejectedValue(new Error("refused"));
    await jest.advanceTimersByTimeAsync(QUEUE_CHECK_INTERVAL_MS);

    expect(monitor.readings).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      "[RABBITMQ] Could not read the queues' depth.",
      { error: expect.any(Error) },
    );
  });

  it("keeps its last reading once closed, for the last metrics sent, and reads no more", async () => {
    depth(3);
    await wrapper.connect();
    wrapper.checkQueue.mockClear();

    await monitor.close();
    await jest.advanceTimersByTimeAsync(QUEUE_CHECK_INTERVAL_MS * 2);

    expect(wrapper.close).toHaveBeenCalled();
    expect(of(monitor, EMAILS)?.waiting).toBe(3);
    expect(wrapper.checkQueue).not.toHaveBeenCalled();
  });

  it("keeps its last reading when the close cuts the next one off, and warns of nothing", async () => {
    depth(3);
    await wrapper.connect();
    let cutOff!: (error: Error) => void;
    wrapper.checkQueue.mockImplementation(
      () => new Promise((_resolve, reject) => (cutOff = reject)),
    );
    await jest.advanceTimersByTimeAsync(QUEUE_CHECK_INTERVAL_MS);

    await monitor.close();
    cutOff(new Error("Channel closed"));
    await jest.advanceTimersByTimeAsync(0);

    expect(of(monitor, EMAILS)?.waiting).toBe(3);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
