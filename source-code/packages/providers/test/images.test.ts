import { describe, expect, test } from "bun:test";
import type { MessageImage } from "@uncensoredcode/protocol";
import { mapAnthropicMessages } from "../src/anthropic";
import { buildChatGptRequestBody } from "../src/chatgpt";
import { mapChatMessages } from "../src/openai";
import type { ChatMessage } from "../src/types";

const IMAGE: MessageImage = {
  id: "img-1",
  name: "shot.png",
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUg==",
};
const DATA_URL = `data:image/png;base64,${IMAGE.data}`;

function user(content: string, images?: MessageImage[]): ChatMessage {
  return { role: "user", content, ...(images ? { images } : {}) };
}

describe("provider image mapping", () => {
  test("OpenAI-compatible maps user images to image_url data URLs", () => {
    const mapped = mapChatMessages([user("Inspect this", [IMAGE])]);
    expect(mapped).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Inspect this" },
          { type: "image_url", image_url: { url: DATA_URL } },
        ],
      },
    ]);
    expect(mapChatMessages([user("", [IMAGE])])).toEqual([
      { role: "user", content: [{ type: "image_url", image_url: { url: DATA_URL } }] },
    ]);
    expect(mapChatMessages([user("plain")])).toEqual([{ role: "user", content: "plain" }]);
  });

  test("Anthropic maps user images to base64 image blocks", () => {
    const mapped = mapAnthropicMessages([user("Inspect this", [IMAGE])]);
    expect(mapped.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Inspect this" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: IMAGE.data } },
        ],
      },
    ]);
    const imageOnly = mapAnthropicMessages([user("", [IMAGE])]);
    expect(imageOnly.messages).toEqual([
      { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: IMAGE.data } }] },
    ]);
    const whitespaceOnly = mapAnthropicMessages([user("   ", [IMAGE])]);
    expect(whitespaceOnly.messages).toEqual([
      { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: IMAGE.data } }] },
    ]);
  });

  test("ChatGPT Responses maps user images to input_image content", () => {
    const body = buildChatGptRequestBody({
      model: "gpt-test",
      messages: [user("Inspect this", [IMAGE])],
      tools: [],
    });
    expect(body.input).toEqual([
      {
        role: "user",
        content: [
          { type: "input_text", text: "Inspect this" },
          { type: "input_image", image_url: DATA_URL },
        ],
      },
    ]);
    const imageOnly = buildChatGptRequestBody({ model: "gpt-test", messages: [user("", [IMAGE])], tools: [] });
    expect(imageOnly.input).toEqual([
      { role: "user", content: [{ type: "input_image", image_url: DATA_URL }] },
    ]);
  });
});
