import type {
  AddCustomerLedgerInput,
  AddWithdrawalInput,
  BackupFileInfo,
  CustomerDetailReport,
  CustomerSummary,
  LicenseStatus,
  PaymentMode,
  ProductRow,
  SaleDetail,
  SalesListResponse,
  SaveCustomerInput,
  SaveProductInput,
  SaveStaffInput,
  ShopSettings,
  StaffIndividualReport,
  StaffMonthlySummary,
} from "./types";

declare global {
  interface Window {
    __TAURI__?: {
      core?: {
        invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
      };
    };
  }
}

function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const fn = window.__TAURI__?.core?.invoke;
  if (!fn) {
    return Promise.reject(
      new Error("Tauri backend is not available in browser preview.")
    );
  }
  return fn<T>(cmd, args);
}

export function formatRupees(paise: number): string {
  const value = (paise || 0) / 100;
  return `₹${value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function rupeesToPaise(val: string | number): number {
  const num = typeof val === "number" ? val : Number.parseFloat(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function paiseToInput(paise: number): string {
  return ((paise || 0) / 100).toFixed(2);
}

export const api = {
  listProducts: (search?: string) =>
    invoke<ProductRow[]>("list_products", { search: search || null }),

  saveProduct: (input: SaveProductInput) =>
    invoke<string>("save_product", { input }),

  addStock: (productId: string, qty: number, note: string) =>
    invoke<number>("add_stock", { input: { product_id: productId, qty, note } }),

  deleteProduct: (productId: string) =>
    invoke<void>("delete_product", { productId }),

  createSale: (input: {
    customer_id?: string | null;
    paid_paise?: number;
    customer_name: string;
    customer_phone: string;
    customer_gstin?: string;
    customer_state_code?: string;
    discount_paise: number;
    payment_mode: PaymentMode;
    items: { product_id: string; qty: number; rate_paise: number }[];
  }) => invoke<SaleDetail>("create_sale", { input }),

  listSales: (search?: string, fromDate?: string, toDate?: string) =>
    invoke<SalesListResponse>("list_sales", {
      search: search || null,
      fromDate: fromDate || null,
      toDate: toDate || null,
    }),

  getSale: (saleId: string) => invoke<SaleDetail>("get_sale", { saleId }),

  cancelSale: (saleId: string) =>
    invoke<SaleDetail>("cancel_sale", { saleId }),

  getSettings: () => invoke<ShopSettings>("get_settings"),

  updateSettings: (input: ShopSettings) =>
    invoke<ShopSettings>("update_settings", { input }),

  listBackups: () => invoke<BackupFileInfo[]>("list_backups"),

  backupDatabase: () => invoke<BackupFileInfo>("backup_database"),

  restoreDatabase: (backupPath: string) =>
    invoke<void>("restore_database", { backupPath }),

  saveInvoicePdf: (saleId: string) =>
    invoke<string>("save_invoice_pdf", { saleId }),

  listStaffMonthly: (month: string, search?: string) =>
    invoke<StaffMonthlySummary[]>("list_staff_monthly", {
      month,
      search: search || null,
    }),

  saveStaff: (input: SaveStaffInput) =>
    invoke<string>("save_staff", { input }),

  deleteStaff: (staffId: string) =>
    invoke<void>("delete_staff", { staffId }),

  getStaffReport: (staffId: string, month: string) =>
    invoke<StaffIndividualReport>("get_staff_report", { staffId, month }),

  addStaffWithdrawal: (input: AddWithdrawalInput) =>
    invoke<string>("add_staff_withdrawal", { input }),

  deleteStaffWithdrawal: (withdrawalId: string) =>
    invoke<void>("delete_staff_withdrawal", { withdrawalId }),

  listCustomers: (search?: string) =>
    invoke<CustomerSummary[]>("list_customers", { search: search || null }),

  saveCustomer: (input: SaveCustomerInput) =>
    invoke<string>("save_customer", { input }),

  deleteCustomer: (customerId: string) =>
    invoke<void>("delete_customer", { customerId }),

  getCustomerDetail: (customerId: string) =>
    invoke<CustomerDetailReport>("get_customer_detail", { customerId }),

  addCustomerLedgerEntry: (input: AddCustomerLedgerInput) =>
    invoke<string>("add_customer_ledger_entry", { input }),

  deleteCustomerLedgerEntry: (entryId: string) =>
    invoke<void>("delete_customer_ledger_entry", { entryId }),

  getLicenseStatus: () => invoke<LicenseStatus>("get_license_status"),

  activateLicense: (key: string) =>
    invoke<LicenseStatus>("activate_license", { key }),
};
