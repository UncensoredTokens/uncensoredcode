import { describe, expect, test } from "bun:test";
import {
  MAX_MESSAGE_IMAGES,
  MAX_MESSAGE_IMAGE_BYTES,
  enqueueMessageSchema,
  hasMessageContent,
  normalizeMessageImages,
  sendMessageSchema,
  type MessageImage,
} from "../src/index";

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

function image(overrides: Partial<MessageImage> = {}): MessageImage {
  return {
    id: "img-1",
    name: "shot.png",
    mimeType: "image/png",
    data: Buffer.from(PNG_BYTES).toString("base64"),
    ...overrides,
  };
}

describe("message image validation", () => {
  test("accepts image-only and text-plus-image messages", () => {
    expect(sendMessageSchema.safeParse({ text: "", images: [image()] }).success).toBe(true);
    expect(sendMessageSchema.safeParse({ text: "look", images: [image()] }).success).toBe(true);
    expect(sendMessageSchema.safeParse({ text: "", images: [] }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ text: "   " }).success).toBe(false);
    expect(enqueueMessageSchema.safeParse({ text: "", images: [image()], mode: "plan" }).success).toBe(true);
  });

  test("rejects too many images, unsupported types, invalid base64, and oversized images", () => {
    const tooMany = Array.from({ length: MAX_MESSAGE_IMAGES + 1 }, (_, index) => image({ id: `img-${index}` }));
    expect(sendMessageSchema.safeParse({ text: "x", images: tooMany }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ text: "x", images: [image({ mimeType: "image/svg+xml" as MessageImage["mimeType"] })] }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ text: "x", images: [image({ data: "not base64!!" })] }).success).toBe(false);
    const oversized = "A".repeat(Math.ceil((MAX_MESSAGE_IMAGE_BYTES + 1) / 3) * 4);
    expect(sendMessageSchema.safeParse({ text: "x", images: [image({ data: oversized })] }).success).toBe(false);
  });

  test("rejects images for Swarm queue items", () => {
    expect(enqueueMessageSchema.safeParse({ text: "goal", images: [image()], mode: "swarm" }).success).toBe(false);
    expect(enqueueMessageSchema.safeParse({ text: "goal", images: [image()], mode: "build" }).success).toBe(true);
  });

  test("hasMessageContent treats either text or images as content", () => {
    expect(hasMessageContent("hi", undefined)).toBe(true);
    expect(hasMessageContent("", [image()])).toBe(true);
    expect(hasMessageContent("   ", [image()])).toBe(true);
    expect(hasMessageContent("", [])).toBe(false);
    expect(hasMessageContent("  ", undefined)).toBe(false);
  });

  test("normalizeMessageImages sanitizes entries, computes size, and caps the list", () => {
    const valid = normalizeMessageImages([
      { ...image(), size: 999, data: ` ${image().data} ` },
      { ...image({ id: "bad", mimeType: "image/bmp" as MessageImage["mimeType"] }) },
      { ...image({ id: "bad2", data: "not base64!!" }) },
      ...Array.from({ length: 5 }, (_, index) => image({ id: `extra-${index}` })),
    ]);
    expect(valid).toHaveLength(MAX_MESSAGE_IMAGES);
    expect(valid[0]).toEqual({ ...image(), size: PNG_BYTES.length });
    expect(valid.some((item) => item.id === "bad" || item.id === "bad2")).toBe(false);
  });
});
