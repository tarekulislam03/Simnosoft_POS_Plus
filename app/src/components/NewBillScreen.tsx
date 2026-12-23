import { useEffect, useMemo, useRef, useState } from "react";
import { api, formatRupees, paiseToInput, rupeesToPaise } from "../api";
import type {
  CustomerDetailReport,
  CustomerSummary,
  ProductRow,
  SaleDetail,
  ShopSettings,
} from "../types";
import {
  HELD_BILLS_CHANGED_EVENT,
  loadHeldBills,
  saveHeldBills,
  type CartLine,
  type HeldBill,
} from "../utils/heldBills";
import { useConfirm } from "./ConfirmDialog";
import { InvoiceModal } from "./InvoiceModal";

interface NewBillScreenProps {
  settings: ShopSettings | null;
  onStatus: (msg: string) => void;
  initialCustomer?: CustomerSummary | null;
  onClearInitialCustomer?: () => void;
  isExpired?: boolean;
}

export function NewBillScreen({
  settings,
  onStatus,
  initialCustomer,
  onClearInitialCustomer,
  isExpired = false,
}: NewBillScreenProps) {
  const confirm = useConfirm();
  const [search, setSearch] = useState("");
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [heldBills, setHeldBills] = useState<HeldBill[]>(loadHeldBills);
  const [showHeldModal, setShowHeldModal] = useState(false);
  const [discountText, setDiscountText] = useState("0");
  const [paidNowText, setPaidNowText] = useState("0");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerGstin, setCustomerGstin] = useState("");
  const [customerStateCode, setCustomerStateCode] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    null
  );
  const [customerDetail, setCustomerDetail] =
    useState<CustomerDetailReport | null>(null);
  const [showUdharDetails, setShowUdharDetails] = useState(false);
  const [customerSuggestions, setCustomerSuggestions] = useState<
    CustomerSummary[]
  >([]);
  const [custSuggestField, setCustSuggestField] = useState<
    "name" | "phone" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [printedSale, setPrintedSale] = useState<SaleDetail | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const custSuggestBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDocMouseDown(e: MouseEvent) {
      if (
        searchBoxRef.current &&
        !searchBoxRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false);
      }
      if (
        custSuggestBoxRef.current &&
        !custSuggestBoxRef.current.contains(e.target as Node)
      ) {
        setCustSuggestField(null);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, []);

  async function loadCatalog(q?: string) {
    try {
      const rows = await api.listProducts(q);
      setProducts(rows);
      setHighlightIdx(0);
    } catch (err) {
      setError(String(err));
    }
  }

  useEffect(() => {
    loadCatalog();
    searchRef.current?.focus();

    function syncHeldBills() {
      setHeldBills(loadHeldBills());
    }
    window.addEventListener(HELD_BILLS_CHANGED_EVENT, syncHeldBills);
    return () =>
      window.removeEventListener(HELD_BILLS_CHANGED_EVENT, syncHeldBills);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => loadCatalog(search), 120);
    return () => clearTimeout(t);
  }, [search]);

  async function selectCustomer(c: CustomerSummary) {
    setSelectedCustomerId(c.id);
    setCustomerName(c.name);
    setCustomerPhone(c.phone);
    setCustomerGstin(c.gstin);
    setCustomerStateCode(c.state_code);
    setCustSuggestField(null);
    setShowUdharDetails(false);
    try {
      const detail = await api.getCustomerDetail(c.id);
      setCustomerDetail(detail);
    } catch {
      setCustomerDetail(null);
    }
  }

  function clearSelectedCustomer() {
    setSelectedCustomerId(null);
    setCustomerDetail(null);
    setShowUdharDetails(false);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerGstin("");
    setCustomerStateCode("");
    onClearInitialCustomer?.();
  }

  useEffect(() => {
    if (initialCustomer) {
      selectCustomer(initialCustomer);
      onClearInitialCustomer?.();
    }
  }, [initialCustomer]);

  useEffect(() => {
    if (!custSuggestField) return;
    const q = custSuggestField === "name" ? customerName : customerPhone;
    const t = setTimeout(() => {
      api
        .listCustomers(q)
        .then(setCustomerSuggestions)
        .catch(() => setCustomerSuggestions([]));
    }, 100);
    return () => clearTimeout(t);
  }, [custSuggestField, customerName, customerPhone]);

  function resetBill() {
    setCart([]);
    setDiscountText("0");
    setPaidNowText("0");
    setSelectedCustomerId(null);
    setCustomerDetail(null);
    setShowUdharDetails(false);
    setCustSuggestField(null);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerGstin("");
    setCustomerStateCode("");
    setError(null);
    setSearch("");
    setDropdownOpen(false);
    searchRef.current?.focus();
    onStatus("Started new bill");
  }

  function addProductToCart(product: ProductRow) {
    setError(null);
    if (product.current_stock <= 0) {
      setError(`"${product.brand} ${product.name}" is out of stock.`);
      return;
    }

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === product.id);
      if (idx >= 0) {
        const nextQty = prev[idx].qty + 1;
        if (nextQty > product.current_stock) {
          setError(
            `Cannot exceed available stock (${product.current_stock}) for ${product.name}.`
          );
          return prev;
        }
        return prev.map((line, i) =>
          i === idx ? { ...line, qty: nextQty } : line
        );
      }
      return [...prev, { product, qty: 1, rate_paise: product.selling_price }];
    });
  }

  function handleAddFromSearch(product: ProductRow | undefined | null) {
    if (!product) return;
    addProductToCart(product);
    setSearch("");
    setDropdownOpen(false);
    searchRef.current?.focus();
  }

  // Keyboard shortcuts: F2 new bill, F3 search, Enter to add highlighted item, Esc to close invoice
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "F2") {
        e.preventDefault();
        resetBill();
      } else if (e.key === "F3") {
        e.preventDefault();
        if (searchRef.current?.value.trim()) {
          setDropdownOpen(true);
        }
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === "Escape" && printedSale) {
        e.preventDefault();
        setPrintedSale(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [printedSale]);

  const subtotalPaise = useMemo(
    () =>
      cart.reduce(
        (sum, line) => sum + Math.round(line.qty * line.rate_paise),
        0
      ),
    [cart]
  );

  const discountPaise = useMemo(() => rupeesToPaise(discountText), [discountText]);
  const grandTotalPaise = Math.max(0, subtotalPaise - discountPaise);
  const paidNowPaise = useMemo(() => rupeesToPaise(paidNowText), [paidNowText]);
  const billDeltaPaise = grandTotalPaise - paidNowPaise; // >0 => goes to udhar, <0 => extra paid to khata
  const prevBalancePaise = customerDetail?.customer.balance_paise ?? 0;
  const projectedBalancePaise = prevBalancePaise + billDeltaPaise;

  function updateHeldBills(updater: (prev: HeldBill[]) => HeldBill[]) {
    setHeldBills((prev) => {
      const next = updater(prev);
      saveHeldBills(next);
      return next;
    });
  }

  function handleHoldBill() {
    if (cart.length === 0) {
      setError("Add at least one item before holding a bill.");
      return;
    }
    const label = customerName.trim() || "Walk-in";
    const now = Date.now();
    const held: HeldBill = {
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      heldAt: new Date(now).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      heldAtTs: now,
      cart,
      discountText,
      paidNowText,
      selectedCustomerId,
      customerDetail,
      customerName,
      customerPhone,
      customerGstin,
      customerStateCode,
      totalPaise: grandTotalPaise,
    };
    updateHeldBills((prev) => [held, ...prev]);
    resetBill();
    onStatus(`Held bill for ${label} (${formatRupees(held.totalPaise)})`);
  }

  async function handleResumeBill(held: HeldBill) {
    if (cart.length > 0) {
      const ok = await confirm({
        title: "Resume Held Bill",
        message:
          "Current bill has items. Replace the current bill with this held bill?",
        confirmLabel: "Resume",
        tone: "primary",
      });
      if (!ok) return;
    }

    setCart(held.cart);
    setDiscountText(held.discountText);
    setPaidNowText(held.paidNowText);
    setSelectedCustomerId(held.selectedCustomerId);
    setCustomerDetail(held.customerDetail);
    setShowUdharDetails(false);
    setCustSuggestField(null);
    setCustomerName(held.customerName);
    setCustomerPhone(held.customerPhone);
    setCustomerGstin(held.customerGstin);
    setCustomerStateCode(held.customerStateCode);
    setError(null);
    updateHeldBills((prev) => prev.filter((b) => b.id !== held.id));
    setShowHeldModal(false);
    searchRef.current?.focus();
    onStatus(
      `Resumed bill for ${held.customerName.trim() || "Walk-in"} (${formatRupees(held.totalPaise)})`
    );
  }

  async function handleDiscardHeldBill(held: HeldBill) {
    const ok = await confirm({
      title: "Discard Held Bill",
      message: `Discard held bill for ${held.customerName.trim() || "Walk-in"} (${held.cart.length} items)?`,
      confirmLabel: "Discard",
      tone: "danger",
    });
    if (!ok) return;
    updateHeldBills((prev) => prev.filter((b) => b.id !== held.id));
    onStatus("Discarded held bill");
  }

  async function handleSaveAndPrint() {
    setError(null);
    if (isExpired) {
      setError(
        "License expired. New bills are blocked; viewing and exporting data remain available."
      );
      return;
    }
    if (cart.length === 0) {
      setError("Add at least one item to save a bill.");
      return;
    }
    if (billDeltaPaise !== 0 && !customerName.trim()) {
      setError(
        "Customer name is required when there is an udhar or khata adjustment."
      );
      return;
    }

    const effectiveMode = billDeltaPaise > 0 ? "credit" : "cash";

    setSaving(true);
    try {
      const sale = await api.createSale({
        customer_id: selectedCustomerId,
        paid_paise: paidNowPaise,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_gstin: customerGstin,
        customer_state_code: customerStateCode,
        discount_paise: discountPaise,
        payment_mode: effectiveMode,
        items: cart.map((c) => ({
          product_id: c.product.id,
          qty: c.qty,
          rate_paise: c.rate_paise,
        })),
      });
      setPrintedSale(sale);
      onStatus(`Saved ${sale.bill_no} (${formatRupees(sale.total_paise)})`);
      resetBill();
      await loadCatalog();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  const hasQuery = search.trim().length > 0;
  const isDropdownVisible = dropdownOpen && hasQuery;
  const candidateProduct = hasQuery ? (products[highlightIdx] ?? null) : null;

  return (
    <div className="bill-layout">
      {/* Left Column: Product Search + Cart */}
      <div className="bill-main-col">
        <div className="aero-box bill-search-box">
        <div className="box-header">
          <span>Search Product (F3)</span>
          <button type="button" className="aero-btn sm" onClick={resetBill}>
            New Bill (F2)
          </button>
        </div>

        <div className="box-pad">
          <div className="search-autocomplete" ref={searchBoxRef}>
            <input
              ref={searchRef}
              type="text"
              className="aero-input lg"
              placeholder="Type brand (Asian Paints, Berger, Nerolac), name or shade..."
              value={search}
              aria-expanded={isDropdownVisible}
              aria-autocomplete="list"
              onFocus={() => {
                if (search.trim().length > 0) {
                  setDropdownOpen(true);
                }
              }}
              onChange={(e) => {
                const val = e.target.value;
                setSearch(val);
                setDropdownOpen(val.trim().length > 0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  if (hasQuery) {
                    setDropdownOpen(true);
                    setHighlightIdx((i) => Math.min(i + 1, products.length - 1));
                  }
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  if (hasQuery) {
                    setDropdownOpen(true);
                    setHighlightIdx((i) => Math.max(i - 1, 0));
                  }
                } else if (e.key === "Escape") {
                  setDropdownOpen(false);
                } else if (e.key === "Enter" && candidateProduct) {
                  e.preventDefault();
                  handleAddFromSearch(candidateProduct);
                }
              }}
            />

            {isDropdownVisible && (
              <div className="search-dropdown" role="listbox">
                {products.length === 0 ? (
                  <div className="search-dropdown-empty">
                    No matching products found.
                  </div>
                ) : (
                  products.map((p, idx) => (
                    <div
                      key={p.id}
                      role="option"
                      aria-selected={idx === highlightIdx}
                      className={`search-dropdown-item ${
                        idx === highlightIdx ? "active" : ""
                      } ${p.is_low_stock ? "low-stock-row" : ""}`}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => handleAddFromSearch(p)}
                    >
                      <div className="dropdown-item-main">
                        <div className="cell-main">
                          {p.brand} — {p.name}
                        </div>
                        <div className="cell-sub">
                          {p.shade_code || "—"} | {p.pack_size || "—"}
                        </div>
                      </div>
                      <div className="dropdown-item-meta">
                        <span
                          className={`dropdown-stock ${
                            p.is_low_stock ? "low-stock-text" : ""
                          }`}
                        >
                          Stock: {p.current_stock}
                        </span>
                        <span className="dropdown-rate">
                          {formatRupees(p.selling_price)}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom: Current Bill */}
      <div className="aero-box fill-box bill-cart">
        <div className="box-header">
          <span>Current Bill ({cart.length} items)</span>
          <div style={{ display: "flex", gap: "6px" }}>
            <button
              type="button"
              className="aero-btn sm"
              disabled={cart.length === 0}
              onClick={handleHoldBill}
            >
              Hold Bill
            </button>
            <button
              type="button"
              className={`aero-btn sm ${heldBills.length > 0 ? "primary" : ""}`}
              disabled={heldBills.length === 0}
              onClick={() => setShowHeldModal(true)}
            >
              Resume ({heldBills.length})
            </button>
          </div>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <div className="table-scroll">
          <table className="aero-table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num" style={{ width: "85px" }}>
                  Qty
                </th>
                <th className="num" style={{ width: "110px" }}>
                  Rate (₹)
                </th>
                <th className="num">Total</th>
                <th style={{ width: "44px" }}></th>
              </tr>
            </thead>
            {cart.length > 0 && (
              <tbody>
                {cart.map((line, idx) => (
                  <tr key={line.product.id}>
                    <td>
                      <div className="cell-main">
                        {line.product.brand} — {line.product.name}
                      </div>
                      <div className="cell-sub">
                        {line.product.shade_code} {line.product.pack_size} (Avail:{" "}
                        {line.product.current_stock})
                      </div>
                    </td>
                    <td className="num">
                      <input
                        type="number"
                        min="0.1"
                        step="1"
                        className="aero-input num"
                        value={line.qty}
                        onChange={(e) => {
                          const q = Number.parseFloat(e.target.value) || 0;
                          setCart((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, qty: q } : item
                            )
                          );
                        }}
                      />
                    </td>
                    <td className="num">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="aero-input num"
                        value={paiseToInput(line.rate_paise)}
                        onChange={(e) => {
                          const r = rupeesToPaise(e.target.value);
                          setCart((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, rate_paise: r } : item
                            )
                          );
                        }}
                      />
                    </td>
                    <td className="num">
                      <strong>
                        {formatRupees(Math.round(line.qty * line.rate_paise))}
                      </strong>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="aero-btn sm danger"
                        onClick={() =>
                          setCart((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            )}
          </table>

          {cart.length === 0 && (
            <div className="empty-cart-state">
              <svg
                className="empty-cart-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="9" cy="21" r="1" />
                <circle cx="20" cy="21" r="1" />
                <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
              </svg>
              <div className="empty-cart-title">Empty cart</div>
              <div className="cell-sub">
                Search above and tap a product or press Enter.
              </div>
            </div>
          )}
        </div>
      </div>
      </div>

      {/* Right Column: Customer + Payment Checkout */}
      <div className="bill-checkout-col">
        <div className="aero-box" style={{ overflow: "visible" }} ref={custSuggestBoxRef}>
          <div className="box-header">
            <span>Customer &amp; Khata</span>
            {customerDetail && (
              <button
                type="button"
                className="aero-btn sm"
                onClick={clearSelectedCustomer}
              >
                Clear
              </button>
            )}
          </div>
          <div className="box-pad form-stack">
            {customerDetail && (
              <div className="customer-udhar-strip">
                <div className="customer-udhar-head">
                  <div>
                    <strong>{customerDetail.customer.name}</strong>{" "}
                    {customerDetail.customer.phone && (
                      <span className="cell-sub">
                        ({customerDetail.customer.phone})
                      </span>
                    )}
                    <div>
                      {customerDetail.customer.balance_paise < 0
                        ? "Khata Advance: "
                        : "Udhar Left to Pay: "}
                      <strong
                        className={
                          customerDetail.customer.balance_paise > 0
                            ? "staff-payable-negative"
                            : "staff-payable-positive"
                        }
                      >
                        {formatRupees(
                          Math.abs(customerDetail.customer.balance_paise)
                        )}
                      </strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="aero-btn sm"
                    onClick={() => setShowUdharDetails((v) => !v)}
                  >
                    {showUdharDetails
                      ? "Hide"
                      : `History (${customerDetail.entries.length})`}
                  </button>
                </div>
                {showUdharDetails && (
                  <div className="customer-udhar-list">
                    {customerDetail.entries.length === 0 ? (
                      <div className="cell-sub">No udhar history yet.</div>
                    ) : (
                      customerDetail.entries.slice(0, 6).map((e) => (
                        <div key={e.id} className="customer-udhar-row">
                          <span>
                            {e.entry_date} ·{" "}
                            {e.entry_type === "payment" ? "Paid" : "Udhar"} (
                            {e.note || e.bill_no || "—"})
                          </span>
                          <strong
                            className={
                              e.entry_type === "payment"
                                ? "staff-payable-positive"
                                : "staff-payable-negative"
                            }
                          >
                            {e.entry_type === "payment" ? "-" : "+"}{" "}
                            {formatRupees(e.amount_paise)}
                          </strong>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            <label className="field search-autocomplete">
              <span>
                Customer Name {billDeltaPaise !== 0 ? "(Required for Khata)" : ""}
              </span>
              <input
                type="text"
                className="aero-input"
                placeholder="Search customer or enter name..."
                value={customerName}
                onFocus={() => setCustSuggestField("name")}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  setSelectedCustomerId(null);
                  setCustomerDetail(null);
                  setCustSuggestField("name");
                }}
              />
              {custSuggestField === "name" && customerSuggestions.length > 0 && (
                <div className="search-dropdown">
                  {customerSuggestions.map((c) => (
                    <div
                      key={c.id}
                      className="search-dropdown-item"
                      onClick={() => selectCustomer(c)}
                    >
                      <div className="dropdown-item-main">
                        <div className="cell-main">{c.name}</div>
                        <div className="cell-sub">{c.phone || "No phone"}</div>
                      </div>
                      <div className="dropdown-item-meta">
                        <span
                          className={
                            c.balance_paise > 0
                              ? "staff-payable-negative"
                              : "staff-payable-positive"
                          }
                        >
                          {c.balance_paise < 0
                            ? `Adv: ${formatRupees(Math.abs(c.balance_paise))}`
                            : `Udhar: ${formatRupees(c.balance_paise)}`}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </label>

            <label className="field search-autocomplete">
              <span>Phone</span>
              <input
                type="text"
                className="aero-input"
                placeholder="Mobile number..."
                value={customerPhone}
                onFocus={() => setCustSuggestField("phone")}
                onChange={(e) => {
                  setCustomerPhone(e.target.value);
                  setSelectedCustomerId(null);
                  setCustomerDetail(null);
                  setCustSuggestField("phone");
                }}
              />
              {custSuggestField === "phone" &&
                customerSuggestions.length > 0 && (
                  <div className="search-dropdown">
                    {customerSuggestions.map((c) => (
                      <div
                        key={c.id}
                        className="search-dropdown-item"
                        onClick={() => selectCustomer(c)}
                      >
                        <div className="dropdown-item-main">
                          <div className="cell-main">{c.name}</div>
                          <div className="cell-sub">
                            {c.phone || "No phone"}
                          </div>
                        </div>
                        <div className="dropdown-item-meta">
                          <span
                            className={
                              c.balance_paise > 0
                                ? "staff-payable-negative"
                                : "staff-payable-positive"
                            }
                          >
                            {c.balance_paise < 0
                              ? `Adv: ${formatRupees(Math.abs(c.balance_paise))}`
                              : `Udhar: ${formatRupees(c.balance_paise)}`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
            </label>

            <div className="form-grid-2">
              <label className="field">
                <span>GSTIN (Optional)</span>
                <input
                  type="text"
                  className="aero-input"
                  placeholder="29AAFFC..."
                  value={customerGstin}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setCustomerGstin(val);
                    if (val.length >= 2 && /^\d{2}/.test(val)) {
                      setCustomerStateCode(val.slice(0, 2));
                    }
                  }}
                />
              </label>
              <label className="field">
                <span>State Code</span>
                <input
                  type="text"
                  maxLength={2}
                  className="aero-input"
                  placeholder={`Default: ${settings?.state_code || "19"}`}
                  value={customerStateCode}
                  onChange={(e) => setCustomerStateCode(e.target.value)}
                />
              </label>
            </div>
          </div>
        </div>

        <div className="aero-box bill-checkout-card">
          <div className="box-header">
            <span>Payment &amp; Summary</span>
          </div>
          <div className="box-pad form-stack">
            <div className="form-grid-2">
              <label className="field">
                <span>Discount (₹)</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="aero-input num"
                  value={discountText}
                  onChange={(e) => setDiscountText(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Paid Now (₹)</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="aero-input num"
                  placeholder="0.00"
                  value={paidNowText}
                  onChange={(e) => setPaidNowText(e.target.value)}
                />
              </label>
            </div>

            <div className="checkout-totals-box">
              <div className="checkout-row">
                <span>Subtotal</span>
                <span>{formatRupees(subtotalPaise)}</span>
              </div>
              <div className="checkout-row">
                <span>Discount</span>
                <span>- {formatRupees(discountPaise)}</span>
              </div>
              <div className="checkout-row grand">
                <span>Grand Total</span>
                <span>{formatRupees(grandTotalPaise)}</span>
              </div>
              <div className="checkout-row">
                <span>
                  {billDeltaPaise > 0
                    ? "Goes to Udhar"
                    : billDeltaPaise < 0
                      ? "Extra Paid (To Khata)"
                      : "Bill Status"}
                </span>
                <strong
                  className={
                    billDeltaPaise > 0
                      ? "staff-payable-negative"
                      : "staff-payable-positive"
                  }
                >
                  {billDeltaPaise > 0
                    ? formatRupees(billDeltaPaise)
                    : billDeltaPaise < 0
                      ? `+ ${formatRupees(Math.abs(billDeltaPaise))}`
                      : "Fully Paid"}
                </strong>
              </div>
              {customerDetail && (
                <div className="checkout-row">
                  <span>New Khata Balance</span>
                  <strong
                    className={
                      projectedBalancePaise > 0
                        ? "staff-payable-negative"
                        : "staff-payable-positive"
                    }
                  >
                    {projectedBalancePaise < 0
                      ? `${formatRupees(Math.abs(projectedBalancePaise))} Advance`
                      : formatRupees(projectedBalancePaise)}
                  </strong>
                </div>
              )}
            </div>

            <button
              type="button"
              className="aero-btn primary lg"
              style={{ width: "100%" }}
              disabled={isExpired || saving || cart.length === 0}
              onClick={handleSaveAndPrint}
            >
              {isExpired
                ? "License Expired (New Bills Blocked)"
                : saving
                  ? "Saving..."
                  : "Save & Print Bill"}
            </button>
          </div>
        </div>
      </div>

      {showHeldModal && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowHeldModal(false);
          }}
        >
          <div className="aero-modal" role="dialog" aria-modal="true">
            <div className="aero-titlebar">
              <span>Held Bills ({heldBills.length})</span>
              <button
                type="button"
                className="aero-btn sm"
                onClick={() => setShowHeldModal(false)}
              >
                ✕
              </button>
            </div>
            <div className="modal-body">
              {heldBills.length === 0 ? (
                <div className="empty-cell">No held bills.</div>
              ) : (
                <table className="aero-table dense-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Customer</th>
                      <th className="num">Items</th>
                      <th className="num">Total</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {heldBills.map((h) => (
                      <tr key={h.id}>
                        <td>{h.heldAt}</td>
                        <td>
                          <strong>{h.customerName.trim() || "Walk-in"}</strong>
                          {h.customerPhone && (
                            <div className="cell-sub">{h.customerPhone}</div>
                          )}
                        </td>
                        <td className="num">{h.cart.length}</td>
                        <td className="num">
                          <strong>{formatRupees(h.totalPaise)}</strong>
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: "6px" }}>
                            <button
                              type="button"
                              className="aero-btn sm primary"
                              onClick={() => handleResumeBill(h)}
                            >
                              Resume
                            </button>
                            <button
                              type="button"
                              className="aero-btn sm danger"
                              onClick={() => handleDiscardHeldBill(h)}
                            >
                              Discard
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="aero-btn"
                onClick={() => setShowHeldModal(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {printedSale && (
        <InvoiceModal
          sale={printedSale}
          settings={settings}
          onClose={() => setPrintedSale(null)}
        />
      )}
    </div>
  );
}
