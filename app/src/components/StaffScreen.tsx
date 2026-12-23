import { useEffect, useMemo, useState } from "react";
import { api, formatRupees, paiseToInput, rupeesToPaise } from "../api";
import type { StaffIndividualReport, StaffMonthlySummary } from "../types";
import { useConfirm } from "./ConfirmDialog";

interface StaffScreenProps {
  onStatus: (msg: string) => void;
}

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

function getCurrentMonth(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

function getTodayDate(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatMonthLabel(month: string): string {
  const parts = month.split("-");
  if (parts.length !== 2) return month;
  const year = Number(parts[0]);
  const mon = Number(parts[1]);
  if (!year || !mon) return month;
  return new Date(year, mon - 1, 1).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
}

export function StaffScreen({ onStatus }: StaffScreenProps) {
  const confirm = useConfirm();
  const [month, setMonth] = useState(getCurrentMonth);
  const [search, setSearch] = useState("");
  const [staffList, setStaffList] = useState<StaffMonthlySummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [report, setReport] = useState<StaffIndividualReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add / Edit Staff Modal
  const [showStaffModal, setShowStaffModal] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMonthlySummary | null>(
    null
  );
  const [staffName, setStaffName] = useState("");
  const [staffPhone, setStaffPhone] = useState("");
  const [staffSalary, setStaffSalary] = useState("10000.00");
  const [staffFormErr, setStaffFormErr] = useState<string | null>(null);

  // Record Weekly Withdrawal Modal
  const [withdrawTarget, setWithdrawTarget] =
    useState<StaffMonthlySummary | null>(null);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawDate, setWithdrawDate] = useState(getTodayDate);
  const [withdrawNote, setWithdrawNote] = useState("");
  const [withdrawErr, setWithdrawErr] = useState<string | null>(null);

  async function loadStaff(targetMonth = month, q = search) {
    try {
      setError(null);
      const rows = await api.listStaffMonthly(targetMonth, q);
      setStaffList(rows);
      setSelectedId((prev) => {
        if (prev && rows.some((r) => r.id === prev)) return prev;
        return rows.length > 0 ? rows[0].id : null;
      });
    } catch (err) {
      setError(String(err));
    }
  }

  async function loadReport(staffId: string | null, targetMonth = month) {
    if (!staffId) {
      setReport(null);
      return;
    }
    try {
      const data = await api.getStaffReport(staffId, targetMonth);
      setReport(data);
    } catch (err) {
      setError(String(err));
      setReport(null);
    }
  }

  useEffect(() => {
    const t = setTimeout(() => loadStaff(month, search), 120);
    return () => clearTimeout(t);
  }, [month, search]);

  useEffect(() => {
    loadReport(selectedId, month);
  }, [selectedId, month]);

  const totals = useMemo(() => {
    let totalSalary = 0;
    let totalWithdrawn = 0;
    let totalRemaining = 0;
    for (const s of staffList) {
      totalSalary += s.monthly_salary_paise;
      totalWithdrawn += s.withdrawn_paise;
      totalRemaining += s.remaining_paise;
    }
    return { totalSalary, totalWithdrawn, totalRemaining };
  }, [staffList]);

  function openAddStaff() {
    setEditingStaff(null);
    setStaffName("");
    setStaffPhone("");
    setStaffSalary("10000.00");
    setStaffFormErr(null);
    setShowStaffModal(true);
  }

  function openEditStaff(s: StaffMonthlySummary) {
    setEditingStaff(s);
    setStaffName(s.name);
    setStaffPhone(s.phone);
    setStaffSalary(paiseToInput(s.monthly_salary_paise));
    setStaffFormErr(null);
    setShowStaffModal(true);
  }

  async function handleSaveStaff(e: React.FormEvent) {
    e.preventDefault();
    setStaffFormErr(null);
    try {
      const savedId = await api.saveStaff({
        id: editingStaff?.id ?? null,
        name: staffName,
        phone: staffPhone,
        monthly_salary_paise: rupeesToPaise(staffSalary),
      });
      setShowStaffModal(false);
      setSelectedId(savedId);
      await loadStaff(month, search);
      await loadReport(savedId, month);
      onStatus(
        editingStaff
          ? `Updated staff ${staffName.trim()}`
          : `Added staff ${staffName.trim()}`
      );
    } catch (err) {
      setStaffFormErr(String(err));
    }
  }

  async function handleDeleteStaff(s: StaffMonthlySummary) {
    const ok = await confirm({
      title: "Delete Staff",
      message: `Delete staff "${s.name}" and all their withdrawal records?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await api.deleteStaff(s.id);
      if (selectedId === s.id) {
        setSelectedId(null);
      }
      await loadStaff(month, search);
      onStatus(`Deleted staff ${s.name}`);
    } catch (err) {
      setError(String(err));
    }
  }

  function openWithdrawModal(s: StaffMonthlySummary) {
    setWithdrawTarget(s);
    setWithdrawAmount("");
    setWithdrawDate(getTodayDate());
    setWithdrawNote("Weekly Withdrawal");
    setWithdrawErr(null);
  }

  async function handleAddWithdrawal(e: React.FormEvent) {
    e.preventDefault();
    if (!withdrawTarget) return;
    setWithdrawErr(null);
    const amountPaise = rupeesToPaise(withdrawAmount);
    if (amountPaise <= 0) {
      setWithdrawErr("Please enter a withdrawal amount greater than 0.");
      return;
    }
    try {
      await api.addStaffWithdrawal({
        staff_id: withdrawTarget.id,
        amount_paise: amountPaise,
        withdrawal_date: withdrawDate,
        note: withdrawNote,
      });
      const targetId = withdrawTarget.id;
      const targetName = withdrawTarget.name;
      setWithdrawTarget(null);
      setSelectedId(targetId);
      await loadStaff(month, search);
      await loadReport(targetId, month);
      onStatus(
        `Recorded ${formatRupees(amountPaise)} withdrawal for ${targetName}`
      );
    } catch (err) {
      setWithdrawErr(String(err));
    }
  }

  async function handleDeleteWithdrawal(withdrawalId: string) {
    const ok = await confirm({
      title: "Remove Withdrawal",
      message: "Remove this withdrawal entry?",
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await api.deleteStaffWithdrawal(withdrawalId);
      await loadStaff(month, search);
      if (selectedId) {
        await loadReport(selectedId, month);
      }
      onStatus("Removed withdrawal entry");
    } catch (err) {
      setError(String(err));
    }
  }

  const [selectedYear, selectedMonth] = month.split("-");
  const yearOptions = useMemo(() => getYearOptions(), []);

  return (
    <div className="screen-stack">
      <div className="sales-summary-row">
        <div className="aero-stat">
          <div className="stat-label">Total Staff</div>
          <div className="stat-val">{staffList.length}</div>
          <div className="stat-sub">{formatMonthLabel(month)}</div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Total Monthly Salary</div>
          <div className="stat-val">{formatRupees(totals.totalSalary)}</div>
          <div className="stat-sub">Gross payroll</div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Total Withdrawn</div>
          <div className="stat-val">{formatRupees(totals.totalWithdrawn)}</div>
          <div className="stat-sub">Weekly advances</div>
        </div>
        <div className="aero-stat highlight-stat">
          <div className="stat-label">End-of-Month Payable</div>
          <div className="stat-val">{formatRupees(totals.totalRemaining)}</div>
          <div className="stat-sub">Salary left after deductions</div>
        </div>
      </div>

      <div className="aero-toolbar sales-filter-bar">
        <input
          type="text"
          className="aero-input lg"
          style={{ flex: 1, minWidth: "220px" }}
          placeholder="Search staff by name or phone..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="filter-date-range">
          <label className="date-field">
            <span>Month</span>
            <select
              className="aero-input"
              value={selectedMonth}
              onChange={(e) => setMonth(`${selectedYear}-${e.target.value}`)}
            >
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
              onChange={(e) => setMonth(`${e.target.value}-${selectedMonth}`)}
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="aero-btn primary"
            onClick={openAddStaff}
          >
            + Add Staff
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="staff-layout">
        <div className="aero-box fill-box">
          <div className="box-header">
            <span>Staff List — {formatMonthLabel(month)}</span>
            <span className="cell-sub">Click a staff member for report</span>
          </div>
          <div className="table-scroll">
            <table className="aero-table dense-table">
              <thead>
                <tr>
                  <th>Name &amp; Phone</th>
                  <th className="num">Monthly Salary</th>
                  <th className="num">Withdrawn</th>
                  <th className="num">End-of-Month</th>
                </tr>
              </thead>
              <tbody>
                {staffList.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="empty-cell">
                      No staff members yet. Click &quot;+ Add Staff&quot; to add
                      one.
                    </td>
                  </tr>
                ) : (
                  staffList.map((s) => (
                    <tr
                      key={s.id}
                      className={selectedId === s.id ? "selected" : ""}
                      style={{ cursor: "pointer" }}
                      onClick={() => setSelectedId(s.id)}
                    >
                      <td>
                        <div className="cell-main">{s.name}</div>
                        <div className="cell-sub">
                          {s.phone || "No phone"}
                        </div>
                      </td>
                      <td className="num">
                        {formatRupees(s.monthly_salary_paise)}
                      </td>
                      <td className="num">
                        <div>{formatRupees(s.withdrawn_paise)}</div>
                        <div className="cell-sub">
                          {s.withdrawal_count} entries
                        </div>
                      </td>
                      <td
                        className={`num ${
                          s.remaining_paise < 0
                            ? "staff-payable-negative"
                            : "staff-payable-positive"
                        }`}
                      >
                        {formatRupees(s.remaining_paise)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="aero-box fill-box">
          <div className="box-header">
            <span>
              {report
                ? `${report.staff.name} — Salary Report`
                : "Individual Staff Salary Report"}
            </span>
            {report && (
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  className="aero-btn sm"
                  onClick={() => openEditStaff(report.staff)}
                >
                  Edit Info
                </button>
                <button
                  type="button"
                  className="aero-btn sm danger"
                  onClick={() => handleDeleteStaff(report.staff)}
                >
                  Delete
                </button>
              </div>
            )}
          </div>

          {!report ? (
            <div className="empty-cell">
              Click any staff member on the left to see their monthly salary,
              weekly withdrawals, and end-of-month payable amount.
            </div>
          ) : (
            <div className="staff-report-body">
              <div className="staff-report-meta">
                <div className="report-person-name">{report.staff.name}</div>
                <div className="report-person-sub">
                  Phone: {report.staff.phone || "Not added"} · Month:{" "}
                  {formatMonthLabel(report.month)}
                </div>
                <div className="staff-report-actions">
                  <button
                    type="button"
                    className="aero-btn primary"
                    onClick={() => openWithdrawModal(report.staff)}
                  >
                    + Record Weekly Withdrawal
                  </button>
                </div>
              </div>

              <div className="staff-breakdown-grid">
                <div className="staff-metric-card">
                  <div className="stat-label">Monthly Salary</div>
                  <div className="staff-metric-val">
                    {formatRupees(report.staff.monthly_salary_paise)}
                  </div>
                </div>
                <div className="staff-metric-card">
                  <div className="stat-label">
                    Weekly Withdrawals ({report.staff.withdrawal_count})
                  </div>
                  <div className="staff-metric-val staff-payable-negative">
                    - {formatRupees(report.staff.withdrawn_paise)}
                  </div>
                </div>
                <div className="staff-metric-card highlight">
                  <div className="stat-label">End-of-Month Payable</div>
                  <div
                    className={`staff-metric-val ${
                      report.staff.remaining_paise < 0
                        ? "staff-payable-negative"
                        : "staff-payable-positive"
                    }`}
                  >
                    {formatRupees(report.staff.remaining_paise)}
                  </div>
                </div>
              </div>

              <div className="table-scroll">
                <table className="aero-table dense-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Note / Week</th>
                      <th className="num">Amount</th>
                      <th style={{ width: "86px" }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.withdrawals.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="empty-cell">
                          No withdrawals recorded for{" "}
                          {formatMonthLabel(report.month)}.
                        </td>
                      </tr>
                    ) : (
                      report.withdrawals.map((w) => (
                        <tr key={w.id}>
                          <td className="ledger-date">{w.withdrawal_date}</td>
                          <td>
                            <div className="cell-main">
                              {w.note || "Weekly Withdrawal"}
                            </div>
                          </td>
                          <td className="num ledger-amount staff-payable-negative">
                            - {formatRupees(w.amount_paise)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="aero-btn sm danger"
                              onClick={() => handleDeleteWithdrawal(w.id)}
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {showStaffModal && (
        <div className="modal-backdrop">
          <div className="aero-modal narrow">
            <div className="aero-titlebar">
              <span>{editingStaff ? "Edit Staff Member" : "Add New Staff"}</span>
              <button
                type="button"
                className="aero-btn sm"
                onClick={() => setShowStaffModal(false)}
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveStaff}>
              <div className="modal-body form-stack">
                {staffFormErr && (
                  <div className="error-banner">{staffFormErr}</div>
                )}
                <label className="field">
                  <span>Staff Name *</span>
                  <input
                    className="aero-input"
                    required
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    placeholder="e.g. Ramesh Kumar"
                  />
                </label>
                <label className="field">
                  <span>Phone Number</span>
                  <input
                    className="aero-input"
                    value={staffPhone}
                    onChange={(e) => setStaffPhone(e.target.value)}
                    placeholder="e.g. 9876543210"
                  />
                </label>
                <label className="field">
                  <span>Monthly Salary (₹) *</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className="aero-input num"
                    required
                    value={staffSalary}
                    onChange={(e) => setStaffSalary(e.target.value)}
                  />
                </label>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="aero-btn"
                  onClick={() => setShowStaffModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="aero-btn primary">
                  {editingStaff ? "Save Changes" : "Add Staff"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {withdrawTarget && (
        <div className="modal-backdrop">
          <div className="aero-modal narrow">
            <div className="aero-titlebar">
              <span>Record Weekly Withdrawal</span>
              <button
                type="button"
                className="aero-btn sm"
                onClick={() => setWithdrawTarget(null)}
              >
                Close
              </button>
            </div>
            <form onSubmit={handleAddWithdrawal}>
              <div className="modal-body form-stack">
                {withdrawErr && (
                  <div className="error-banner">{withdrawErr}</div>
                )}
                <div>
                  <div className="cell-main">{withdrawTarget.name}</div>
                  <div className="cell-sub">
                    Monthly Salary:{" "}
                    {formatRupees(withdrawTarget.monthly_salary_paise)} |
                    Current Remaining:{" "}
                    {formatRupees(withdrawTarget.remaining_paise)}
                  </div>
                </div>
                <label className="field">
                  <span>Withdrawal Amount (₹) *</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="aero-input num"
                    required
                    autoFocus
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                    placeholder="e.g. 2500.00"
                  />
                </label>
                <label className="field">
                  <span>Date *</span>
                  <input
                    type="date"
                    className="aero-input"
                    required
                    value={withdrawDate}
                    onChange={(e) => setWithdrawDate(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Note / Week</span>
                  <input
                    className="aero-input"
                    value={withdrawNote}
                    onChange={(e) => setWithdrawNote(e.target.value)}
                    placeholder="e.g. Week 1 Advance"
                  />
                </label>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="aero-btn"
                  onClick={() => setWithdrawTarget(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="aero-btn primary">
                  Save Withdrawal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
