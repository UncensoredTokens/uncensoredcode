import DOMPurify from "dompurify";
import { marked } from "marked";

let hooksInstalled = false;

function installHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A" && node instanceof Element) {
      const href = node.getAttribute("href") ?? "";
      if (/^(https?:|mailto:|#)/i.test(href)) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer nofollow");
      } else {
        node.removeAttribute("href");
      }
    }
  });
}

export function renderMarkdown(source: string): string {
  installHooks();
  let html: string;
  try {
    html = marked.parse(source ?? "", { async: false, gfm: true, breaks: true }) as string;
  } catch {
    const escaped = (source ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    html = `<p>${escaped}</p>`;
  }
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ["target", "rel"],
    FORBID_TAGS: ["style", "form", "input", "iframe", "object", "embed"],
  });
}
