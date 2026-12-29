import { Boxes } from "lucide-react";
import { resolveModelBrand } from "@uncensoredcode/protocol";
import type { ModelBrandId } from "@uncensoredcode/protocol";
import deepseekSvg from "../assets/models/deepseek.svg?raw";
import openaiSvg from "../assets/models/openai.svg?raw";
import anthropicSvg from "../assets/models/anthropic.svg?raw";
import googleSvg from "../assets/models/google.svg?raw";
import xaiSvg from "../assets/models/xai.svg?raw";
import mistralSvg from "../assets/models/mistral.svg?raw";
import metaSvg from "../assets/models/meta.svg?raw";
import qwenSvg from "../assets/models/qwen.svg?raw";
import moonshotSvg from "../assets/models/moonshot.svg?raw";
import zhipuSvg from "../assets/models/zhipu.svg?raw";
import cohereSvg from "../assets/models/cohere.svg?raw";
import perplexitySvg from "../assets/models/perplexity.svg?raw";
import microsoftSvg from "../assets/models/microsoft.svg?raw";
import amazonSvg from "../assets/models/amazon.svg?raw";
import nvidiaSvg from "../assets/models/nvidia.svg?raw";
import { cx } from "./ui";

// Real AI brand marks bundled from @lobehub/icons-static-svg (MIT, see assets/models/ATTRIBUTION.md).
const BRAND_SVGS: Record<ModelBrandId, string> = {
  deepseek: deepseekSvg,
  openai: openaiSvg,
  anthropic: anthropicSvg,
  google: googleSvg,
  xai: xaiSvg,
  mistral: mistralSvg,
  meta: metaSvg,
  qwen: qwenSvg,
  moonshot: moonshotSvg,
  zhipu: zhipuSvg,
  cohere: cohereSvg,
  perplexity: perplexitySvg,
  microsoft: microsoftSvg,
  amazon: amazonSvg,
  nvidia: nvidiaSvg,
};

export interface ModelIconProps {
  modelId?: string | null;
  preset?: string | null;
  size?: number;
  className?: string;
}

/** Real brand SVG for the model family; falls back to a neutral model glyph. */
export function ModelIcon({ modelId, preset, size = 16, className }: ModelIconProps) {
  const brand = resolveModelBrand(modelId, preset);
  if (!brand) {
    return (
      <span className={cx("model-icon", "is-fallback", className)} style={{ width: size, height: size }} aria-hidden="true">
        <Boxes size={Math.max(12, size - 3)} />
      </span>
    );
  }
  return (
    <span
      className={cx("model-icon", `brand-${brand.id}`, className)}
      style={{ width: size, height: size, color: brand.color }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: BRAND_SVGS[brand.id] }}
    />
  );
}

export interface ModelBrandTagProps {
  modelId?: string | null;
  preset?: string | null;
  size?: number;
  className?: string;
  compact?: boolean;
}

/** Brand icon + brand name tag shown beside a model id. Renders nothing for unknown brands. */
export function ModelBrandTag({ modelId, preset, size = 14, className, compact = false }: ModelBrandTagProps) {
  const brand = resolveModelBrand(modelId, preset);
  if (!brand) return null;
  return (
    <span
      className={cx("model-brand-tag", compact && "is-compact", className)}
      style={{ color: brand.color, borderColor: `${brand.color}59`, background: `${brand.color}14` }}
      title={`${brand.label} model`}
    >
      <ModelIcon modelId={modelId} preset={preset} size={size} />
      {!compact && <span>{brand.label}</span>}
    </span>
  );
}

/** Text-only brand pill for places that already show the brand icon. */
export function ModelBrandLabel({ modelId, preset, className }: ModelBrandTagProps) {
  const brand = resolveModelBrand(modelId, preset);
  if (!brand) return null;
  return (
    <span
      className={cx("model-brand-tag", "is-label", className)}
      style={{ color: brand.color, borderColor: `${brand.color}59`, background: `${brand.color}14` }}
      title={`${brand.label} model`}
    >
      {brand.label}
    </span>
  );
}

export default ModelIcon;
