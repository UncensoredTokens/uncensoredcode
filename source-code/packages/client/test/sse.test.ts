import { describe, expect, test } from "bun:test";
import type { UncensoredCodeEvent } from "@uncensoredcode/protocol";
import { UncensoredCodeClient, SseParser, type StreamState, type StreamStateInfo } from "../src/index.ts";
import { formatSse, makeEvent, sampleMessage, startFakeDaemon, waitFor } from "./fake-daemon.ts";

function sseResponse(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
  });
}

function openStream(
  request: Request,
  produce: (controller: ReadableStreamDefaultController<Uint8Array>, closed: () => boolean) => void | Promise<void>,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          undefined;
        }
      };
      request.signal.addEventListener("abort", close);
      Promise.resolve(produce(controller, () => closed)).then(close, close);
    },
  });
  return sseResponse(stream);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("SseParser", () => {
  test("parses comments, multi-line data, CRLF, ids and retry fields", () => {
    const parser = new SseParser();
    const messages = parser.feed(
      [
        ": ping",
        "event: message",
        "id: 7",
        "retry: 1500",
        'data: {"type":"notice",',
        'data: "message":"hi"}',
        "",
        "",
        ": another comment",
        "data: plain",
        "data:  leading-space",
        "",
        "",
      ].join("\r\n"),
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({
      event: "message",
      id: "7",
      retry: 1500,
      data: '{"type":"notice",\n"message":"hi"}',
    });
    expect(messages[1]).toEqual({
      event: "message",
      id: "7",
      retry: 1500,
      data: "plain\n leading-space",
    });
  });

  test("handles chunks split at every possible boundary", () => {
    const text =
      '\uFEFF: hello\r\nevent: message\r\ndata: {"type":"message.delta","delta":"a"}\r\n\r\n' +
      "data:tail-1\rdata:tail-2\r\r" +
      'event: custom\ndata: {"type":"ignored"}\n\n' +
      'data: {"type":"notice"}\n\n';
    for (let size = 1; size <= 7; size++) {
      const parser = new SseParser();
      const all = [];
      for (let i = 0; i < text.length; i += size) {
        all.push(...parser.feed(text.slice(i, i + size)));
      }
      expect(all.map((m) => m.data)).toEqual([
        '{"type":"message.delta","delta":"a"}',
        "tail-1\ntail-2",
        '{"type":"ignored"}',
        '{"type":"notice"}',
      ]);
      expect(all[0].event).toBe("message");
      expect(all[2].event).toBe("custom");
    }
  });

  test("waits for a CRLF pair split across chunks and ignores unknown fields", () => {
    const parser = new SseParser();
    expect(parser.feed("data: one\r")).toEqual([]);
    expect(parser.feed("\nfoo: bar\r")).toEqual([]);
    expect(parser.feed(":baz\r\n\r")).toEqual([]);
    const messages = parser.feed("\n");
    expect(messages).toHaveLength(1);
    expect(messages[0].data).toBe("one");
    expect(parser.feed("\n\ndata: drei\n\n").map((m) => m.data)).toEqual(["drei"]);
  });

  test("drops incomplete events on end", () => {
    const parser = new SseParser();
    expect(parser.feed("data: incomplete\n")).toEqual([]);
    expect(parser.end()).toEqual([]);
  });
});

describe("UncensoredCodeClient.events", () => {
  test("streams events across split byte chunks, comments, CRLF and malformed payloads", async () => {
    const daemon = startFakeDaemon();
    try {
      const encoder = new TextEncoder();
      const first = makeEvent("message.delta", { messageId: "m1", delta: "café 🚀" });
      const second = makeEvent("notice", { level: "info", message: "line one\nline two" }, 2);
      const third = makeEvent("message.completed", { message: sampleMessage("m1", { content: "café 🚀" }) }, 3);
      const secondJson = JSON.stringify(second);
      const splitAt = secondJson.indexOf(',"level"');
      const payload =
        ": ping\r\n\r\n" +
        "event: message\r\n" +
        `data: ${JSON.stringify(first)}\r\n\r\n` +
        "data: not-json\n\n" +
        "data: {\"missing\":\"type\"}\n\n" +
        "data: [1,2,3]\n\n" +
        "event: something-else\ndata: {\"type\":\"notice\",\"message\":\"skip\"}\n\n" +
        `data: ${secondJson.slice(0, splitAt)}\r\n` +
        `data: ${secondJson.slice(splitAt)}\r\n\r\n` +
        formatSse(third);

      daemon.sse = (request) =>
        openStream(request, async (controller) => {
          const bytes = encoder.encode(payload);
          const cuts = [5, 6, 7, 9, 10, 13, 40, 41, 80, 120, 121, 200, 260, bytes.length];
          let offset = 0;
          for (const cut of cuts) {
            const end = Math.min(bytes.length, cut);
            if (end > offset) controller.enqueue(bytes.slice(offset, end));
            offset = end;
            await sleep(2);
          }
          await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
        });

      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const controller = new AbortController();
      const received: UncensoredCodeEvent[] = [];
      const states: StreamState[] = [];
      const consume = (async () => {
        for await (const event of client.events(controller.signal, {
          backoff: { initialMs: 5, maxMs: 10, jitter: 0 },
          onState: (state) => states.push(state),
        })) {
          received.push(event);
          if (received.length === 3) controller.abort();
        }
      })();
      await waitFor(() => received.length >= 3, 3000, "three events");
      await consume;
      expect(received.map((event) => event.type)).toEqual(["message.delta", "notice", "message.completed"]);
      expect(received[0]).toEqual(first);
      expect(received[1]).toEqual(second);
      expect(received[2]).toEqual(third);
      expect(states[0]).toBe("connecting");
      expect(states).toContain("open");
      expect(states.at(-1)).toBe("closed");
      const eventRequest = daemon.requests.find((request) => request.path === "/v1/events");
      expect(eventRequest?.authorization).toBe(`Bearer ${daemon.token}`);
      expect(eventRequest?.method).toBe("GET");
    } finally {
      daemon.stop();
    }
  });

  test("reconnects with backoff and flags the reconnected stream", async () => {
    const daemon = startFakeDaemon();
    try {
      let connections = 0;
      const daemon_events = [
        makeEvent("message.delta", { sessionId: "s1", messageId: "m1", delta: "a" }, 1),
        makeEvent("message.delta", { sessionId: "s1", messageId: "m1", delta: "b" }, 2),
        makeEvent("message.delta", { sessionId: "s1", messageId: "m1", delta: "c" }, 3),
      ];
      daemon.sse = (request) =>
        openStream(request, async (controller, closed) => {
          connections += 1;
          const index = connections - 1;
          if (index < 2) {
            controller.enqueue(new TextEncoder().encode(formatSse(daemon_events[index])));
            await sleep(5);
            return;
          }
          controller.enqueue(new TextEncoder().encode(formatSse(daemon_events[2])));
          await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
          void closed;
        });

      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const controller = new AbortController();
      const received: UncensoredCodeEvent[] = [];
      const states: Array<{ state: StreamState; info: StreamStateInfo }> = [];
      const consume = (async () => {
        for await (const event of client.events(controller.signal, {
          backoff: { initialMs: 5, maxMs: 10, factor: 1, jitter: 0 },
          onState: (state, info) => states.push({ state, info }),
        })) {
          received.push(event);
          if (received.length === 3) controller.abort();
        }
      })();
      await waitFor(() => received.length >= 3, 3000, "reconnected events");
      await consume;
      expect(received.map((event) => (event.type === "message.delta" ? event.delta : ""))).toEqual(["a", "b", "c"]);
      expect(connections).toBeGreaterThanOrEqual(3);
      const opens = states.filter((entry) => entry.state === "open");
      expect(opens.length).toBeGreaterThanOrEqual(3);
      expect(opens[0].info.reconnected).toBe(false);
      expect(opens[1].info.reconnected).toBe(true);
      expect(opens[2].info.reconnected).toBe(true);
      const reconnecting = states.filter((entry) => entry.state === "reconnecting");
      expect(reconnecting.length).toBeGreaterThanOrEqual(2);
      expect(reconnecting[0].info.delayMs).toBe(5);
      expect(reconnecting[0].info.error).toBeTruthy();
    } finally {
      daemon.stop();
    }
  });

  test("retries after HTTP errors until the stream is available", async () => {
    const daemon = startFakeDaemon();
    try {
      let attempts = 0;
      const event = makeEvent("notice", { level: "success", message: "ready" });
      daemon.sse = (request) => {
        attempts += 1;
        if (attempts === 1) {
          return Response.json({ error: { message: "daemon warming up", code: "STARTING" } }, { status: 503 });
        }
        if (attempts === 2) {
          return new Response("gateway down", { status: 502, statusText: "Bad Gateway" });
        }
        return openStream(request, async (controller) => {
          controller.enqueue(new TextEncoder().encode(formatSse(event)));
          await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
        });
      };

      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const controller = new AbortController();
      const received: UncensoredCodeEvent[] = [];
      const errors: string[] = [];
      const consume = (async () => {
        for await (const evt of client.events(controller.signal, {
          backoff: { initialMs: 5, maxMs: 10, factor: 1, jitter: 0 },
          onState: (state, info) => {
            if (state === "reconnecting" && info.error) errors.push(info.error);
          },
        })) {
          received.push(evt);
          controller.abort();
        }
      })();
      await waitFor(() => received.length >= 1, 3000, "event after retries");
      await consume;
      expect(attempts).toBe(3);
      expect(received[0]).toMatchObject({ type: "notice", message: "ready" });
      expect(errors[0]).toBe("daemon warming up");
      expect(errors[1]).toContain("gateway down");
    } finally {
      daemon.stop();
    }
  });

  test("stops retrying when aborted while the daemon is unavailable", async () => {
    let calls = 0;
    const client = new UncensoredCodeClient({
      baseUrl: "http://127.0.0.1:9",
      token: "t",
      fetch: async () => {
        calls += 1;
        throw new TypeError("connection refused");
      },
    });
    const controller = new AbortController();
    const states: StreamState[] = [];
    const consume = (async () => {
      for await (const _event of client.events(controller.signal, {
        backoff: { initialMs: 50, maxMs: 50, jitter: 0 },
        onState: (state) => states.push(state),
      })) {
        undefined;
      }
    })();
    await waitFor(() => calls >= 1, 1000, "first attempt");
    controller.abort();
    await consume;
    expect(states[0]).toBe("connecting");
    expect(states).toContain("reconnecting");
    expect(states.at(-1)).toBe("closed");
    const callsAfterAbort = calls;
    await sleep(80);
    expect(calls).toBe(callsAfterAbort);
  });
});

describe("UncensoredCodeClient.subscribe", () => {
  test("delivers events, reports reconnects, and stops after unsubscribe", async () => {
    const daemon = startFakeDaemon();
    try {
      let connections = 0;
      const events = [
        makeEvent("notice", { sessionId: "s1", level: "info", message: "one" }, 1),
        makeEvent("notice", { sessionId: "s1", level: "info", message: "two" }, 2),
        makeEvent("notice", { sessionId: "s1", level: "info", message: "three" }, 3),
      ];
      daemon.sse = (request) =>
        openStream(request, async (controller) => {
          connections += 1;
          const index = connections - 1;
          if (index === 0) {
            controller.enqueue(new TextEncoder().encode(formatSse(events[0])));
            await sleep(5);
            return;
          }
          controller.enqueue(new TextEncoder().encode(formatSse(events[1])));
          await sleep(15);
          if (!request.signal.aborted) {
            controller.enqueue(new TextEncoder().encode(formatSse(events[2])));
          }
          await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
        });

      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const received: UncensoredCodeEvent[] = [];
      const states: StreamState[] = [];
      let reconnects = 0;
      let streamErrors = 0;
      let unsubscribe: (() => void) | undefined;
      unsubscribe = client.subscribe({
        backoff: { initialMs: 5, maxMs: 10, factor: 1, jitter: 0 },
        onEvent: (event) => {
          received.push(event);
          if (received.length === 2) {
            unsubscribe?.();
          }
        },
        onState: (state) => states.push(state),
        onReconnected: () => {
          reconnects += 1;
        },
        onError: () => {
          streamErrors += 1;
        },
      });
      await waitFor(() => received.length >= 2, 3000, "two subscribed events");
      expect(received.map((event) => (event.type === "notice" ? event.message : ""))).toEqual(["one", "two"]);
      expect(reconnects).toBe(1);
      expect(streamErrors).toBeGreaterThanOrEqual(1);
      expect(states[0]).toBe("connecting");
      expect(states).toContain("reconnecting");
      await sleep(60);
      expect(received).toHaveLength(2);
      const lastState = states.at(-1);
      expect(lastState === "closed" || lastState === "open").toBe(true);
      const countAfterUnsubscribe = received.length;
      await sleep(40);
      expect(received).toHaveLength(countAfterUnsubscribe);
      unsubscribe?.();
    } finally {
      daemon.stop();
    }
  });

  test("supports positional callbacks and external abort signals", async () => {
    const daemon = startFakeDaemon();
    try {
      const event = makeEvent("notice", { level: "info", message: "positional" });
      daemon.sse = (request) =>
        openStream(request, async (controller) => {
          controller.enqueue(new TextEncoder().encode(formatSse(event)));
          await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
        });
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const controller = new AbortController();
      const received: UncensoredCodeEvent[] = [];
      const states: StreamState[] = [];
      client.subscribe(
        (evt) => received.push(evt),
        (state) => states.push(state),
        { signal: controller.signal, backoff: { initialMs: 5, maxMs: 10, jitter: 0 } },
      );
      await waitFor(() => received.length >= 1, 2000, "positional event");
      expect(received[0]).toEqual(event);
      controller.abort();
      await waitFor(() => states.at(-1) === "closed", 2000, "closed state");
      expect(states).toContain("open");
    } finally {
      daemon.stop();
    }
  });
});
