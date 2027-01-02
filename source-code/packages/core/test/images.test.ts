import { describe, expect, test } from "bun:test";
import type { MessageImage } from "@uncensoredcode/protocol";
import { normalizeSessionRecord } from "../src/store";
import { setupFakeEngine, waitFor } from "./helpers";

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

function png(overrides: Partial<MessageImage> = {}): MessageImage {
  return {
    id: "img-1",
    name: "shot.png",
    mimeType: "image/png",
    data: Buffer.from(PNG_BYTES).toString("base64"),
    ...overrides,
  };
}

describe("image attachments", () => {
  test("stores images on the user message and passes them to the provider history", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "I can see the image." }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "What is this?", images: [png()] });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      const user = final.messages.find((message) => message.role === "user");
      expect(user?.images).toHaveLength(1);
      expect(user?.images?.[0]).toMatchObject({ id: "img-1", name: "shot.png", mimeType: "image/png", size: PNG_BYTES.length });
      const requestUser = ctx.adapter.requests[0]?.messages.find((message) => message.role === "user");
      expect(requestUser?.content).toBe("What is this?");
      expect(requestUser?.images?.[0]?.id).toBe("img-1");
    } finally {
      await ctx.cleanup();
    }
  });

  test("allows image-only messages and derives a fallback title", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "Got the image." }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "", images: [png()] });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.title).toBe("Shared image");
      const user = final.messages.find((message) => message.role === "user");
      expect(user?.content).toBe("");
      expect(user?.images).toHaveLength(1);
      expect(ctx.adapter.requests[0]?.messages.some((message) => message.role === "user" && message.images?.length === 1)).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("rejects files whose bytes do not match the declared image type", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "unused" }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await expect(ctx.engine.sendMessage(session.id, { text: "look", images: [png({ mimeType: "image/jpeg" })] })).rejects.toMatchObject({
        code: "invalid_image",
      });
      const final = ctx.engine.getSession(session.id);
      expect(final.messages).toHaveLength(0);
    } finally {
      await ctx.cleanup();
    }
  });

  test("rejects images in Swarm mode", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "unused" }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await expect(ctx.engine.enqueueMessage(session.id, { text: "goal", images: [png()], mode: "swarm" })).rejects.toThrow("Swarm mode does not support images");
      expect(ctx.engine.getSession(session.id).queue).toHaveLength(0);
    } finally {
      await ctx.cleanup();
    }
  });

  test("queued messages carry their images into the dispatched run", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "Queued image received." }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      const queued = await ctx.engine.enqueueMessage(session.id, { text: "", images: [png()], mode: "build" });
      expect(queued.item.images).toHaveLength(1);
      await waitFor(() => ctx.engine.getSession(session.id).messages.some((message) => message.role === "user"), 5000, "queued run start");
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      const user = final.messages.find((message) => message.role === "user");
      expect(user?.images?.[0]?.id).toBe("img-1");
      expect(final.queue[0]?.images?.[0]?.id).toBe("img-1");
      expect(ctx.adapter.requests[0]?.messages.some((message) => message.role === "user" && message.images?.length === 1)).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("editing an image message keeps its images", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "First answer." }, { text: "Second answer." }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Old caption", images: [png()] });
      await ctx.engine.waitForIdle(session.id);
      const user = ctx.engine.getSession(session.id).messages.find((message) => message.role === "user");
      if (!user) throw new Error("missing user message");
      await ctx.engine.editMessage(session.id, { messageId: user.id, text: "New caption" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      const edited = final.messages.find((message) => message.role === "user");
      expect(edited?.content).toBe("New caption");
      expect(edited?.images?.[0]?.id).toBe("img-1");
      const lastRequestUser = ctx.adapter.requests[ctx.adapter.requests.length - 1]?.messages.find((message) => message.role === "user");
      expect(lastRequestUser?.images?.[0]?.id).toBe("img-1");
    } finally {
      await ctx.cleanup();
    }
  });

  test("session normalization keeps valid queued images and drops invalid ones", () => {
    const record = normalizeSessionRecord({
      id: "ses-images",
      workspace: "/work/demo",
      messages: [
        {
          id: "u1",
          role: "user",
          content: "look",
          createdAt: "2026-01-01T00:00:00.000Z",
          images: [png(), { ...png({ id: "bad-message" }), mimeType: "image/bmp" }, { ...png({ id: "bad-data" }), data: "not base64!!" }],
        },
      ],
      queue: [
        {
          id: "q1",
          text: "",
          mode: "build",
          autoApprove: false,
          status: "queued",
          createdAt: "2026-01-01T00:00:00.000Z",
          images: [png(), { ...png({ id: "bad" }), mimeType: "image/bmp" }],
        },
      ],
    });
    expect(record?.messages[0]?.images).toHaveLength(1);
    expect(record?.messages[0]?.images?.[0]).toMatchObject({ id: "img-1", size: PNG_BYTES.length });
    expect(record?.queue[0]?.images).toHaveLength(1);
    expect(record?.queue[0]?.images?.[0]).toMatchObject({ id: "img-1", size: PNG_BYTES.length });
  });
});
