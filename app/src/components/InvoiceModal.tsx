import { useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import {
  buildHsnSummary,
  formatMoney,
  formatTallyDate,
  getStateLabel,
  paiseToIndianWords,
} from "../utils/invoiceHelpers";
import type { SaleDetail, ShopSettings } from "../types";

interface InvoiceModalProps {
  sale: SaleDetail;
  settings: ShopSettings | null;
  onClose: () => void;
}

export function InvoiceModal({ sale, settings, onClose }: InvoiceModalProps) {
  const [pdfMsg, setPdfMsg] = useState<string | null>(null);
  const [pdfErr, setPdfErr] = useState<string | null>(null);
  const [savingPdf, setSavingPdf] = useState(false);

  const isInterstate = sale.igst_paise > 0;
  const totalTaxPaise = sale.cgst_paise + sale.sgst_paise + sale.igst_paise;
  const totalQty = sale.items.reduce((sum, item) => sum + item.qty, 0);
  const totalTaxable = sale.items.reduce((sum, item) => sum + item.taxable_paise, 0);
  const hsnRows = buildHsnSummary(sale.items);

  const shopStateCode =
    settings?.state_code || (settings?.gstin ? settings.gstin.slice(0, 2) : "19");
  const buyerStateCode =
    sale.customer_state_code ||
    (sale.customer_gstin ? sale.customer_gstin.slice(0, 2) : shopStateCode);

  async function handleSavePdf() {
    setPdfMsg(null);
    setPdfErr(null);
    setSavingPdf(true);
    try {
      const savedPath = await api.saveInvoicePdf(sale.id);
      setPdfMsg(`Saved PDF to Downloads: ${savedPath}`);
    } catch (err) {
      setPdfErr(String(err));
    } finally {
      setSavingPdf(false);
    }
  }

  return createPortal(
    <div className="modal-backdrop invoice-print-backdrop">
      <div className="aero-modal print-modal" role="dialog" aria-modal="true">
        <div className="aero-titlebar no-print">
          <span>A4 GST Tax Invoice — {sale.bill_no}</span>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              className="aero-btn primary"
              onClick={() => window.print()}
            >
              Print
            </button>
            <button
              type="button"
              className="aero-btn"
              disabled={savingPdf}
              onClick={handleSavePdf}
            >
              {savingPdf ? "Saving PDF..." : "Save as PDF"}
            </button>
            <button type="button" className="aero-btn" onClick={onClose}>
              Close (Esc)
            </button>
          </div>
        </div>

        {pdfMsg && <div className="success-banner no-print">{pdfMsg}</div>}
        {pdfErr && <div className="error-banner no-print">{pdfErr}</div>}

        <div className="tally-preview-scroll">
          <div className="tally-page" id="printable-invoice">
            <div className="tally-doc-title">
              Tax Invoice
              {sale.status === "cancelled" ? " (CANCELLED)" : ""}
            </div>

            <div className="tally-outer-box">
              {/* Top Section: Seller/Buyer (Left) + Invoice Metadata Grid (Right) */}
              <div className="tally-top-grid">
                <div className="tally-left-col">
                  <div className="tally-party-block">
                    <div className="tally-bold">
                      {settings?.shop_name || "Simnosoft POS Plus"}
                    </div>
                    {settings?.address && <div>{settings.address}</div>}
                    {settings?.phone && <div>Ph: {settings.phone}</div>}
                    <div>
                      GSTIN/UIN : {settings?.gstin || "Unregistered"}
                    </div>
                    <div>State Name : {getStateLabel(shopStateCode)}</div>
                  </div>

                  <div className="tally-party-block last">
                    <div className="tally-label">Buyer (Bill to)</div>
                    <div className="tally-bold">
                      {sale.customer_name || "Walk-in Customer"}
                    </div>
                    {sale.customer_phone && <div>Ph: {sale.customer_phone}</div>}
                    {sale.customer_gstin && (
                      <div>GSTIN/UIN : {sale.customer_gstin}</div>
                    )}
                    <div>State Name : {getStateLabel(buyerStateCode)}</div>
                  </div>
                </div>

                <div className="tally-right-col">
                  <div className="tally-meta-grid">
                    <div className="tally-meta-cell">
                      <div className="tally-label">Invoice No.</div>
                      <div className="tally-bold">{sale.bill_no}</div>
                    </div>
                    <div className="tally-meta-cell">
                      <div className="tally-label">Dated</div>
                      <div className="tally-bold">
                        {formatTallyDate(sale.created_at)}
                      </div>
                    </div>
                    <div className="tally-meta-cell">
                      <div className="tally-label">Delivery Note</div>
                      <div>&nbsp;</div>
                    </div>
                    <div className="tally-meta-cell">
                      <div className="tally-label">Mode/Terms of Payment</div>
                      <div className="tally-bold">
                        {sale.payment_mode.toUpperCase()}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Line Items Table */}
              <table className="tally-items-table">
                <thead>
                  <tr>
                    <th style={{ width: "32px" }}>Sl<br />No.</th>
                    <th>Description of Goods</th>
                    <th style={{ width: "74px" }}>HSN/SAC</th>
                    <th style={{ width: "72px" }} className="num">Quantity</th>
                    <th style={{ width: "76px" }} className="num">Rate</th>
                    <th style={{ width: "42px" }}>per</th>
                    <th style={{ width: "52px" }} className="num">Disc. %</th>
                    <th style={{ width: "98px" }} className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.items.map((item, idx) => {
                    const unitRateExclGst =
                      item.qty > 0 ? Math.round(item.taxable_paise / item.qty) : item.rate_paise;
                    return (
                      <tr key={item.id}>
                        <td className="center">{idx + 1}</td>
                        <td>
                          <span className="tally-bold">
                            {item.brand} {item.product_name}
                          </span>
                          {item.shade_code ? ` [${item.shade_code}]` : ""}
                          {item.pack_size ? ` (${item.pack_size})` : ""}
                        </td>
                        <td className="center">{item.hsn_code || "—"}</td>
                        <td className="num tally-bold">{item.qty} Nos</td>
                        <td className="num">{formatMoney(unitRateExclGst)}</td>
                        <td className="center">Nos</td>
                        <td className="num">
                          {sale.discount_paise > 0 && sale.subtotal_paise > 0
                            ? `${((sale.discount_paise / sale.subtotal_paise) * 100).toFixed(1)}%`
                            : ""}
                        </td>
                        <td className="num tally-bold">
                          {formatMoney(item.taxable_paise)}
                        </td>
                      </tr>
                    );
                  })}

                  {/* Tax & Round Off Ledger Rows inside Items Table (Tally Style) */}
                  {isInterstate ? (
                    <tr className="tally-ledger-row">
                      <td></td>
                      <td className="num tally-bold-italic">IGST</td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td className="num tally-bold">{formatMoney(sale.igst_paise)}</td>
                    </tr>
                  ) : (
                    <>
                      <tr className="tally-ledger-row">
                        <td></td>
                        <td className="num tally-bold-italic">CGST</td>
                        <td></td>
                        <td></td>
                        <td></td>
                        <td></td>
                        <td></td>
                        <td className="num tally-bold">{formatMoney(sale.cgst_paise)}</td>
                      </tr>
                      <tr className="tally-ledger-row">
                        <td></td>
                        <td className="num tally-bold-italic">SGST</td>
                        <td></td>
                        <td></td>
                        <td></td>
                        <td></td>
                        <td></td>
                        <td className="num tally-bold">{formatMoney(sale.sgst_paise)}</td>
                      </tr>
                    </>
                  )}

                  {sale.round_off_paise !== 0 && (
                    <tr className="tally-ledger-row">
                      <td></td>
                      <td className="num tally-italic">Round Off</td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td className="num">
                        {sale.round_off_paise > 0 ? "" : "-"}
                        {formatMoney(Math.abs(sale.round_off_paise))}
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="tally-total-row">
                    <td></td>
                    <td className="num">Total</td>
                    <td></td>
                    <td className="num tally-bold">{totalQty} Nos</td>
                    <td></td>
                    <td></td>
                    <td></td>
                    <td className="num tally-bold">
                      ₹ {formatMoney(sale.total_paise)}
                    </td>
                  </tr>
                </tfoot>
              </table>

              {/* Amount Chargeable in Words */}
              <div className="tally-words-box">
                <div className="tally-words-top">
                  <span>Amount Chargeable (in words)</span>
                  <span className="tally-italic">E. &amp; O.E</span>
                </div>
                <div className="tally-bold">
                  {paiseToIndianWords(sale.total_paise)}
                </div>
              </div>

              {/* HSN/SAC Summary Table */}
              <table className="tally-hsn-table">
                <thead>
                  {isInterstate ? (
                    <>
                      <tr>
                        <th rowSpan={2}>HSN/SAC</th>
                        <th rowSpan={2} className="num">Taxable<br />Value</th>
                        <th colSpan={2} className="center">Integrated Tax</th>
                        <th rowSpan={2} className="num">Total<br />Tax Amount</th>
                      </tr>
                      <tr>
                        <th className="num">Rate</th>
                        <th className="num">Amount</th>
                      </tr>
                    </>
                  ) : (
                    <>
                      <tr>
                        <th rowSpan={2}>HSN/SAC</th>
                        <th rowSpan={2} className="num">Taxable<br />Value</th>
                        <th colSpan={2} className="center">Central Tax</th>
                        <th colSpan={2} className="center">State Tax</th>
                        <th rowSpan={2} className="num">Total<br />Tax Amount</th>
                      </tr>
                      <tr>
                        <th className="num">Rate</th>
                        <th className="num">Amount</th>
                        <th className="num">Rate</th>
                        <th className="num">Amount</th>
                      </tr>
                    </>
                  )}
                </thead>
                <tbody>
                  {hsnRows.map((row) => (
                    <tr key={`${row.hsn}-${row.gstPercent}`}>
                      <td>{row.hsn}</td>
                      <td className="num">{formatMoney(row.taxablePaise)}</td>
                      {isInterstate ? (
                        <>
                          <td className="num">{row.gstPercent}%</td>
                          <td className="num">{formatMoney(row.igstPaise)}</td>
                        </>
                      ) : (
                        <>
                          <td className="num">{row.gstPercent / 2}%</td>
                          <td className="num">{formatMoney(row.cgstPaise)}</td>
                          <td className="num">{row.gstPercent / 2}%</td>
                          <td className="num">{formatMoney(row.sgstPaise)}</td>
                        </>
                      )}
                      <td className="num">{formatMoney(row.totalTaxPaise)}</td>
                    </tr>
                  ))}
                  <tr className="tally-hsn-total">
                    <td className="num tally-bold">Total</td>
                    <td className="num tally-bold">{formatMoney(totalTaxable)}</td>
                    {isInterstate ? (
                      <>
                        <td></td>
                        <td className="num tally-bold">{formatMoney(sale.igst_paise)}</td>
                      </>
                    ) : (
                      <>
                        <td></td>
                        <td className="num tally-bold">{formatMoney(sale.cgst_paise)}</td>
                        <td></td>
                        <td className="num tally-bold">{formatMoney(sale.sgst_paise)}</td>
                      </>
                    )}
                    <td className="num tally-bold">{formatMoney(totalTaxPaise)}</td>
                  </tr>
                </tbody>
              </table>

              {/* Tax Amount in Words + Declaration + Authorised Signatory */}
              <div className="tally-bottom-block">
                <div className="tally-tax-words">
                  Tax Amount (in words) :{" "}
                  <span className="tally-bold">
                    {paiseToIndianWords(totalTaxPaise)}
                  </span>
                </div>
                <div className="tally-sign-grid">
                  <div className="tally-declaration">
                    <div style={{ textDecoration: "underline" }}>Declaration</div>
                    <div>
                      We declare that this invoice shows the actual price of the
                      goods described and that all particulars are true and
                      correct.
                    </div>
                  </div>
                  <div className="tally-sign-box">
                    <div className="tally-bold">
                      for {settings?.shop_name || "Simnosoft POS Plus"}
                    </div>
                    <div>Authorised Signatory</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="tally-comp-footer">
              This is a Computer Generated Invoice
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
