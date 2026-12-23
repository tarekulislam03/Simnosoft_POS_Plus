import type { Update } from "@tauri-apps/plugin-updater";

export type UpdateDownloadState =
  | { phase: "idle" }
  | {
      phase: "downloading";
      downloadedBytes: number;
      totalBytes: number | null;
      percent: number;
    }
  | { phase: "installing" }
  | { phase: "error"; message: string };

interface UpdateModalProps {
  update: Update;
  currentVersion: string;
  downloadState: UpdateDownloadState;
  onInstall: () => void;
  onClose: () => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateModal({
  update,
  currentVersion,
  downloadState,
  onInstall,
  onClose,
}: UpdateModalProps) {
  const isBusy =
    downloadState.phase === "downloading" ||
    downloadState.phase === "installing";

  const percent =
    downloadState.phase === "downloading"
      ? downloadState.percent
      : downloadState.phase === "installing"
        ? 100
        : 0;

  return (
    <div
      className="modal-backdrop confirm-backdrop"
      onClick={(e) => {
        if (!isBusy && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="aero-modal narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-modal-title"
      >
        <div className="aero-titlebar">
          <span id="update-modal-title">
            Update Available — v{update.version}
          </span>
          <button
            type="button"
            className="aero-btn sm"
            disabled={isBusy}
            aria-label="Close"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="modal-body form-stack">
          <div className="update-version-row">
            <span>
              Current: <strong>v{currentVersion}</strong>
            </span>
            <span>→</span>
            <span>
              New: <strong className="staff-payable-positive">v{update.version}</strong>
            </span>
          </div>

          {update.body && (
            <div className="update-notes-box">{update.body}</div>
          )}

          {downloadState.phase === "error" && (
            <div className="error-banner">{downloadState.message}</div>
          )}

          {(downloadState.phase === "downloading" ||
            downloadState.phase === "installing") && (
            <div className="update-progress-wrap">
              <div className="update-progress-meta">
                <span>
                  {downloadState.phase === "installing"
                    ? "Installing update & restarting..."
                    : "Downloading update..."}
                </span>
                <strong>
                  {downloadState.phase === "downloading" &&
                  downloadState.totalBytes
                    ? `${formatMb(downloadState.downloadedBytes)} / ${formatMb(
                        downloadState.totalBytes
                      )} (${percent}%)`
                    : `${percent}%`}
                </strong>
              </div>
              <div
                className="update-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
              >
                <div
                  className="update-progress-fill"
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="aero-btn"
            disabled={isBusy}
            onClick={onClose}
          >
            Later
          </button>
          <button
            type="button"
            className="aero-btn primary"
            disabled={isBusy}
            onClick={onInstall}
          >
            {downloadState.phase === "downloading"
              ? `Downloading ${percent}%...`
              : downloadState.phase === "installing"
                ? "Installing..."
                : "Update Now"}
          </button>
        </div>
      </div>
    </div>
  );
}
