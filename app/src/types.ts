export type ScreenKey = "bill" | "stock" | "sales" | "customers" | "staff" | "settings";

export interface LicenseStatus {
  status: "active" | "expired" | "unactivated" | "invalid" | "clock_tampered";
  machine_id: string;
  shop: string | null;
  features: string[];
  expires: string | null;
  last_opened_date: string | null;
  error: string | null;
}

export type PaymentMode = "cash" | "upi" | "card" | "credit";

export interface ShopSettings {
  shop_name: string;
  address: string;
  phone: string;
  gstin: string;
  state_code: string;
}

export interface ProductRow {
  id: string;
  brand: string;
  name: string;
  shade_code: string;
  pack_size: string;
  selling_price: number; // paise incl. GST
  purchase_price: number; // paise
  gst_percent: number;
  hsn_code: string;
  reorder_level: number;
  current_stock: number;
  is_low_stock: boolean;
}

export interface SaveProductInput {
  id: string | null;
  brand: string;
  name: string;
  shade_code: string;
  pack_size: string;
  selling_price: number;
  purchase_price: number;
  gst_percent: number;
  hsn_code: string;
  reorder_level: number;
  opening_stock: number | null;
}

export interface SaleItemDetail {
  id: string;
  product_id: string;
  brand: string;
  product_name: string;
  shade_code: string;
  pack_size: string;
  hsn_code: string;
  qty: number;
  rate_paise: number;
  gst_percent: number;
  taxable_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  line_total_paise: number;
}

export interface SaleDetail {
  id: string;
  bill_no: string;
  customer_name: string;
  customer_phone: string;
  customer_gstin: string;
  customer_state_code: string;
  subtotal_paise: number;
  discount_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  round_off_paise: number;
  total_paise: number;
  payment_mode: PaymentMode;
  status: "completed" | "cancelled";
  created_at: string;
  cancelled_at: string | null;
  items: SaleItemDetail[];
}

export interface SaleListRow {
  id: string;
  bill_no: string;
  customer_name: string;
  customer_phone: string;
  total_paise: number;
  payment_mode: PaymentMode;
  status: "completed" | "cancelled";
  created_at: string;
}

export interface SalesListResponse {
  today_total_paise: number;
  today_count: number;
  month_total_paise: number;
  month_count: number;
  month_udhar_paise: number;
  month_customers_count: number;
  sales: SaleListRow[];
}

export interface BackupFileInfo {
  name: string;
  path: string;
  size_bytes: number;
}

export interface StaffMonthlySummary {
  id: string;
  name: string;
  phone: string;
  monthly_salary_paise: number;
  withdrawn_paise: number;
  remaining_paise: number;
  withdrawal_count: number;
}

export interface SaveStaffInput {
  id: string | null;
  name: string;
  phone: string;
  monthly_salary_paise: number;
}

export interface StaffWithdrawalRow {
  id: string;
  staff_id: string;
  amount_paise: number;
  withdrawal_date: string;
  note: string;
  created_at: string;
}

export interface StaffIndividualReport {
  staff: StaffMonthlySummary;
  month: string;
  withdrawals: StaffWithdrawalRow[];
}

export interface AddWithdrawalInput {
  staff_id: string;
  amount_paise: number;
  withdrawal_date: string;
  note: string;
}

export interface CustomerSummary {
  id: string;
  name: string;
  phone: string;
  gstin: string;
  state_code: string;
  note: string;
  total_udhar_paise: number;
  total_paid_paise: number;
  balance_paise: number;
  entry_count: number;
}

export interface SaveCustomerInput {
  id: string | null;
  name: string;
  phone: string;
  gstin: string;
  state_code: string;
  note: string;
}

export interface CustomerLedgerRow {
  id: string;
  customer_id: string;
  entry_type: "udhar" | "payment";
  amount_paise: number;
  sale_id: string | null;
  bill_no: string;
  entry_date: string;
  note: string;
  created_at: string;
}

export interface CustomerDetailReport {
  customer: CustomerSummary;
  entries: CustomerLedgerRow[];
}

export interface AddCustomerLedgerInput {
  customer_id: string;
  entry_type: "udhar" | "payment";
  amount_paise: number;
  entry_date: string;
  note: string;
}
