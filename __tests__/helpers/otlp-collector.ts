import http from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { LOOPBACK } from "./request.js";

/**
 * A stand-in for an OpenTelemetry collector (#241): it takes what the real SDK sends over OTLP
 * and reads it back, so a test sees what left the process and not what was meant to.
 */
type Field = { n: number; bytes?: Buffer; number?: number };
type Value = string | number | boolean | Value[] | undefined;
export type Attributes = Record<string, Value>;

export type ReceivedSpan = {
  service: Attributes;
  scope: string;
  traceId: string;
  spanId: string;
  parentSpanId: string;
  name: string;
  /** 2 is an incoming request, 3 a call out, 4 and 5 a message sent and received. */
  kind: number;
  attributes: Attributes;
  events: { name: string; attributes: Attributes }[];
  status: { message: string; code: number };
};
export type ReceivedMetric = {
  service: Attributes;
  name: string;
  unit: string;
  type: "gauge" | "sum" | "histogram";
  monotonic: boolean;
  points: Attributes[];
};

const varint = (buf: Buffer, at: number): [bigint, number] => {
  let value = 0n;
  let shift = 0n;
  let i = at;
  for (;;) {
    const byte = buf[i++]!;
    value |= BigInt(byte & 0x7f) << shift;
    if (byte < 0x80) return [value, i];
    shift += 7n;
  }
};

/** Protocol Buffers' wire format: a field's number, and its number or its bytes. */
const fields = (buf: Buffer): Field[] => {
  const out: Field[] = [];
  let at = 0;
  while (at < buf.length) {
    const [tag, next] = varint(buf, at);
    const n = Number(tag >> 3n);
    const type = Number(tag & 7n);
    if (type === 0) {
      const [value, end] = varint(buf, next);
      out.push({ n, number: Number(BigInt.asIntN(64, value)) });
      at = end;
    } else if (type === 2) {
      const [length, start] = varint(buf, next);
      at = start + Number(length);
      out.push({ n, bytes: buf.subarray(start, at) });
    } else {
      const size = type === 1 ? 8 : 4;
      const bytes = buf.subarray(next, next + size);
      out.push({ n, bytes, number: size === 8 ? bytes.readDoubleLE() : 0 });
      at = next + size;
    }
  }
  return out;
};

const all = (list: Field[], n: number): Buffer[] =>
  list.flatMap((field) =>
    field.n === n && field.bytes !== undefined ? [field.bytes] : [],
  );
const one = (list: Field[], n: number): Buffer =>
  all(list, n)[0] ?? Buffer.alloc(0);
const str = (list: Field[], n: number): string => one(list, n).toString();
const num = (list: Field[], n: number): number =>
  list.find((field) => field.n === n)?.number ?? 0;

const anyValue = (buf: Buffer): Value => {
  const [field] = fields(buf);
  if (!field) return undefined;
  if (field.n === 1) return field.bytes!.toString();
  if (field.n === 2) return field.number === 1;
  if (field.n === 5) return all(fields(field.bytes!), 1).map(anyValue);
  return field.number;
};
const attributesOf = (pairs: Buffer[]): Attributes =>
  Object.fromEntries(
    pairs.map((pair) => {
      const kv = fields(pair);
      return [str(kv, 1), anyValue(one(kv, 2))];
    }),
  );

const spansIn = (body: Buffer): ReceivedSpan[] =>
  all(fields(body), 1).flatMap((group) => {
    const service = attributesOf(all(fields(one(fields(group), 1)), 1));
    return all(fields(group), 2).flatMap((scoped) =>
      all(fields(scoped), 2).map((raw) => {
        const span = fields(raw);
        const status = fields(one(span, 15));
        return {
          service,
          scope: str(fields(one(fields(scoped), 1)), 1),
          traceId: one(span, 1).toString("hex"),
          spanId: one(span, 2).toString("hex"),
          parentSpanId: one(span, 4).toString("hex"),
          name: str(span, 5),
          kind: num(span, 6),
          attributes: attributesOf(all(span, 9)),
          events: all(span, 11).map((event) => ({
            name: str(fields(event), 2),
            attributes: attributesOf(all(fields(event), 3)),
          })),
          status: { message: str(status, 2), code: num(status, 3) },
        };
      }),
    );
  });

const metricsIn = (body: Buffer): ReceivedMetric[] =>
  all(fields(body), 1).flatMap((group) => {
    const service = attributesOf(all(fields(one(fields(group), 1)), 1));
    return all(fields(group), 2).flatMap((scoped) =>
      all(fields(scoped), 2).map((raw) => {
        const metric = fields(raw);
        const type = metric.some(({ n }) => n === 9)
          ? "histogram"
          : metric.some(({ n }) => n === 7)
            ? "sum"
            : "gauge";
        const data = fields(
          one(metric, { gauge: 5, sum: 7, histogram: 9 }[type]),
        );
        return {
          service,
          name: str(metric, 1),
          unit: str(metric, 3),
          type,
          monotonic: num(data, 3) === 1,
          points: all(data, 1).map((point) =>
            attributesOf(all(fields(point), type === "histogram" ? 9 : 7)),
          ),
        };
      }),
    );
  });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const startOtlpCollector = async () => {
  const spans: ReceivedSpan[] = [];
  const metrics: ReceivedMetric[] = [];
  /** Every other request: a call the app made, with the headers it sent. */
  const calls: { url: string; headers: http.IncomingHttpHeaders }[] = [];
  const credentials = new Set<string | undefined>();
  let bodies = "";
  let status = 200;

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const body =
        req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw;
      if (req.url?.startsWith("/v1/")) {
        res.statusCode = status;
        if (status === 200) {
          credentials.add(req.headers.authorization);
          bodies += body.toString("latin1");
          if (req.url === "/v1/traces") spans.push(...spansIn(body));
          else metrics.push(...metricsIn(body));
        }
      } else {
        calls.push({ url: req.url ?? "", headers: req.headers });
      }
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));

  return {
    url: `http://${LOOPBACK}:${(server.address() as AddressInfo).port}`,
    spans,
    metrics,
    calls,
    credentials,
    /** All that arrived, as text, to look for what must not have. */
    text: () => bodies,
    answerWith: (code: number) => {
      status = code;
    },
    /** Resolves with what `find` returns once it returns something. */
    until: async <T>(find: () => T | undefined, ms = 15_000): Promise<T> => {
      const end = Date.now() + ms;
      for (;;) {
        const found = find();
        if (found !== undefined) return found;
        if (Date.now() > end) {
          throw new Error(
            `Not received in ${ms} ms. Got spans ${JSON.stringify(spans.map(({ name }) => name))} and metrics ${JSON.stringify([...new Set(metrics.map(({ name }) => name))])}`,
          );
        }
        await sleep(50);
      }
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
};

export type OtlpCollector = Awaited<ReturnType<typeof startOtlpCollector>>;
