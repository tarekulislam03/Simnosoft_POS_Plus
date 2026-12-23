import type { CustomerDetailReport, ProductRow } from "../types";

export interface CartLine {
  product: ProductRow;
  qty: number;
  rate_paise: number;
}

export interface HeldBill {
  id: string;
  heldAt: string;
  heldAtTs: number;
  cart: CartLine[];
  discountText: string;
  paidNowText: string;
  selectedCustomerId: string | null;
  customerDetail: CustomerDetailReport | null;
  customerName: string;
  customerPhone: string;
  customerGstin: string;
  customerStateCode: string;
  totalPaise: number;
}

export const HELD_BILLS_STORAGE_KEY = "dukandari_held_bills";
export const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;
export const HELD_BILLS_CHANGED_EVENT = "dukandari:held-bills-changed";

export function loadHeldBills(): HeldBill[] {
  try {
    const raw = localStorage.getItem(HELD_BILLS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => ({
      ...item,
      heldAtTs:
        typeof item?.heldAtTs === "number" ? item.heldAtTs : Date.now(),
    }));
  } catch {
    return [];
  }
}

export function saveHeldBills(bills: HeldBill[]) {
  try {
    localStorage.setItem(HELD_BILLS_STORAGE_KEY, JSON.stringify(bills));
  } catch {
    // Ignore storage quota errors
  }
}

export function dispatchHeldBillsChanged() {
  window.dispatchEvent(new Event(HELD_BILLS_CHANGED_EVENT));
}

export function getStaleHeldBills(
  bills: HeldBill[],
  now = Date.now()
): HeldBill[] {
  return bills.filter(
    (b) => typeof b.heldAtTs === "number" && now - b.heldAtTs >= EIGHT_HOURS_MS
  );
}

export function clearStaleHeldBills(now = Date.now()): {
  removedCount: number;
  remaining: HeldBill[];
} {
  const current = loadHeldBills();
  const remaining = current.filter(
    (b) => typeof b.heldAtTs !== "number" || now - b.heldAtTs < EIGHT_HOURS_MS
  );
  saveHeldBills(remaining);
  dispatchHeldBillsChanged();
  return {
    removedCount: current.length - remaining.length,
    remaining,
  };
}
