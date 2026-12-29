import { describe, expect, test } from "bun:test";
import {
  PROVIDER_PRESETS,
  PROVIDER_PRESET_IDS,
  detectProviderPresetForKey,
  getPreset,
  providerPresetSchema,
} from "../src";

describe("provider preset manifest", () => {
  test("defines one complete preset for every id", () => {
    expect(PROVIDER_PRESETS.map((preset) => preset.id)).toEqual([...PROVIDER_PRESET_IDS]);
    expect(new Set(PROVIDER_PRESET_IDS).size).toBe(PROVIDER_PRESET_IDS.length);
    for (const id of PROVIDER_PRESET_IDS) {
      const preset = getPreset(id);
      expect(preset).toBeDefined();
      expect(preset?.label.length).toBeGreaterThan(0);
      expect(preset?.description.length).toBeGreaterThan(0);
      expect(providerPresetSchema.safeParse(id).success).toBe(true);
    }
  });

  test("covers many cloud and local providers with clear auth rules", () => {
    expect(PROVIDER_PRESETS.length).toBeGreaterThanOrEqual(35);
    const cloud = PROVIDER_PRESETS.filter((preset) => preset.category === "cloud");
    const local = PROVIDER_PRESETS.filter((preset) => preset.category === "local");
    expect(cloud.length).toBeGreaterThanOrEqual(25);
    expect(local.length).toBeGreaterThanOrEqual(8);
    for (const preset of cloud) {
      const signIn = preset.id === "chatgpt";
      expect(preset.requiresApiKey).toBe(!signIn);
      expect(preset.allowBlankKey).toBe(signIn);
      if (signIn) expect(preset.keyUrl).toBeUndefined();
      else expect(preset.keyUrl).toMatch(/^https:\/\//);
      expect(preset.baseUrl).toMatch(/^https:\/\//);
    }
    for (const preset of local) {
      expect(preset.allowBlankKey).toBe(true);
      expect(preset.requiresApiKey).toBe(false);
      expect(preset.baseUrl).toMatch(/^http:\/\//);
    }
    expect(getPreset("uncensoredtokens")?.category).toBe("recommended");
    expect(getPreset("anthropic")?.kind).toBe("anthropic");
    expect(getPreset("uncensoredtokens")?.description).toContain("$12/month");
  });

  test("detects keys only when a prefix uniquely identifies one provider", () => {
    expect(detectProviderPresetForKey("ut_live_abc123")?.id).toBe("uncensoredtokens");
    expect(detectProviderPresetForKey("sk-ant-api03-abc")?.id).toBe("anthropic");
    expect(detectProviderPresetForKey("sk-or-v1-abc")?.id).toBe("openrouter");
    expect(detectProviderPresetForKey("sk-proj-abc")?.id).toBe("openai");
    expect(detectProviderPresetForKey("AIzaSyABC")?.id).toBe("google");
    expect(detectProviderPresetForKey("xai-abc")?.id).toBe("xai");
    expect(detectProviderPresetForKey("gsk_abc")?.id).toBe("groq");
    expect(detectProviderPresetForKey("fw_abc")?.id).toBe("fireworks");
    expect(detectProviderPresetForKey("pplx-abc")?.id).toBe("perplexity");
    expect(detectProviderPresetForKey("csk-abc")?.id).toBe("cerebras");
    expect(detectProviderPresetForKey("cpk_abc")?.id).toBe("chutes");
    expect(detectProviderPresetForKey("hf_abc")?.id).toBe("huggingface");
    expect(detectProviderPresetForKey("sk-generic")?.id).toBeUndefined();
    expect(detectProviderPresetForKey("mystery-token")).toBeUndefined();
    expect(detectProviderPresetForKey("   ")).toBeUndefined();
  });
});
