import { useEffect, useMemo, useState } from "react";
import { api, formatRupees, rupeesToPaise } from "../api";
import type { CustomerDetailReport, CustomerSummary } from "../types";
import { useConfirm } from "./ConfirmDialog";

interface CustomerScreenProps {
  onStatus: (msg: string) => void;
  onStartBillForCustomer: (customer: CustomerSummary) => void;
}

function getTodayDate(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function CustomerScreen({
  onStatus,
  onStartBillForCustomer,
}: CustomerScreenProps) {
  const confirm = useConfirm();
  const [search, setSearch] = useState("");
  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerDetailReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add / Edit Customer Modal
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [editingCustomer, setEditingCustomer] =
    useState<CustomerSummary | null>(null);
  const [custName, setCustName] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [custGstin, setCustGstin] = useState("");
  const [custStateCode, setCustStateCode] = useState("");
  const [custNote, setCustNote] = useState("");
  const [custFormErr, setCustFormErr] = useState<string | null>(null);

  // Add Udhar / Receive Payment Modal
  const [ledgerTarget, setLedgerTarget] = useState<CustomerSummary | null>(null);
  const [ledgerType, setLedgerType] = useState<"udhar" | "payment">("payment");
  const [ledgerAmount, setLedgerAmount] = useState("");
  const [ledgerDate, setLedgerDate] = useState(getTodayDate);
  const [ledgerNote, setLedgerNote] = useState("");
  const [ledgerErr, setLedgerErr] = useState<string | null>(null);

  async function loadCustomers(q = search) {
    try {
      setError(null);
      const rows = await api.listCustomers(q);
      setCustomers(rows);
      setSelectedId((prev) => {
        if (prev && rows.some((r) => r.id === prev)) return prev;
        return rows.length > 0 ? rows[0].id : null;
      });
    } catch (err) {
      setError(String(err));
    }
  }

  async function loadDetail(customerId: string | null) {
    if (!customerId) {
      setDetail(null);
      return;
    }
    try {
      const data = await api.getCustomerDetail(customerId);
      setDetail(data);
    } catch (err) {
      setError(String(err));
      setDetail(null);
    }
  }

  useEffect(() => {
    const t = setTimeout(() => loadCustomers(search), 120);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    loadDetail(selectedId);
  }, [selectedId]);

  const totals = useMemo(() => {
    let totalUdhar = 0;
    let totalPaid = 0;
    let totalBalance = 0;
    for (const c of customers) {
      totalUdhar += c.total_udhar_paise;
      totalPaid += c.total_paid_paise;
      totalBalance += c.balance_paise;
    }
    return { totalUdhar, totalPaid, totalBalance };
  }, [customers]);

  function openAddCustomer() {
    setEditingCustomer(null);
    setCustName("");
    setCustPhone("");
    setCustGstin("");
    setCustStateCode("");
    setCustNote("");
    setCustFormErr(null);
    setShowCustomerModal(true);
  }

  function openEditCustomer(c: CustomerSummary) {
    setEditingCustomer(c);
    setCustName(c.name);
    setCustPhone(c.phone);
    setCustGstin(c.gstin);
    setCustStateCode(c.state_code);
    setCustNote(c.note);
    setCustFormErr(null);
    setShowCustomerModal(true);
  }

  async function handleSaveCustomer(e: React.FormEvent) {
    e.preventDefault();
    setCustFormErr(null);
    try {
      const savedId = await api.saveCustomer({
        id: editingCustomer?.id ?? null,
        name: custName,
        phone: custPhone,
        gstin: custGstin,
        state_code: custStateCode,
        note: custNote,
      });
      setShowCustomerModal(false);
      setSelectedId(savedId);
      await loadCustomers(search);
      await loadDetail(savedId);
      onStatus(
        editingCustomer
          ? `Updated customer ${custName.trim()}`
          : `Added customer ${custName.trim()}`
      );
    } catch (err) {
      setCustFormErr(String(err));
    }
  }

  async function handleDeleteCustomer(c: CustomerSummary) {
    const ok = await confirm({
      title: "Delete Customer",
      message: `Delete customer "${c.name}" and all their udhar/payment records?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await api.deleteCustomer(c.id);
      if (selectedId === c.id) setSelectedId(null);
      await loadCustomers(search);
      onStatus(`Deleted customer ${c.name}`);
    } catch (err) {
      setError(String(err));
    }
  }

  function openLedgerModal(c: CustomerSummary, type: "udhar" | "payment") {
    setLedgerTarget(c);
    setLedgerType(type);
    setLedgerAmount("");
    setLedgerDate(getTodayDate());
    setLedgerNote(type === "payment" ? "Cash Payment" : "Additional Product / Udhar");
    setLedgerErr(null);
  }

  async function handleSaveLedgerEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!ledgerTarget) return;
    setLedgerErr(null);
    const amountPaise = rupeesToPaise(ledgerAmount);
    if (amountPaise <= 0) {
      setLedgerErr("Please enter an amount greater than 0.");
      return;
    }
    try {
      await api.addCustomerLedgerEntry({
        customer_id: ledgerTarget.id,
        entry_type: ledgerType,
        amount_paise: amountPaise,
        entry_date: ledgerDate,
        note: ledgerNote,
      });
      const cid = ledgerTarget.id;
      const cname = ledgerTarget.name;
      setLedgerTarget(null);
      setSelectedId(cid);
      await loadCustomers(search);
      await loadDetail(cid);
      onStatus(
        ledgerType === "payment"
          ? `Received ${formatRupees(amountPaise)} from ${cname}`
          : `Added ${formatRupees(amountPaise)} udhar for ${cname}`
      );
    } catch (err) {
      setLedgerErr(String(err));
    }
  }

  async function handleDeleteEntry(entryId: string) {
    const ok = await confirm({
      title: "Remove Ledger Entry",
      message: "Remove this ledger entry?",
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await api.deleteCustomerLedgerEntry(entryId);
      await loadCustomers(search);
      if (selectedId) await loadDetail(selectedId);
      onStatus("Removed ledger entry");
    } catch (err) {
      setError(String(err));
    }
  }

  return (
    <div className="screen-stack">
      <div className="sales-summary-row">
        <div className="aero-stat">
          <div className="stat-label">Total Customers</div>
          <div className="stat-val">{customers.length}</div>
          <div className="stat-sub">Saved accounts</div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Total Udhar Given</div>
          <div className="stat-val">{formatRupees(totals.totalUdhar)}</div>
          <div className="stat-sub">All credit entries</div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Total Received</div>
          <div className="stat-val">{formatRupees(totals.totalPaid)}</div>
          <div className="stat-sub">Payments collected</div>
        </div>
        <div className="aero-stat highlight-stat">
          <div className="stat-label">Total Left to Pay</div>
          <div className="stat-val">{formatRupees(totals.totalBalance)}</div>
          <div className="stat-sub">Pending udhar balance</div>
        </div>
      </div>

      <div className="aero-toolbar sales-filter-bar">
        <input
          type="text"
          className="aero-input lg"
          style={{ flex: 1, minWidth: "220px" }}
          placeholder="Search customers by name or phone..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          type="button"
          className="aero-btn primary"
          onClick={openAddCustomer}
        >
          + Add Customer
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="customer-layout">
        <div className="aero-box fill-box">
          <div className="box-header">
            <span>Customers &amp; Udhar Balance</span>
            <span className="cell-sub">Click a customer for udhar ledger</span>
          </div>
          <div className="table-scroll">
            <table className="aero-table dense-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="num">Total Udhar</th>
                  <th className="num">Paid</th>
                  <th className="num">Left to Pay</th>
                </tr>
              </thead>
              <tbody>
                {customers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="empty-cell">
                      No customers found. Click &quot;+ Add Customer&quot; to add
                      one.
                    </td>
                  </tr>
                ) : (
                  customers.map((c) => (
                    <tr
                      key={c.id}
                      className={selectedId === c.id ? "selected" : ""}
                      style={{ cursor: "pointer" }}
                      onClick={() => setSelectedId(c.id)}
                    >
                      <td>
                        <div className="cell-main">{c.name}</div>
                        <div className="cell-sub">{c.phone || "No phone"}</div>
                      </td>
                      <td className="num">
                        {formatRupees(c.total_udhar_paise)}
                      </td>
                      <td className="num">
                        {formatRupees(c.total_paid_paise)}
                      </td>
                      <td
                        className={`num ${
                          c.balance_paise > 0
                            ? "staff-payable-negative"
                            : "staff-payable-positive"
                        }`}
                      >
                        {c.balance_paise < 0
                          ? `${formatRupees(Math.abs(c.balance_paise))} (Advance)`
                          : c.balance_paise === 0
                            ? "Settled (₹0)"
                            : formatRupees(c.balance_paise)}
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
              {detail
                ? `${detail.customer.name} — Khata & Udhar`
                : "Customer Khata & Udhar"}
            </span>
            {detail && (
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  className="aero-btn sm"
                  onClick={() => openEditCustomer(detail.customer)}
                >
                  Edit Info
                </button>
                <button
                  type="button"
                  className="aero-btn sm danger"
                  onClick={() => handleDeleteCustomer(detail.customer)}
                >
                  Delete
                </button>
              </div>
            )}
          </div>

          {!detail ? (
            <div className="empty-cell">
              Click any customer on the left to see their udhar, payments, and
              remaining balance.
            </div>
          ) : (
            <div className="staff-report-body">
              <div className="staff-report-meta">
                <div className="report-person-name">{detail.customer.name}</div>
                <div className="report-person-sub">
                  Phone: {detail.customer.phone || "Not added"}
                  {detail.customer.gstin
                    ? ` · GSTIN: ${detail.customer.gstin}`
                    : ""}
                  {detail.customer.note ? ` · ${detail.customer.note}` : ""}
                </div>
                <div className="staff-report-actions">
                  <button
                    type="button"
                    className="aero-btn primary"
                    onClick={() => openLedgerModal(detail.customer, "payment")}
                  >
                    Receive Payment
                  </button>
                  <button
                    type="button"
                    className="aero-btn"
                    onClick={() => openLedgerModal(detail.customer, "udhar")}
                  >
                    + Add Udhar
                  </button>
                  <button
                    type="button"
                    className="aero-btn primary"
                    onClick={() => onStartBillForCustomer(detail.customer)}
                  >
                    + Make New Bill
                  </button>
                </div>
              </div>

              <div className="staff-breakdown-grid">
                <div className="staff-metric-card">
                  <div className="stat-label">Total Udhar</div>
                  <div className="staff-metric-val">
                    {formatRupees(detail.customer.total_udhar_paise)}
                  </div>
                </div>
                <div className="staff-metric-card">
                  <div className="stat-label">Total Paid</div>
                  <div className="staff-metric-val staff-payable-positive">
                    - {formatRupees(detail.customer.total_paid_paise)}
                  </div>
                </div>
                <div className="staff-metric-card highlight">
                  <div className="stat-label">
                    {detail.customer.balance_paise < 0
                      ? "Advance in Khata"
                      : "Left to Pay"}
                  </div>
                  <div
                    className={`staff-metric-val ${
                      detail.customer.balance_paise > 0
                        ? "staff-payable-negative"
                        : "staff-payable-positive"
                    }`}
                  >
                    {formatRupees(Math.abs(detail.customer.balance_paise))}
                  </div>
                </div>
              </div>

              <div className="table-scroll">
                <table className="aero-table dense-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Details / Bill</th>
                      <th className="num">Amount</th>
                      <th style={{ width: "86px" }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.entries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="empty-cell">
                          No udhar or payment entries yet.
                        </td>
                      </tr>
                    ) : (
                      detail.entries.map((entry) => (
                        <tr key={entry.id}>
                          <td className="ledger-date">{entry.entry_date}</td>
                          <td>
                            <span
                              className={`status-pill ledger-pill ${
                                entry.entry_type === "payment"
                                  ? "completed"
                                  : "cancelled"
                              }`}
                            >
                              {entry.entry_type === "payment"
                                ? "Paid"
                                : "Udhar"}
                            </span>
                          </td>
                          <td>
                            <div className="cell-main">
                              {entry.note || "—"}
                            </div>
                            {entry.bill_no && (
                              <div className="cell-sub">
                                Bill: {entry.bill_no}
                              </div>
                            )}
                          </td>
                          <td
                            className={`num ledger-amount ${
                              entry.entry_type === "payment"
                                ? "staff-payable-positive"
                                : "staff-payable-negative"
                            }`}
                          >
                            {entry.entry_type === "payment" ? "-" : "+"}{" "}
                            {formatRupees(entry.amount_paise)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="aero-btn sm danger"
                              onClick={() => handleDeleteEntry(entry.id)}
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

      {showCustomerModal && (
        <div className="modal-backdrop">
          <div className="aero-modal narrow">
            <div className="aero-titlebar">
              <span>
                {editingCustomer ? "Edit Customer" : "Add New Customer"}
              </span>
              <button
                type="button"
                className="aero-btn sm"
                onClick={() => setShowCustomerModal(false)}
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveCustomer}>
              <div className="modal-body form-stack">
                {custFormErr && (
                  <div className="error-banner">{custFormErr}</div>
                )}
                <label className="field">
                  <span>Customer Name *</span>
                  <input
                    className="aero-input"
                    required
                    autoFocus
                    value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    placeholder="e.g. Mohan Traders"
                  />
                </label>
                <label className="field">
                  <span>Phone Number</span>
                  <input
                    className="aero-input"
                    value={custPhone}
                    onChange={(e) => setCustPhone(e.target.value)}
                    placeholder="e.g. 9876543210"
                  />
                </label>
                <div className="form-grid-2">
                  <label className="field">
                    <span>GSTIN (Optional)</span>
                    <input
                      className="aero-input"
                      value={custGstin}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setCustGstin(val);
                        if (val.length >= 2 && /^\d{2}/.test(val)) {
                          setCustStateCode(val.slice(0, 2));
                        }
                      }}
                      placeholder="e.g. 19AAFFC..."
                    />
                  </label>
                  <label className="field">
                    <span>State Code</span>
                    <input
                      className="aero-input"
                      maxLength={2}
                      value={custStateCode}
                      onChange={(e) => setCustStateCode(e.target.value)}
                      placeholder="e.g. 19"
                    />
                  </label>
                </div>
                <label className="field">
                  <span>Note / Address</span>
                  <input
                    className="aero-input"
                    value={custNote}
                    onChange={(e) => setCustNote(e.target.value)}
                    placeholder="e.g. Regular contractor"
                  />
                </label>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="aero-btn"
                  onClick={() => setShowCustomerModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="aero-btn primary">
                  {editingCustomer ? "Save Changes" : "Add Customer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {ledgerTarget && (
        <div className="modal-backdrop">
          <div className="aero-modal narrow">
            <div className="aero-titlebar">
              <span>
                {ledgerType === "payment"
                  ? "Receive Udhar Payment"
                  : "Add Manual Udhar"}
              </span>
              <button
                type="button"
                className="aero-btn sm"
                onClick={() => setLedgerTarget(null)}
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveLedgerEntry}>
              <div className="modal-body form-stack">
                {ledgerErr && <div className="error-banner">{ledgerErr}</div>}
                <div>
                  <div className="cell-main">{ledgerTarget.name}</div>
                  <div className="cell-sub">
                    Current Left to Pay:{" "}
                    {formatRupees(ledgerTarget.balance_paise)}
                  </div>
                </div>
                <label className="field">
                  <span>Amount (₹) *</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="aero-input num"
                    required
                    autoFocus
                    value={ledgerAmount}
                    onChange={(e) => setLedgerAmount(e.target.value)}
                    placeholder="e.g. 1500.00"
                  />
                </label>
                <label className="field">
                  <span>Date *</span>
                  <input
                    type="date"
                    className="aero-input"
                    required
                    value={ledgerDate}
                    onChange={(e) => setLedgerDate(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Note</span>
                  <input
                    className="aero-input"
                    value={ledgerNote}
                    onChange={(e) => setLedgerNote(e.target.value)}
                    placeholder={
                      ledgerType === "payment"
                        ? "e.g. Cash / UPI received"
                        : "e.g. Extra primer taken"
                    }
                  />
                </label>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="aero-btn"
                  onClick={() => setLedgerTarget(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="aero-btn primary">
                  {ledgerType === "payment" ? "Save Payment" : "Add Udhar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
