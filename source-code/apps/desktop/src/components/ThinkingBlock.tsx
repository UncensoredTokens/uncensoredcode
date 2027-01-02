import { useLayoutEffect, useRef } from "react";
import { Brain, ChevronDown } from "lucide-react";
import { cx } from "./ui";

export interface ThinkingBlockProps {
  text: string;
  model: string;
  active: boolean;
  expanded: boolean;
  onToggle: () => void;
}

export function ThinkingBlock({ text, model, active, expanded, onToggle }: ThinkingBlockProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);

  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (!element || !expanded) return;
    if (active && followRef.current) element.scrollTop = element.scrollHeight;
  }, [text, expanded, active]);

  useLayoutEffect(() => {
    if (!expanded) return;
    followRef.current = true;
    const element = bodyRef.current;
    if (element && active) element.scrollTop = element.scrollHeight;
  }, [expanded, active]);

  const handleScroll = () => {
    const element = bodyRef.current;
    if (!element) return;
    followRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 28;
  };

  return (
    <div className={cx("thinking-block", active && "is-active", expanded && "is-open")}>
      <button
        type="button"
        className="thinking-head"
        onClick={onToggle}
        aria-expanded={expanded}
        title={expanded ? "Hide thinking" : "Show full thinking"}
      >
        <span className="thinking-icon" aria-hidden="true">
          {active ? (
            <span className="thinking-cue">
              <i />
              <i />
              <i />
            </span>
          ) : (
            <Brain size={13} />
          )}
        </span>
        <span className="thinking-label">
          {active ? (
            <>
              <strong>{model}</strong> is thinking
            </>
          ) : (
            <>Thought <span className="thinking-model">· {model}</span></>
          )}
        </span>
        <ChevronDown size={13} className={cx("tool-chevron", expanded && "is-open")} aria-hidden="true" />
      </button>
      {expanded && (
        <div className="thinking-body" ref={bodyRef} onScroll={handleScroll} tabIndex={0} role="region" aria-label="Full model thinking">
          {text || (active ? "Waiting for the first thought…" : "")}
        </div>
      )}
    </div>
  );
}

export default ThinkingBlock;
