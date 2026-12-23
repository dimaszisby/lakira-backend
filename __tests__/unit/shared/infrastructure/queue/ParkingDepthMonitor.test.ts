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
  PARKING_CHECK_INTERVAL_MS,
  ParkingDepthMonitor,
} from "@/shared/infrastructure/queue/ParkingDepthMonitor.js";
import { QUEUES } from "@/shared/application/messaging/job-routes.js";
import { reportError } from "@/utils/error-report.js";
import logger from "@/utils/logger.js";

/** The library's ChannelWrapper: `connect` once set up, and the depth it reads. */
class FakeWrapper extends EventEmitter {
  checkQueue = jest.fn<(queue: string) => Promise<{ messageCount: number }>>();
  close = jest.fn(async () => undefined);
}
let wrapper: FakeWrapper;

jest.mock("@/shared/infrastructure/queue/RabbitMQConnection.js", () => ({
  absorbChannelErrors: jest.fn(),
  connectRabbitMQ: () => ({
    createChannel: () => wrapper,
    isConnected: () => true,
  }),
}));
jest.mock("@/utils/error-report.js", () => ({ reportError: jest.fn() }));
jest.mock("@/utils/logger.js", () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const reported = reportError as jest.MockedFunction<typeof reportError>;
const warned = logger.warn as unknown as jest.Mock;
const WAITING = "[RABBITMQ] Jobs are waiting in the parking queue.";

// #376 (audit 2026-11-29 Y62): a parked job was reported as it parked, and nothing said
// afterwards that it was still there.
describe("ParkingDepthMonitor", () => {
  let monitor: ParkingDepthMonitor;

  /** Runs the next reading, which finds `depth` jobs. */
  const nextReading = async (depth: number) => {
    wrapper.checkQueue.mockResolvedValueOnce({ messageCount: depth });
    await jest.advanceTimersByTimeAsync(PARKING_CHECK_INTERVAL_MS);
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    wrapper = new FakeWrapper();
    monitor = new ParkingDepthMonitor();
  });

  afterEach(async () => {
    await monitor.close();
    jest.useRealTimers();
  });

  it("reads the depth as soon as its channel is up", async () => {
    wrapper.checkQueue.mockResolvedValueOnce({ messageCount: 2 });
    wrapper.emit("connect");
    await jest.advanceTimersByTimeAsync(0);

    expect(wrapper.checkQueue).toHaveBeenCalledWith(QUEUES.PARKING);
    expect(warned).toHaveBeenCalledWith(WAITING, {
      queue: QUEUES.PARKING,
      count: 2,
    });
  });

  it("warns at every reading, and reports once until the queue was empty", async () => {
    await nextReading(1);
    await nextReading(3);
    expect(warned.mock.calls.map(([, meta]) => meta)).toEqual([
      { queue: QUEUES.PARKING, count: 1 },
      { queue: QUEUES.PARKING, count: 3 },
    ]);
    expect(reported).toHaveBeenCalledTimes(1);
    expect(reported).toHaveBeenCalledWith(expect.any(Error), {
      queue: QUEUES.PARKING,
      reason: "parking-not-empty",
    });

    await nextReading(0);
    expect(warned).toHaveBeenCalledTimes(2);

    await nextReading(1);
    expect(reported).toHaveBeenCalledTimes(2);
  });

  it("logs a reading that fails, throws nothing, and reads again", async () => {
    wrapper.checkQueue.mockRejectedValueOnce(new Error("Not connected."));
    await jest.advanceTimersByTimeAsync(PARKING_CHECK_INTERVAL_MS);
    expect(warned).toHaveBeenCalledWith(
      "[RABBITMQ] Could not read the parking queue's depth.",
      expect.objectContaining({ queue: QUEUES.PARKING }),
    );
    expect(reported).not.toHaveBeenCalled();

    await nextReading(1);
    expect(reported).toHaveBeenCalledTimes(1);
  });

  it("reads nothing more once closed", async () => {
    await monitor.close();
    await jest.advanceTimersByTimeAsync(PARKING_CHECK_INTERVAL_MS * 2);

    expect(wrapper.close).toHaveBeenCalled();
    expect(wrapper.checkQueue).not.toHaveBeenCalled();
  });
});
