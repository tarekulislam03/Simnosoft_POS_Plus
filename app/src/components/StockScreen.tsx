import { useEffect, useMemo, useState } from "react";
import { api, formatRupees, paiseToInput, rupeesToPaise } from "../api";
import type { ProductRow } from "../types";
import { useConfirm } from "./ConfirmDialog";

interface StockScreenProps {
  onStatus: (msg: string) => void;
}

const BRAND_SUGGESTIONS = ["Asian Paints", "Berger", "Nerolac"];

export function StockScreen({ onStatus }: StockScreenProps) {
  const confirm = useConfirm();
  const [search, setSearch] = useState("");
  const [showLowStockOnly, setShowLowStockOnly] = useState(false);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [showProductModal, setShowProductModal] = useState(false);

  const [brand, setBrand] = useState("Asian Paints");
  const [name, setName] = useState("");
  const [shadeCode, setShadeCode] = useState("");
  const [packSize, setPackSize] = useState("4 Ltr");
  const [sellingPrice, setSellingPrice] = useState("0.00");
  const [purchasePrice, setPurchasePrice] = useState("0.00");
  const [gstPercent, setGstPercent] = useState("18");
  const [hsnCode, setHsnCode] = useState("3209");
  const [reorderLevel, setReorderLevel] = useState("5");
  const [openingStock, setOpeningStock] = useState("0");
  const [formErr, setFormErr] = useState<string | null>(null);

  const [stockTarget, setStockTarget] = useState<ProductRow | null>(null);
  const [addQty, setAddQty] = useState("10");
  const [addNote, setAddNote] = useState("Stock Purchase");

  async function loadProducts(q?: string) {
    try {
      setError(null);
      const rows = await api.listProducts(q);
      setProducts(rows);
    } catch (err) {
      setError(String(err));
    }
  }

  useEffect(() => {
    loadProducts();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => loadProducts(search), 150);
    return () => clearTimeout(t);
  }, [search]);

  function openAddModal() {
    setEditing(null);
    setBrand("Asian Paints");
    setName("");
    setShadeCode("");
    setPackSize("4 Ltr");
    setSellingPrice("");
    setPurchasePrice("");
    setGstPercent("18");
    setHsnCode("3209");
    setReorderLevel("5");
    setOpeningStock("0");
    setFormErr(null);
    setShowProductModal(true);
  }

  function openEditModal(p: ProductRow) {
    setEditing(p);
    setBrand(p.brand);
    setName(p.name);
    setShadeCode(p.shade_code);
    setPackSize(p.pack_size);
    setSellingPrice(paiseToInput(p.selling_price));
    setPurchasePrice(paiseToInput(p.purchase_price));
    setGstPercent(String(p.gst_percent));
    setHsnCode(p.hsn_code);
    setReorderLevel(String(p.reorder_level));
    setOpeningStock("0");
    setFormErr(null);
    setShowProductModal(true);
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    setFormErr(null);

    const trimmedBrand = brand.trim();
    const trimmedName = name.trim();
    const sellingPaise = rupeesToPaise(sellingPrice);
    const purchasePaise = rupeesToPaise(purchasePrice);
    const gstVal = Number.parseFloat(gstPercent);
    const reorderVal =
      reorderLevel.trim() === "" ? 0 : Number.parseFloat(reorderLevel);
    const openingVal = editing
      ? 0
      : openingStock.trim() === ""
        ? 0
        : Number.parseFloat(openingStock);

    if (!trimmedBrand) {
      setFormErr("Brand is required.");
      return;
    }
    if (!trimmedName) {
      setFormErr("Product name is required.");
      return;
    }
    if (sellingPaise <= 0) {
      setFormErr("Selling price must be greater than ₹0.00.");
      return;
    }
    if (purchasePaise <= 0) {
      setFormErr("Purchase price must be greater than ₹0.00.");
      return;
    }
    if (Number.isNaN(gstVal) || gstVal < 0 || gstVal > 100) {
      setFormErr("GST % must be between 0 and 100.");
      return;
    }
    if (Number.isNaN(reorderVal) || reorderVal < 0) {
      setFormErr("Low-stock alert level cannot be negative.");
      return;
    }
    if (!editing && (Number.isNaN(openingVal) || openingVal < 0)) {
      setFormErr("Opening stock cannot be negative.");
      return;
    }

    try {
      await api.saveProduct({
        id: editing?.id ?? null,
        brand: trimmedBrand,
        name: trimmedName,
        shade_code: shadeCode.trim(),
        pack_size: packSize.trim(),
        selling_price: sellingPaise,
        purchase_price: purchasePaise,
        gst_percent: gstVal,
        hsn_code: hsnCode.trim(),
        reorder_level: reorderVal,
        opening_stock: editing ? null : openingVal,
      });
      setShowProductModal(false);
      await loadProducts(search);
      onStatus(editing ? `Updated ${trimmedName}` : `Added ${trimmedName}`);
    } catch (err) {
      setFormErr(String(err));
    }
  }

  async function handleAddStock(e: React.FormEvent) {
    e.preventDefault();
    if (!stockTarget) return;
    try {
      const qty = Number.parseFloat(addQty) || 0;
      await api.addStock(stockTarget.id, qty, addNote);
      setStockTarget(null);
      await loadProducts(search);
      onStatus(`Added +${qty} stock to ${stockTarget.name}`);
    } catch (err) {
      setError(String(err));
    }
  }

  async function handleDeleteProduct(p: ProductRow) {
    const ok = await confirm({
      title: "Delete Product",
      message: `Delete "${p.brand} ${p.name}" and its stock history?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    try {
      setError(null);
      await api.deleteProduct(p.id);
      await loadProducts(search);
      onStatus(`Deleted ${p.brand} ${p.name}`);
    } catch (err) {
      setError(String(err));
    }
  }

  const stockSummary = useMemo(() => {
    let totalUnits = 0;
    let purchaseValuePaise = 0;
    let sellingValuePaise = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    for (const p of products) {
      totalUnits += p.current_stock;
      const positiveStock = Math.max(0, p.current_stock);
      purchaseValuePaise += Math.round(positiveStock * p.purchase_price);
      sellingValuePaise += Math.round(positiveStock * p.selling_price);
      if (p.is_low_stock) lowStockCount += 1;
      if (p.current_stock <= 0) outOfStockCount += 1;
    }

    return {
      totalProducts: products.length,
      totalUnits,
      purchaseValuePaise,
      sellingValuePaise,
      lowStockCount,
      outOfStockCount,
    };
  }, [products]);

  const visibleProducts = useMemo(
    () =>
      showLowStockOnly ? products.filter((p) => p.is_low_stock) : products,
    [products, showLowStockOnly]
  );

  const formattedTotalUnits = Number.isInteger(stockSummary.totalUnits)
    ? String(stockSummary.totalUnits)
    : stockSummary.totalUnits.toFixed(2);

  return (
    <div className="screen-stack">
      <div className="sales-summary-row">
        <div className="aero-stat">
          <div className="stat-label">Total Products</div>
          <div className="stat-val">{stockSummary.totalProducts}</div>
          <div className="stat-sub">
            {stockSummary.totalProducts - stockSummary.outOfStockCount} in stock ·{" "}
            {stockSummary.outOfStockCount} out of stock
          </div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Total Stock Units</div>
          <div className="stat-val">{formattedTotalUnits}</div>
          <div className="stat-sub">Units across listed items</div>
        </div>
        <div className="aero-stat highlight-stat">
          <div className="stat-label">Stock Value (Purchase)</div>
          <div className="stat-val">
            {formatRupees(stockSummary.purchaseValuePaise)}
          </div>
          <div className="stat-sub">
            Retail value: {formatRupees(stockSummary.sellingValuePaise)}
          </div>
        </div>
        <div className="aero-stat">
          <div className="stat-label">Low Stock Items</div>
          <div
            className={`stat-val ${
              stockSummary.lowStockCount > 0 ? "staff-payable-negative" : ""
            }`}
          >
            {stockSummary.lowStockCount}
          </div>
          <div className="stat-sub">At or below reorder level</div>
        </div>
      </div>

      <div className="aero-toolbar">
        <input
          type="text"
          className="aero-input lg"
          style={{ flex: 1 }}
          placeholder="Search stock by brand, product name or shade code..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          type="button"
          className={`aero-btn ${showLowStockOnly ? "primary" : ""}`}
          onClick={() => setShowLowStockOnly((v) => !v)}
        >
          {showLowStockOnly
            ? `Showing Low Stock (${stockSummary.lowStockCount})`
            : `Low Stock (${stockSummary.lowStockCount})`}
        </button>
        <button type="button" className="aero-btn primary" onClick={openAddModal}>
          + Add Product
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="aero-box fill-box">
        <div className="table-scroll">
          <table className="aero-table dense-table">
            <thead>
              <tr>
                <th>Brand</th>
                <th>Product Name</th>
                <th>Shade Code</th>
                <th>Pack</th>
                <th className="num">Stock</th>
                <th className="num">Selling (Incl. GST)</th>
                <th className="num">Purchase</th>
                <th className="num">Stock Value</th>
                <th className="num">GST %</th>
                <th>HSN</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleProducts.length === 0 ? (
                <tr>
                  <td colSpan={11} className="empty-cell">
                    {showLowStockOnly
                      ? "No low-stock products found."
                      : 'No products found. Click "+ Add Product" to add one.'}
                  </td>
                </tr>
              ) : (
                visibleProducts.map((p) => (
                  <tr key={p.id} className={p.is_low_stock ? "low-stock-row" : ""}>
                    <td><strong>{p.brand}</strong></td>
                    <td>{p.name}</td>
                    <td>{p.shade_code || "—"}</td>
                    <td>{p.pack_size || "—"}</td>
                    <td className="num">
                      <span className={p.is_low_stock ? "low-stock-badge" : ""}>
                        {p.current_stock}
                      </span>
                    </td>
                    <td className="num">{formatRupees(p.selling_price)}</td>
                    <td className="num">{formatRupees(p.purchase_price)}</td>
                    <td className="num">
                      {formatRupees(
                        Math.round(Math.max(0, p.current_stock) * p.purchase_price)
                      )}
                    </td>
                    <td className="num">{p.gst_percent}%</td>
                    <td>{p.hsn_code || "—"}</td>
                    <td>
                      <div style={{ display: "flex", gap: "6px" }}>
                        <button
                          type="button"
                          className="aero-btn sm primary"
                          onClick={() => {
                            setStockTarget(p);
                            setAddQty("10");
                            setAddNote("Stock Purchase");
                          }}
                        >
                          + Stock
                        </button>
                        <button
                          type="button"
                          className="aero-btn sm"
                          onClick={() => openEditModal(p)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="aero-btn sm danger"
                          onClick={() => handleDeleteProduct(p)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showProductModal && (
        <div className="modal-backdrop">
          <div className="aero-modal" role="dialog" aria-modal="true">
            <div className="aero-titlebar">
              <span>{editing ? "Edit Product" : "Add Product"}</span>
              <button
                type="button"
                className="aero-btn sm"
                onClick={() => setShowProductModal(false)}
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveProduct}>
              <div className="modal-body">
                {formErr && <div className="error-banner">{formErr}</div>}
                <div className="form-grid-2">
                  <label className="field">
                    <span>Brand *</span>
                    <input
                      list="brand-list"
                      className="aero-input"
                      value={brand}
                      onChange={(e) => setBrand(e.target.value)}
                      required
                    />
                    <datalist id="brand-list">
                      {BRAND_SUGGESTIONS.map((b) => (
                        <option key={b} value={b} />
                      ))}
                    </datalist>
                  </label>
                  <label className="field">
                    <span>Product Name *</span>
                    <input
                      className="aero-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Shade Code</span>
                    <input
                      className="aero-input"
                      value={shadeCode}
                      onChange={(e) => setShadeCode(e.target.value)}
                      placeholder="e.g. 0908 Morning Glory"
                    />
                  </label>
                  <label className="field">
                    <span>Pack Size</span>
                    <input
                      className="aero-input"
                      value={packSize}
                      onChange={(e) => setPackSize(e.target.value)}
                      placeholder="e.g. 1 Ltr, 4 Ltr, 10 Ltr, 20 Ltr"
                    />
                  </label>
                  <label className="field">
                    <span>Selling Price Incl. GST (₹) *</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="0.00"
                      className="aero-input"
                      value={sellingPrice}
                      onChange={(e) => setSellingPrice(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Purchase Price (₹) *</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="0.00"
                      className="aero-input"
                      value={purchasePrice}
                      onChange={(e) => setPurchasePrice(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>GST % *</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      className="aero-input"
                      value={gstPercent}
                      onChange={(e) => setGstPercent(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>HSN Code</span>
                    <input
                      className="aero-input"
                      value={hsnCode}
                      onChange={(e) => setHsnCode(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Low-Stock Alert Level</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      className="aero-input"
                      value={reorderLevel}
                      onChange={(e) => setReorderLevel(e.target.value)}
                    />
                  </label>
                  {!editing && (
                    <label className="field">
                      <span>Opening Stock</span>
                      <input
                        type="number"
                        step="1"
                        min="0"
                        className="aero-input"
                        value={openingStock}
                        onChange={(e) => setOpeningStock(e.target.value)}
                      />
                    </label>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="aero-btn"
                  onClick={() => setShowProductModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="aero-btn primary">
                  Save Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {stockTarget && (
        <div className="modal-backdrop">
          <div className="aero-modal narrow" role="dialog" aria-modal="true">
            <div className="aero-titlebar">
              <span>Add Stock — {stockTarget.brand} {stockTarget.name}</span>
              <button
                type="button"
                className="aero-btn sm"
                onClick={() => setStockTarget(null)}
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleAddStock}>
              <div className="modal-body">
                <p style={{ marginBottom: "10px" }}>
                  Current Stock: <strong>{stockTarget.current_stock}</strong>
                </p>
                <div className="form-grid-2">
                  <label className="field">
                    <span>Quantity to Add *</span>
                    <input
                      type="number"
                      step="any"
                      min="0.1"
                      className="aero-input"
                      value={addQty}
                      onChange={(e) => setAddQty(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Note / Invoice Ref</span>
                    <input
                      type="text"
                      className="aero-input"
                      value={addNote}
                      onChange={(e) => setAddNote(e.target.value)}
                    />
                  </label>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="aero-btn"
                  onClick={() => setStockTarget(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="aero-btn primary">
                  Add Stock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
