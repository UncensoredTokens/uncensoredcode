import {
  Boxes,
  Cloud,
  Cpu,
  Globe,
  Monitor,
  Plug,
  Server,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ProviderPreset } from "@uncensoredcode/protocol";
import { PRESET_DISPLAY } from "../api";
import { cx } from "./ui";

function presetIcon(preset: ProviderPreset): LucideIcon {
  if (preset === "uncensoredtokens") return ShieldCheck;
  if (preset === "mock") return Boxes;
  if (preset === "custom") return Wrench;
  if (preset === "azure") return Cloud;
  if (preset === "ollama" || preset === "jan" || preset === "textgen") return Terminal;
  if (preset === "lmstudio") return Monitor;
  if (preset === "llamacpp" || preset === "koboldcpp") return Cpu;
  if (preset === "vllm" || preset === "localai") return Server;
  return Globe;
}

export function presetTone(preset: ProviderPreset): "cloud" | "local" | "demo" {
  return PRESET_DISPLAY[preset]?.tone ?? "local";
}

export function providerMonogram(name: string | undefined, preset: ProviderPreset): string {
  const cleaned = (name ?? PRESET_DISPLAY[preset]?.label ?? "").trim();
  if (cleaned) {
    const words = cleaned.split(/[\s._/-]+/).filter(Boolean);
    if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
    const compact = cleaned.replace(/[^a-zA-Z0-9]/g, "");
    if (compact.length >= 2) return compact.slice(0, 2).toUpperCase();
  }
  return "UC";
}

export function ProviderGlyph({ preset, size = 18 }: { preset: ProviderPreset; size?: number }) {
  const Icon = presetIcon(preset) ?? Plug;
  return <Icon size={size} aria-hidden="true" />;
}

export function ProviderAvatar({
  preset,
  size = "md",
  className,
}: {
  preset: ProviderPreset;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const tone = presetTone(preset);
  const glyph = size === "lg" ? 22 : size === "md" ? 17 : 14;
  return (
    <span className={cx("provider-avatar", `tone-${tone}`, `size-${size}`, className)} aria-hidden="true">
      <ProviderGlyph preset={preset} size={glyph} />
    </span>
  );
}

export function ProviderMonogram({
  preset,
  name,
  size = "md",
  className,
}: {
  preset: ProviderPreset;
  name?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const tone = presetTone(preset);
  return (
    <span className={cx("provider-monogram", `tone-${tone}`, `size-${size}`, className)} aria-hidden="true">
      {providerMonogram(name, preset)}
    </span>
  );
}
