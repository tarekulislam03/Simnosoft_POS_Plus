import { useState } from "react";
import { api } from "../api";
import type { LicenseStatus } from "../types";

interface LicenseActivationScreenProps {
  license: LicenseStatus;
  onActivated: (next: LicenseStatus) => void;
  onClose?: () => void;
}

export function LicenseActivationScreen({
  license,
  onActivated,
  onClose,
}: LicenseActivationScreenProps) {
  const [keyInput, setKeyInput] = useState("");
  const [copied, setCopied] = useState(false);
  const [activating, setActivating] = useState(false);
  const [err, setErr] = useState<string | null>(license.error);

  async function handleCopyMachineId() {
    try {
      await navigator.clipboard.writeText(license.machine_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErr("Could not copy to clipboard. Please copy the Machine ID manually.");
    }
  }

  async function handleActivate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = keyInput.trim();
    if (!trimmed) {
      setErr("Please paste your license key.");
      return;
    }
    setActivating(true);
    setErr(null);
    try {
      const next = await api.activateLicense(trimmed);
      onActivated(next);
    } catch (error) {
      setErr(String(error));
    } finally {
      setActivating(false);
    }
  }

  const titleLabel =
    license.status === "clock_tampered"
      ? "System Clock Verification Failed"
      : license.status === "expired"
        ? "Renew License Key"
        : "Activate Simnosoft POS Plus";

  return (
    <div className={onClose ? "modal-backdrop confirm-backdrop" : "activation-shell"}>
      <div
        className="aero-modal activation-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="activation-title"
      >
        <div className="aero-titlebar">
          <span id="activation-title">{titleLabel}</span>
          {onClose && (
            <button
              type="button"
              className="aero-btn sm"
              onClick={onClose}
              aria-label="Close"
            >
              ✕
            </button>
          )}
        </div>

        <form onSubmit={handleActivate}>
          <div className="modal-body form-stack">
            <p className="cell-sub" style={{ margin: 0 }}>
              Send your Machine ID to your vendor to receive an offline license
              key.
            </p>

            {err && <div className="error-banner">{err}</div>}

            <div className="field">
              <span>Machine ID</span>
              <div style={{ display: "flex", gap: "8px" }}>
                <input
                  type="text"
                  className="aero-input"
                  readOnly
                  value={license.machine_id}
                  onFocus={(e) => e.target.select()}
                />
                <button
                  type="button"
                  className="aero-btn"
                  onClick={handleCopyMachineId}
                >
                  {copied ? "Copied!" : "Copy"}
                </button>
              </div>
            </div>

            <label className="field">
              <span>License Key *</span>
              <textarea
                className="aero-input license-textarea"
                rows={4}
                placeholder="Paste license key (base64url(JSON).base64url(signature))..."
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                required
              />
            </label>
          </div>

          <div className="modal-footer">
            {onClose && (
              <button type="button" className="aero-btn" onClick={onClose}>
                Continue Viewing
              </button>
            )}
            <button
              type="submit"
              className="aero-btn primary"
              disabled={activating || !keyInput.trim()}
            >
              {activating ? "Activating..." : "Activate"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
