import { Download, ExternalLink } from "lucide-react";
import type { UpdateAsset, UpdateCheckResponse } from "@uncensoredcode/protocol";
import { openExternal } from "../api";
import { Modal } from "./ui";

function pickPreferredAsset(assets: UpdateAsset[]): UpdateAsset | undefined {
  const isWindows = typeof navigator !== "undefined" && /win/i.test(navigator.userAgent || navigator.platform || "");
  if (isWindows) {
    return assets.find((asset) => /_x64-setup\.exe$/i.test(asset.name)) ?? assets.find((asset) => /\.exe$/i.test(asset.name));
  }
  return assets.find((asset) => /linux-x64\.run$/i.test(asset.name)) ?? assets[0];
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function UpdateModal({
  open,
  update,
  onClose,
  onDismiss,
}: {
  open: boolean;
  update: UpdateCheckResponse | null;
  onClose: () => void;
  onDismiss: (version: string) => void;
}) {
  if (!update) return null;
  const preferred = pickPreferredAsset(update.assets);
  const latestLabel = update.latestVersion ? `v${update.latestVersion}` : "Latest";
  const currentLabel = `v${update.currentVersion}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={update.available ? `Update available · ${latestLabel}` : `UncensoredCode ${currentLabel}`}
      subtitle={
        update.available
          ? `You are running ${currentLabel}. A newer release is ready on GitHub.`
          : update.error
            ? update.error
            : "You are on the latest release."
      }
      footer={
        <div className="modal-actions">
          {update.available && update.latestVersion && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                onDismiss(update.latestVersion!);
                onClose();
              }}
            >
              Remind me later
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          {update.releaseUrl && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                void openExternal(update.releaseUrl!);
              }}
            >
              <ExternalLink size={14} aria-hidden="true" />
              <span>Release notes</span>
            </button>
          )}
          {update.available && preferred && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void openExternal(preferred.url);
                onClose();
              }}
            >
              <Download size={14} aria-hidden="true" />
              <span>
                Download{formatBytes(preferred.size) ? ` (${formatBytes(preferred.size)})` : ""}
              </span>
            </button>
          )}
        </div>
      }
    >
      {update.available && update.notes ? (
        <div className="update-notes" style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.5, color: "var(--ink-secondary)", maxHeight: 240, overflowY: "auto" }}>
          {update.notes}
        </div>
      ) : (
        <div style={{ fontSize: 13, lineHeight: 1.5, color: "var(--ink-secondary)" }}>
          {update.available
            ? preferred
              ? `Download ${preferred.name} to upgrade from ${currentLabel} to ${latestLabel}.`
              : `Open the GitHub release page to download ${latestLabel}.`
            : update.error
              ? "Automatic update checks resume once the repository is public and reachable."
              : `Current version ${currentLabel} matches the latest GitHub release.`}
        </div>
      )}
    </Modal>
  );
}
