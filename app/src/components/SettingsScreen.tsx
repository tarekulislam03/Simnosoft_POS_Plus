import { useEffect, useState } from "react";
import { api } from "../api";
import type { BackupFileInfo, LicenseStatus, ShopSettings } from "../types";
import { useConfirm } from "./ConfirmDialog";

interface SettingsScreenProps {
  settings: ShopSettings | null;
  onSaved: (next: ShopSettings) => void;
  onStatus: (msg: string) => void;
  appVersion: string;
  checkingUpdate: boolean;
  updateNote: string | null;
  onCheckUpdates: () => void;
  licenseStatus: LicenseStatus;
  onOpenLicenseModal: () => void;
}

export function SettingsScreen({
  settings,
  onSaved,
  onStatus,
  appVersion,
  checkingUpdate,
  updateNote,
  onCheckUpdates,
  licenseStatus,
  onOpenLicenseModal,
}: SettingsScreenProps) {
  const confirm = useConfirm();
  const [shopName, setShopName] = useState(settings?.shop_name || "");
  const [address, setAddress] = useState(settings?.address || "");
  const [phone, setPhone] = useState(settings?.phone || "");
  const [gstin, setGstin] = useState(settings?.gstin || "");
  const [stateCode, setStateCode] = useState(settings?.state_code || "19");
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [restorePath, setRestorePath] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (settings) {
      setShopName(settings.shop_name);
      setAddress(settings.address);
      setPhone(settings.phone);
      setGstin(settings.gstin);
      setStateCode(settings.state_code || "19");
    }
  }, [settings]);

  async function loadBackups() {
    try {
      const list = await api.listBackups();
      setBackups(list);
    } catch (e) {
      setErr(String(e));
    }
  }

  useEffect(() => {
    loadBackups();
  }, []);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      const updated = await api.updateSettings({
        shop_name: shopName,
        address,
        phone,
        gstin,
        state_code: stateCode,
      });
      onSaved(updated);
      setMsg("Shop settings saved.");
      onStatus("Saved shop settings");
    } catch (e2) {
      setErr(String(e2));
    }
  }

  async function handleBackup() {
    setMsg(null);
    setErr(null);
    try {
      const info = await api.backupDatabase();
      await loadBackups();
      setMsg(`Backup created: ${info.path}`);
      onStatus(`Backup created: ${info.name}`);
    } catch (e) {
      setErr(String(e));
    }
  }

  async function handleRestore(path: string) {
    const ok = await confirm({
      title: "Restore Backup",
      message:
        "Restore this backup? Current unsaved data will be replaced by the backup.",
      confirmLabel: "Restore",
      tone: "danger",
    });
    if (!ok) return;
    setMsg(null);
    setErr(null);
    try {
      await api.restoreDatabase(path);
      const freshSettings = await api.getSettings();
      onSaved(freshSettings);
      setMsg("Database restored successfully.");
      onStatus("Database restored");
    } catch (e) {
      setErr(String(e));
    }
  }

  return (
    <div className="settings-grid">
      <div className="aero-box">
        <div className="box-header">
          <span>Shop Details (Printed on GST Invoice)</span>
        </div>
        <form onSubmit={handleSaveSettings} className="box-pad">
          {msg && <div className="success-banner">{msg}</div>}
          {err && <div className="error-banner">{err}</div>}
          <div className="form-stack">
            <label className="field">
              <span>Shop Name *</span>
              <input
                className="aero-input lg"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Address</span>
              <input
                className="aero-input lg"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Phone</span>
              <input
                className="aero-input lg"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            <label className="field">
              <span>GSTIN</span>
              <input
                className="aero-input lg"
                value={gstin}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  setGstin(val);
                  if (val.length >= 2 && /^\d{2}/.test(val)) {
                    setStateCode(val.slice(0, 2));
                  }
                }}
                placeholder="e.g. 19ABCDE1234F1Z5"
              />
            </label>
            <label className="field">
              <span>State Code (2 digits, e.g. 19 = West Bengal)</span>
              <input
                className="aero-input lg"
                maxLength={2}
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                required
              />
            </label>
            <div>
              <button type="submit" className="aero-btn primary lg">
                Save Settings
              </button>
            </div>
          </div>
        </form>
      </div>

      <div className="aero-box">
        <div className="box-header">
          <span>Database Backup &amp; Restore</span>
          <button type="button" className="aero-btn sm primary" onClick={handleBackup}>
            Create Backup Now
          </button>
        </div>
        <div className="box-pad form-stack">
          <div style={{ display: "flex", gap: "8px" }}>
            <input
              type="text"
              className="aero-input"
              placeholder="Or paste full path to a .db backup file..."
              value={restorePath}
              onChange={(e) => setRestorePath(e.target.value)}
            />
            <button
              type="button"
              className="aero-btn"
              disabled={!restorePath.trim()}
              onClick={() => handleRestore(restorePath)}
            >
              Restore Path
            </button>
          </div>

          <div className="table-scroll" style={{ maxHeight: "320px" }}>
            <table className="aero-table">
              <thead>
                <tr>
                  <th>Backup File</th>
                  <th className="num">Size</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {backups.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="empty-cell">
                      No backups yet. Click "Create Backup Now".
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.path}>
                      <td title={b.path}>{b.name}</td>
                      <td className="num">{Math.round(b.size_bytes / 1024)} KB</td>
                      <td>
                        <button
                          type="button"
                          className="aero-btn sm"
                          onClick={() => handleRestore(b.path)}
                        >
                          Restore
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="aero-box">
        <div className="box-header">
          <span>License &amp; Activation</span>
          <button
            type="button"
            className="aero-btn sm"
            onClick={onOpenLicenseModal}
          >
            Update Key
          </button>
        </div>
        <div className="box-pad">
          <div style={{ display: "flex", flexWrap: "wrap", gap: "16px", fontSize: "13px" }}>
            <span>
              Status:{" "}
              <strong
                className={
                  licenseStatus.status === "active"
                    ? "staff-payable-positive"
                    : "staff-payable-negative"
                }
              >
                {licenseStatus.status.toUpperCase()}
              </strong>
            </span>
            <span>
              Shop: <strong>{licenseStatus.shop || "—"}</strong>
            </span>
            <span>
              Expires: <strong>{licenseStatus.expires || "—"}</strong>
            </span>
            <span>
              Machine ID: <code>{licenseStatus.machine_id}</code>
            </span>
          </div>
        </div>
      </div>

      <div className="aero-box">
        <div className="box-header">
          <span>App Updates</span>
          <button
            type="button"
            className="aero-btn sm primary"
            disabled={checkingUpdate}
            onClick={onCheckUpdates}
          >
            {checkingUpdate ? "Checking..." : "Check for Updates"}
          </button>
        </div>
        <div className="box-pad">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
            <span>
              Installed Version: <strong>v{appVersion}</strong>
            </span>
            {updateNote && <span className="cell-sub">{updateNote}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
