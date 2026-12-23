import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { ConfirmProvider, useConfirm } from "./components/ConfirmDialog";
import { CustomerScreen } from "./components/CustomerScreen";
import { LicenseActivationScreen } from "./components/LicenseActivationScreen";
import { NewBillScreen } from "./components/NewBillScreen";
import { SalesScreen } from "./components/SalesScreen";
import { SettingsScreen } from "./components/SettingsScreen";
import { StaffScreen } from "./components/StaffScreen";
import { StockScreen } from "./components/StockScreen";
import {
  UpdateModal,
  type UpdateDownloadState,
} from "./components/UpdateModal";
import type {
  CustomerSummary,
  LicenseStatus,
  ScreenKey,
  ShopSettings,
} from "./types";
import {
  clearStaleHeldBills,
  getStaleHeldBills,
  loadHeldBills,
} from "./utils/heldBills";

function formatClock(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  const sec = String(date.getSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${sec}`;
}

const NAV_ITEMS: {
  key: ScreenKey;
  feature: string;
  label: string;
  desc: string;
}[] = [
  { key: "bill", feature: "billing", label: "Billing & POS", desc: "POS & Invoices" },
  { key: "stock", feature: "inventory", label: "Inventory & Stock", desc: "Products & Stock" },
  { key: "sales", feature: "sales", label: "Sales & Bills", desc: "Bills & History" },
  { key: "customers", feature: "customers", label: "Customers & Udhar", desc: "Udhar & Khata" },
  { key: "staff", feature: "staff", label: "Staff & Salary", desc: "Salary & Advances" },
  { key: "settings", feature: "settings", label: "Settings & Backup", desc: "Shop & Backups" },
];

function hasLicenseFeature(features: string[], required: string): boolean {
  if (features.some((f) => f.toLowerCase() === "all" || f === "*")) {
    return true;
  }
  return features.some((f) => f.trim().toLowerCase() === required.toLowerCase());
}

export function App() {
  return (
    <ConfirmProvider>
      <AppShell />
    </ConfirmProvider>
  );
}

function AppShell() {
  const confirm = useConfirm();
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatus | null>(null);
  const [licenseLoading, setLicenseLoading] = useState(true);
  const [showRenewModal, setShowRenewModal] = useState(false);
  const [screen, setScreen] = useState<ScreenKey>("bill");
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const [statusMsg, setStatusMsg] = useState("Ready");
  const [billCustomer, setBillCustomer] = useState<CustomerSummary | null>(null);
  const [appVersion, setAppVersion] = useState("0.1.0");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateNote, setUpdateNote] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [downloadState, setDownloadState] = useState<UpdateDownloadState>({
    phase: "idle",
  });
  const stalePromptedRef = useRef(false);

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
  }, []);

  const handleCheckUpdates = useCallback(
    async (silent = false) => {
      if (checkingUpdate) return;
      setCheckingUpdate(true);
      if (!silent) {
        setUpdateNote(null);
        setStatusMsg("Checking for updates...");
      }
      try {
        const update = await check();
        if (update) {
          setAvailableUpdate(update);
          setDownloadState({ phase: "idle" });
          setUpdateNote(`Update v${update.version} is available.`);
          setStatusMsg(`Update v${update.version} available`);
        } else if (!silent) {
          setUpdateNote(`You are on the latest version (v${appVersion}).`);
          setStatusMsg("App is up to date");
        }
      } catch (err) {
        if (!silent) {
          const msg = `Could not check for updates: ${String(err)}`;
          setUpdateNote(msg);
          setStatusMsg("Update check failed");
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [appVersion, checkingUpdate]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      handleCheckUpdates(true);
    }, 1500);
    return () => clearTimeout(t);
  }, []);

  async function handleInstallUpdate() {
    if (!availableUpdate) return;
    let totalBytes: number | null = null;
    let downloadedBytes = 0;

    setDownloadState({
      phase: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0,
    });

    try {
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? null;
          downloadedBytes = 0;
          setDownloadState({
            phase: "downloading",
            downloadedBytes: 0,
            totalBytes,
            percent: 0,
          });
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          const percent = totalBytes
            ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
            : 0;
          setDownloadState({
            phase: "downloading",
            downloadedBytes,
            totalBytes,
            percent,
          });
        } else if (event.event === "Finished") {
          setDownloadState({ phase: "installing" });
        }
      });

      setDownloadState({ phase: "installing" });
      await relaunch();
    } catch (err) {
      setDownloadState({
        phase: "error",
        message: `Update failed: ${String(err)}`,
      });
    }
  }

  useEffect(() => {
    async function checkStaleHeldBills() {
      if (stalePromptedRef.current) return;
      const stale = getStaleHeldBills(loadHeldBills());
      if (stale.length === 0) return;

      stalePromptedRef.current = true;
      const ok = await confirm({
        title: "Old Held Bills",
        message: `You have ${stale.length} held bill${
          stale.length > 1 ? "s" : ""
        } older than 8 hours. Clear them now?`,
        confirmLabel: "Clear Old Bills",
        cancelLabel: "Keep for Now",
        tone: "danger",
      });
      if (ok) {
        const { removedCount } = clearStaleHeldBills();
        setStatusMsg(
          `Cleared ${removedCount} old held bill${removedCount > 1 ? "s" : ""}`
        );
      }
    }

    checkStaleHeldBills();
    const id = setInterval(checkStaleHeldBills, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, [confirm]);

  useEffect(() => {
    const id = setInterval(() => setClock(formatClock(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    api
      .getLicenseStatus()
      .then(setLicenseStatus)
      .catch((err) => {
        setLicenseStatus({
          status: "unactivated",
          machine_id: "UNAVAILABLE",
          shop: null,
          features: [],
          expires: null,
          last_opened_date: null,
          error: String(err),
        });
      })
      .finally(() => setLicenseLoading(false));
  }, []);

  const isAppUnlocked =
    licenseStatus?.status === "active" || licenseStatus?.status === "expired";

  useEffect(() => {
    if (!isAppUnlocked) return;
    api
      .getSettings()
      .then(setSettings)
      .catch(() => {});
  }, [isAppUnlocked]);

  useEffect(() => {
    function onGlobalKey(e: KeyboardEvent) {
      if (e.key === "F2" && screen !== "bill") {
        e.preventDefault();
        setScreen("bill");
        return;
      }

      if (
        e.key === "Enter" &&
        !e.defaultPrevented &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.isComposing
      ) {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        const isInput =
          target.tagName === "INPUT" &&
          !["submit", "button", "reset"].includes(
            (target as HTMLInputElement).type
          );
        const isSelect = target.tagName === "SELECT";
        if (!isInput && !isSelect) return;

        const form = target.closest("form");
        if (!form) return;

        const focusables = Array.from(
          form.querySelectorAll<HTMLElement>(
            "input:not([type='hidden']):not([type='button']):not([type='reset']), select, textarea, button[type='submit']"
          )
        ).filter(
          (el) =>
            !(el as HTMLInputElement).disabled &&
            el.tabIndex !== -1 &&
            el.offsetParent !== null
        );

        const idx = focusables.indexOf(target);
        if (idx >= 0 && idx < focusables.length - 1) {
          e.preventDefault();
          focusables[idx + 1].focus();
        }
      }
    }
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [screen]);

  const visibleNavItems = NAV_ITEMS.filter((item) =>
    licenseStatus ? hasLicenseFeature(licenseStatus.features, item.feature) : false
  );

  useEffect(() => {
    if (
      isAppUnlocked &&
      visibleNavItems.length > 0 &&
      !visibleNavItems.some((item) => item.key === screen)
    ) {
      setScreen(visibleNavItems[0].key);
    }
  }, [isAppUnlocked, visibleNavItems, screen]);

  const activeNav =
    visibleNavItems.find((n) => n.key === screen) ??
    visibleNavItems[0] ??
    NAV_ITEMS[0];

  if (licenseLoading || !licenseStatus) {
    return (
      <div className="activation-shell">
        <div className="aero-modal narrow" style={{ padding: "24px", textAlign: "center" }}>
          Verifying offline license...
        </div>
      </div>
    );
  }

  if (
    licenseStatus.status === "unactivated" ||
    licenseStatus.status === "invalid" ||
    licenseStatus.status === "clock_tampered"
  ) {
    return (
      <LicenseActivationScreen
        license={licenseStatus}
        onActivated={(next) => setLicenseStatus(next)}
      />
    );
  }

  return (
      <div className="app-shell">
      <div className="workspace-body">
        <aside className="aero-sidebar no-print" aria-label="Sidebar navigation">
          <div className="sidebar-brand">
            <div>
              <div className="brand-title">
                Simnosoft POS{" "}
                <span className="brand-plus">
                  Plus<sup className="brand-plus-sup">+</sup>
                </span>
              </div>
              <div className="brand-sub">
                {licenseStatus.shop || "Store POS & Khata"}
              </div>
            </div>
          </div>

          <div className="sidebar-header">Menu</div>
          <nav className="sidebar-nav" aria-label="Screens">
            {visibleNavItems.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`aero-btn nav-tab sidebar-nav-btn ${
                  screen === item.key ? "active" : ""
                }`}
                onClick={() => setScreen(item.key)}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="sidebar-footer">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <div className="sidebar-meta-badge">v{appVersion} · SQLite</div>
              <button
                type="button"
                className="aero-btn sm"
                disabled={checkingUpdate}
                onClick={() => handleCheckUpdates(false)}
              >
                {checkingUpdate ? "Checking..." : "Check Updates"}
              </button>
            </div>
            <div className="sidebar-shortcuts">
              F2 New Bill · F3 Search · Enter Add
            </div>
          </div>
        </aside>

        <div className="content-column">
          <header className="aero-topbar no-print">
            <div className="topbar-left">
              <div>
                <div className="page-title">{activeNav.label}</div>
                <div className="brand-sub">{activeNav.desc}</div>
              </div>
            </div>

            <div className="topbar-right">
              <div className="status-pill-bar">{statusMsg}</div>
              <div className="recessed-clock">{clock}</div>
            </div>
          </header>

          <main className="main-area">
            {licenseStatus.status === "expired" && (
              <div className="license-expired-bar no-print">
                <span>
                  <strong>License Expired</strong>
                  {licenseStatus.expires ? ` (${licenseStatus.expires})` : ""} —
                  New bills and edits are blocked. Viewing and exporting data
                  remain available.
                </span>
                <button
                  type="button"
                  className="aero-btn sm primary"
                  onClick={() => setShowRenewModal(true)}
                >
                  Enter New Key
                </button>
              </div>
            )}
            {screen === "bill" && (
              <NewBillScreen
                settings={settings}
                onStatus={setStatusMsg}
                initialCustomer={billCustomer}
                onClearInitialCustomer={() => setBillCustomer(null)}
                isExpired={licenseStatus.status === "expired"}
              />
            )}
            {screen === "stock" && <StockScreen onStatus={setStatusMsg} />}
            {screen === "sales" && (
              <SalesScreen settings={settings} onStatus={setStatusMsg} />
            )}
            {screen === "customers" && (
              <CustomerScreen
                onStatus={setStatusMsg}
                onStartBillForCustomer={(c) => {
                  setBillCustomer(c);
                  setScreen("bill");
                }}
              />
            )}
            {screen === "staff" && <StaffScreen onStatus={setStatusMsg} />}
            {screen === "settings" && (
              <SettingsScreen
                settings={settings}
                onSaved={setSettings}
                onStatus={setStatusMsg}
                appVersion={appVersion}
                checkingUpdate={checkingUpdate}
                updateNote={updateNote}
                onCheckUpdates={() => handleCheckUpdates(false)}
                licenseStatus={licenseStatus}
                onOpenLicenseModal={() => setShowRenewModal(true)}
              />
            )}
          </main>
        </div>
      </div>

      {showRenewModal && (
        <LicenseActivationScreen
          license={licenseStatus}
          onActivated={(next) => {
            setLicenseStatus(next);
            setShowRenewModal(false);
          }}
          onClose={() => setShowRenewModal(false)}
        />
      )}

      {availableUpdate && (
        <UpdateModal
          update={availableUpdate}
          currentVersion={appVersion}
          downloadState={downloadState}
          onInstall={handleInstallUpdate}
          onClose={() => setAvailableUpdate(null)}
        />
      )}
    </div>
  );
}
