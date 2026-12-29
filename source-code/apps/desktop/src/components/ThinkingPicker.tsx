import { useEffect, useRef, useState } from "react";
import { Brain, Check, ChevronDown } from "lucide-react";
import { THINKING_LEVELS } from "@uncensoredcode/protocol";
import type { ThinkingLevel, ThinkingSupport } from "@uncensoredcode/protocol";
import { cx } from "./ui";

const LEVEL_COPY: Record<ThinkingLevel, { label: string; description: string }> = {
  off: { label: "Off", description: "Fastest replies; no deliberate reasoning where the provider allows disabling it." },
  low: { label: "Low", description: "Quick edits and simple questions." },
  medium: { label: "Medium", description: "Balanced speed and depth for everyday work." },
  high: { label: "High", description: "Default. Deeper planning and care for coding, debugging, and HTML." },
};

const LEVEL_TITLE: Record<ThinkingLevel, string> = {
  off: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
};

export interface ThinkingPickerProps {
  value: ThinkingLevel;
  onChange: (level: ThinkingLevel) => void;
  support: ThinkingSupport;
  checking?: boolean;
}

export function ThinkingPicker({ value, onChange, support, checking = false }: ThinkingPickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (support !== "supported") setOpen(false);
  }, [support]);

  if (checking) {
    return (
      <span className="thinking-chip is-checking" title="Checking whether this model supports thinking levels">
        <Brain size={13} aria-hidden="true" />
        <span className="thinking-chip-label">Thinking</span>
        <span className="thinking-chip-value">Checking…</span>
      </span>
    );
  }

  if (support === "unsupported") {
    return (
      <span className="thinking-chip is-unavailable" title="This model does not report or accept thinking level controls">
        <Brain size={13} aria-hidden="true" />
        <span className="thinking-chip-label">Thinking</span>
        <span className="thinking-chip-value">Unavailable</span>
      </span>
    );
  }

  if (support !== "supported") return null;

  return (
    <div className="thinking-picker" ref={rootRef}>
      <button
        type="button"
        className={cx("thinking-chip", "is-supported", open && "is-open")}
        onClick={() => setOpen((next) => !next)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Thinking level: ${LEVEL_TITLE[value]}`}
        title={`Thinking level: ${LEVEL_TITLE[value]} — click to change`}
      >
        <Brain size={13} aria-hidden="true" />
        <span className="thinking-chip-label">Thinking</span>
        <span className="thinking-chip-value">{LEVEL_TITLE[value]}</span>
        <ChevronDown size={12} className={cx("thinking-chevron", open && "is-open")} aria-hidden="true" />
      </button>

      {open && (
        <div className="thinking-popover" role="listbox" aria-label="Thinking level">
          <div className="thinking-popover-head">
            <div className="thinking-popover-title">Thinking level</div>
            <div className="thinking-popover-sub">Applies to this session and its subagents</div>
          </div>
          {THINKING_LEVELS.map((level) => {
            const selected = level === value;
            return (
              <button
                key={level}
                type="button"
                role="option"
                aria-selected={selected}
                className={cx("thinking-option", selected && "is-selected")}
                onClick={() => {
                  onChange(level);
                  setOpen(false);
                }}
              >
                <span className="thinking-option-check">{selected && <Check size={13} aria-hidden="true" />}</span>
                <span className="thinking-option-body">
                  <span className="thinking-option-label">{LEVEL_COPY[level].label}</span>
                  <span className="thinking-option-desc">{LEVEL_COPY[level].description}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default ThinkingPicker;
