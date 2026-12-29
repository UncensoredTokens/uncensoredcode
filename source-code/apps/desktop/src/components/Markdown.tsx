import { useMemo } from "react";
import { renderMarkdown } from "../lib/markdown";
import { cx } from "./ui";

export function Markdown({
  content,
  className,
  streaming,
}: {
  content: string;
  className?: string;
  streaming?: boolean;
}) {
  const html = useMemo(() => renderMarkdown(content), [content]);
  return <div className={cx("markdown", streaming && "is-streaming", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

export default Markdown;
