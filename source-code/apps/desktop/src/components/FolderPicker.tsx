import { useCallback, useEffect, useState } from "react";
import { ArrowUp, ChevronRight, Folder, FolderOpen, HardDrive, Home } from "lucide-react";
import type { DirectoryListing } from "@uncensoredcode/protocol";
import { errorMessage } from "../api";
import type { UncensoredCodeClient } from "../api";
import { Modal, Spinner } from "./ui";

export interface FolderPickerProps {
  open: boolean;
  client: UncensoredCodeClient | null;
  initialPath?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export function FolderPicker({ open, client, initialPath, onSelect, onClose }: FolderPickerProps) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [pathInput, setPathInput] = useState(initialPath ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (target?: string, fallbackToHome = false): Promise<void> => {
      if (!client) return;
      setLoading(true);
      setError(null);
      try {
        const result = await client.listDirectories(target);
        setListing(result);
        setPathInput(result.path);
      } catch (loadError) {
        if (fallbackToHome && target) {
          setLoading(false);
          await load(undefined, false);
          return;
        }
        setError(errorMessage(loadError));
      } finally {
        setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    if (!open) return;
    setListing(null);
    setError(null);
    setPathInput(initialPath ?? "");
    void load(initialPath, Boolean(initialPath));
  }, [initialPath, load, open]);

  const submitPath = () => {
    const target = pathInput.trim();
    if (!target) {
      void load(undefined);
      return;
    }
    void load(target);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Choose project folder"
      subtitle="UncensoredCode works inside the folder you pick. Existing files stay where they are."
      size="xl"
      className="folder-modal"
      footer={
        <>
          <span className="skills-foot-note">{listing ? listing.path : "Pick a folder to start a new session in it."}</span>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => listing && onSelect(listing.path)} disabled={!listing || loading}>
            <FolderOpen size={14} /> Select this folder
          </button>
        </>
      }
    >
      <div className="folder-picker">
        <form
          className="folder-path-form"
          onSubmit={(event) => {
            event.preventDefault();
            submitPath();
          }}
        >
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => listing?.parent && void load(listing.parent)} disabled={!listing?.parent || loading} title="Parent folder">
            <ArrowUp size={14} /> Up
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load(listing?.home)} disabled={!listing?.home || loading} title="Home folder">
            <Home size={14} /> Home
          </button>
          <input
            className="input folder-path-input"
            value={pathInput}
            onChange={(event) => setPathInput(event.target.value)}
            placeholder="Type or paste a folder path…"
            aria-label="Folder path"
            spellCheck={false}
          />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={loading || !pathInput.trim()}>
            Go
          </button>
        </form>

        {listing && listing.roots.length > 1 && (
          <div className="folder-roots" aria-label="Drives">
            {listing.roots.map((root) => (
              <button key={root} type="button" className={root === listing.path ? "folder-root is-active" : "folder-root"} onClick={() => void load(root)} disabled={loading}>
                <HardDrive size={12} /> {root.replace(/\\$/, "")}
              </button>
            ))}
          </div>
        )}

        {error && (
          <div className="folder-error" role="alert">
            {error}
          </div>
        )}

        <div className="folder-list" aria-label="Folders">
          {loading && !listing ? (
            <div className="folder-empty">
              <Spinner size={16} /> Opening folder…
            </div>
          ) : !listing ? (
            <div className="folder-empty">Choose a folder to begin.</div>
          ) : (
            <>
              {listing.parent && (
                <button type="button" className="folder-row is-parent" onClick={() => void load(listing.parent)} disabled={loading}>
                  <span className="folder-row-icon">
                    <ArrowUp size={15} aria-hidden="true" />
                  </span>
                  <span className="folder-row-name">..</span>
                  <span className="folder-row-hint">parent folder</span>
                </button>
              )}
              {listing.directories.length === 0 && !listing.parent && <div className="folder-empty">No subfolders here.</div>}
              {listing.directories.length === 0 && listing.parent && <div className="folder-empty">No subfolders in this folder — you can still select it.</div>}
              {listing.directories.map((directory) => (
                <button key={directory.path} type="button" className="folder-row" onClick={() => void load(directory.path)} disabled={loading}>
                  <span className="folder-row-icon">
                    <Folder size={15} aria-hidden="true" />
                  </span>
                  <span className="folder-row-name">{directory.name}</span>
                  <ChevronRight size={14} className="folder-row-chevron" aria-hidden="true" />
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

export default FolderPicker;
