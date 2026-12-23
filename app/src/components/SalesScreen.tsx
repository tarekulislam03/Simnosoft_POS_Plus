import { useEffect, useMemo, useState } from "react";
import { api, formatRupees } from "../api";
import type { SaleDetail, SaleListRow, ShopSettings } from "../types";
import { useConfirm } from "./ConfirmDialog";
import { InvoiceModal } from "./InvoiceModal";

type DatePreset = "all" | "today" | "yesterday" | "week" | "month" | "custom";

const MONTH_OPTIONS = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

function getYearOptions(): string[] {
  const currentYear = new Date().getFullYear();
  const years: string[] = [];
  for (let y = currentYear - 3; y <= currentYear + 1; y++) {
    years.push(String(y));
  }
  return years;
}

function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getPresetRange(preset: Exclude<DatePreset, "custom">): {
  from: string;
  to: string;
} {
  if (preset === "all") return { from: "", to: "" };
  const now = new Date();
  const today = toLocalDateStr(now);

  if (preset === "today") return { from: today, to: today };

  if (preset === "yesterday") {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const yStr = toLocalDateStr(y);
    return { from: yStr, to: yStr };
  }

  if (preset === "week") {
    const day = now.getDay();
    const diffToMonday = day === 0 ? 6 : day - 1;
    const monday = new Date(now);
    monday.setDate(monday.getDate() - diffToMonday);
    return { from: toLocalDateStr(monday), to: today };
  }

  // month
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: toLocalDateStr(monthStart), to: today };
}

interface SalesScreenProps {
  settings: ShopSettings | null;
  onStatus: (msg: string) => void;
}

export function SalesScreen({ settings, onStatus }: SalesScreenProps) {
  const confirm = useConfirm();
  const [search, setSearch] = useState("");
  const [preset, setPreset] = useState<DatePreset>("all");
  const [selectedMonth, setSelectedMonth] = useState("");
  const [selectedYear, setSelectedYear] = useState(() =>
    String(new Date().getFullYear())
  );
  const yearOptions = useMemo(() => getYearOptions(), []);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [todayTotal, setTodayTotal] = useState(0);
  const [todayCount, setTodayCount] = useState(0);
  const [monthTotal, setMonthTotal] = useState(0);
  const [monthCount, setMonthCount] = useState(0);
  const [monthUdhar, setMonthUdhar] = useState(0);
  const [monthCustomers, setMonthCustomers] = useState(0);
  const [sales, setSales] = useState<SaleListRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [viewSale, setViewSale] = useState<SaleDetail | null>(null);

  const currentMonthName = useMemo(
    () => new Date().toLocaleDateString("en-IN", { month: "long" }),
    []
  );

  async function loadSales(q?: string, from?: string, to?: string) {
    try {
      setError(null);
      const res = await api.listSales(q, from, to);
      setTodayTotal(res.today_total_paise);
      setTodayCount(res.today_count);
      setMonthTotal(res.month_total_paise);
      setMonthCount(res.month_count);
      setMonthUdhar(res.month_udhar_paise);
      setMonthCustomers(res.month_customers_count);
      setSales(res.sales.filter((s) => s.status !== "cancelled"));
    } catch (err) {
      setError(String(err));
    }
  }

  useEffect(() => {
    const t = setTimeout(() => loadSales(search, fromDate, toDate), 150);
    return () => clearTimeout(t);
  }, [search, fromDate, toDate]);

  function applyPreset(next: Exclude<DatePreset, "custom">) {
    const range = getPresetRange(next);
    setPreset(next);
    setSelectedMonth("");
    setFromDate(range.from);
    setToDate(range.to);
  }

  function handleMonthChange(mm: string, yearStr = selectedYear) {
    setSelectedMonth(mm);
    if (!mm) {
      applyPreset("all");
      return;
    }
    const year = Number(yearStr) || new Date().getFullYear();
    const monIdx = Number(mm) - 1;
    const start = new Date(year, monIdx, 1);
    const end = new Date(year, monIdx + 1, 0);
    setPreset("custom");
    setFromDate(toLocalDateStr(start));
    setToDate(toLocalDateStr(end));
  }

  function handleYearChange(yearStr: string) {
    setSelectedYear(yearStr);
    if (selectedMonth) {
      handleMonthChange(selectedMonth, yearStr);
    }
  }

  async function handleReprint(saleId: string) {
    try {
      const detail = await api.getSale(saleId);
      setViewSale(detail);
    } catch (err) {
      setError(String(err));
    }
  }

  async function handleCancel(sale: SaleListRow) {
    const ok = await confirm({
      title: "Cancel Bill",
      message: `Cancel bill ${sale.bill_no} and restore stock?`,
      confirmLabel: "Cancel Bill",
      cancelLabel: "Keep Bill",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await api.cancelSale(sale.id);
      await loadSales(search, fromDate, toDate);
      onStatus(`Cancelled ${sale.bill_no} and restored stock`);
    } catch (err) {
      setError(String(err));
    }
  }

  return (
    <div className="screen-stack">
      <div className="sales-summary-row">
        <div className="aero-stat highlight-stat">
          <div className="stat-label">Today&apos;s Sale</div>
          <div className="stat-val">{formatRupees(todayTotal)}</div>
          <div className="stat-sub">{todayCount} bills</div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Monthly Sales ({currentMonthName})</div>
          <div className="stat-val">{formatRupees(monthTotal)}</div>
          <div className="stat-sub">{monthCount} bills</div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Monthly Udhar ({currentMonthName})</div>
          <div className="stat-val staff-payable-negative">
            {formatRupees(monthUdhar)}
          </div>
          <div className="stat-sub">Udhar saved this month</div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Total Customers This Month</div>
          <div className="stat-val">{monthCustomers}</div>
          <div className="stat-sub">In {currentMonthName}</div>
        </div>
      </div>

      <div className="aero-toolbar sales-filter-bar">
        <input
          type="text"
          className="aero-input lg"
          style={{ flex: 1, minWidth: "240px" }}
          placeholder="Search bills by Bill No, Customer Name or Phone..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="filter-presets">
          {(
            [
              { key: "all", label: "All" },
              { key: "today", label: "Today" },
              { key: "yesterday", label: "Yesterday" },
              { key: "week", label: "This Week" },
              { key: "month", label: "This Month" },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              className={`aero-btn sm ${preset === item.key ? "primary" : ""}`}
              onClick={() => applyPreset(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="filter-date-range">
          <label className="date-field">
            <span>Month</span>
            <select
              className="aero-input"
              value={selectedMonth}
              onChange={(e) => handleMonthChange(e.target.value)}
            >
              <option value="">Select Month</option>
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="date-field">
            <span>Year</span>
            <select
              className="aero-input"
              value={selectedYear}
              onChange={(e) => handleYearChange(e.target.value)}
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="date-field">
            <span>From</span>
            <input
              type="date"
              className="aero-input"
              value={fromDate}
              onChange={(e) => {
                setPreset("custom");
                setSelectedMonth("");
                setFromDate(e.target.value);
              }}
            />
          </label>
          <label className="date-field">
            <span>To</span>
            <input
              type="date"
              className="aero-input"
              value={toDate}
              onChange={(e) => {
                setPreset("custom");
                setSelectedMonth("");
                setToDate(e.target.value);
              }}
            />
          </label>
          {(fromDate || toDate) && (
            <button
              type="button"
              className="aero-btn sm"
              onClick={() => applyPreset("all")}
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="aero-box fill-box">
        <div className="table-scroll">
          <table className="aero-table dense-table">
            <thead>
              <tr>
                <th>Bill No</th>
                <th>Date / Time</th>
                <th>Customer</th>
                <th>Phone</th>
                <th>Payment</th>
                <th className="num">Total</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sales.length === 0 ? (
                <tr>
                  <td colSpan={8} className="empty-cell">
                    No bills recorded yet.
                  </td>
                </tr>
              ) : (
                sales.map((s) => (
                  <tr
                    key={s.id}
                    className={s.status === "cancelled" ? "cancelled-row" : ""}
                  >
                    <td><strong>{s.bill_no}</strong></td>
                    <td>{s.created_at}</td>
                    <td>{s.customer_name || "Walk-in"}</td>
                    <td>{s.customer_phone || "—"}</td>
                    <td>{s.payment_mode.toUpperCase()}</td>
                    <td className="num"><strong>{formatRupees(s.total_paise)}</strong></td>
                    <td>
                      <span className={`status-pill ${s.status}`}>
                        {s.status === "completed" ? "Completed" : "Cancelled"}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: "6px" }}>
                        <button
                          type="button"
                          className="aero-btn sm primary"
                          onClick={() => handleReprint(s.id)}
                        >
                          Reprint
                        </button>
                        {s.status === "completed" && (
                          <button
                            type="button"
                            className="aero-btn sm danger"
                            onClick={() => handleCancel(s)}
                          >
                            Cancel Bill
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {viewSale && (
        <InvoiceModal
          sale={viewSale}
          settings={settings}
          onClose={() => setViewSale(null)}
        />
      )}
    </div>
  );
}
