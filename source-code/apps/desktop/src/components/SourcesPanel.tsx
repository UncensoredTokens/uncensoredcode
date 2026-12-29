import { useState } from "react";
import { AlertCircle, BookOpen, ChevronDown, ExternalLink, Globe, Search } from "lucide-react";
import type { ResearchSource } from "@uncensoredcode/protocol";
import { relativeTime } from "../lib/format";
import { cx } from "./ui";

function SourceRow({ source }: { source: ResearchSource }) {
  const [open, setOpen] = useState(false);
  const isSearch = source.kind === "search";
  const title = isSearch ? source.query : source.title;
  const subtitle = isSearch
    ? `${source.results.length} ${source.results.length === 1 ? "result" : "results"}${source.isError ? " · search failed" : ""}`
    : source.isError
      ? "Could not read this page"
      : source.domain || source.url;
  return (
    <div className={cx("source-item", open && "is-open", source.isError && "is-error")}>
      <button type="button" className="source-head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span className="source-kind" title={isSearch ? "Web search" : "Fetched page"}>
          {source.isError ? <AlertCircle size={14} aria-hidden="true" /> : isSearch ? <Search size={14} aria-hidden="true" /> : <Globe size={14} aria-hidden="true" />}
        </span>
        <span className="source-body">
          <span className="source-title">{title}</span>
          <span className="source-meta">
            <span className="source-type">{isSearch ? "Search" : "Page"}</span>
            <span>{subtitle}</span>
          </span>
        </span>
        <span className="source-time">{relativeTime(source.createdAt)}</span>
        <ChevronDown size={13} className={cx("tool-chevron", open && "is-open")} aria-hidden="true" />
      </button>
      {open && (
        <div className="source-detail">
          {isSearch ? (
            source.results.length === 0 ? (
              <div className="source-empty">{source.isError ? "The search request failed." : "No results were returned for this query."}</div>
            ) : (
              <ol className="source-results">
                {source.results.map((result, index) => (
                  <li key={`${result.url}-${index}`}>
                    <div className="source-result-title">
                      {result.url ? (
                        <a href={result.url} target="_blank" rel="noreferrer noopener">
                          {result.title || result.url}
                        </a>
                      ) : (
                        result.title
                      )}
                    </div>
                    {result.domain && <div className="source-result-domain">{result.domain}</div>}
                    {result.snippet && <div className="source-result-snippet">{result.snippet}</div>}
                  </li>
                ))}
              </ol>
            )
          ) : (
            <>
              <div className="source-page-actions">
                {source.url && (
                  <a className="source-open-link" href={source.url} target="_blank" rel="noreferrer noopener">
                    <ExternalLink size={12} aria-hidden="true" /> Open page
                  </a>
                )}
                {source.requestedUrl && source.requestedUrl !== source.url && (
                  <span className="source-requested" title={source.requestedUrl}>Redirected from {source.requestedUrl}</span>
                )}
              </div>
              {source.excerpt ? (
                <div className="source-excerpt" tabIndex={0}>{source.excerpt}</div>
              ) : (
                <div className="source-empty">No readable text was captured from this page.</div>
              )}
              {source.truncated && <div className="source-note">Excerpt was truncated when the page was fetched.</div>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function SourcesPanel({ sources }: { sources: ResearchSource[] }) {
  if (sources.length === 0) {
    return (
      <div className="panel-empty-state">
        <span className="panel-empty-icon"><BookOpen size={22} aria-hidden="true" /></span>
        <h3>No sources yet</h3>
        <p>When UncensoredCode searches the web or reads a page, every query and source appears here with the excerpt it saw.</p>
      </div>
    );
  }
  const searches = sources.filter((source) => source.kind === "search").length;
  const pages = sources.length - searches;
  return (
    <div className="sources-panel">
      <div className="sources-summary">
        {searches > 0 && <span>{searches} {searches === 1 ? "search" : "searches"}</span>}
        {pages > 0 && <span>{pages} {pages === 1 ? "page" : "pages"}</span>}
        {sources.some((source) => source.isError) && (
          <span className="sources-error-count">{sources.filter((source) => source.isError).length} failed</span>
        )}
      </div>
      <div className="sources-list">
        {sources.map((source) => (
          <SourceRow key={source.id} source={source} />
        ))}
      </div>
    </div>
  );
}
