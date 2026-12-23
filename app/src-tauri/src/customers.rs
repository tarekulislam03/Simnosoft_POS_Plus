use crate::db::AppDb;
use crate::license::LicenseManager;
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};
use tauri::State;
use uuid::Uuid;

#[derive(Debug, Serialize, Clone)]
pub struct CustomerSummary {
    pub id: String,
    pub name: String,
    pub phone: String,
    pub gstin: String,
    pub state_code: String,
    pub note: String,
    pub total_udhar_paise: i64,
    pub total_paid_paise: i64,
    pub balance_paise: i64,
    pub entry_count: i64,
}

#[derive(Debug, Deserialize)]
pub struct SaveCustomerInput {
    pub id: Option<String>,
    pub name: String,
    pub phone: String,
    pub gstin: String,
    pub state_code: String,
    pub note: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct CustomerLedgerRow {
    pub id: String,
    pub customer_id: String,
    pub entry_type: String,
    pub amount_paise: i64,
    pub sale_id: Option<String>,
    pub bill_no: String,
    pub entry_date: String,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
pub struct CustomerDetailReport {
    pub customer: CustomerSummary,
    pub entries: Vec<CustomerLedgerRow>,
}

#[derive(Debug, Deserialize)]
pub struct AddCustomerLedgerInput {
    pub customer_id: String,
    pub entry_type: String, // "udhar" | "payment"
    pub amount_paise: i64,
    pub entry_date: String,
    pub note: String,
}

fn validate_date(date: &str) -> Result<String, String> {
    let d = date.trim();
    if d.len() != 10 || &d[4..5] != "-" || &d[7..8] != "-" {
        return Err("Date must be in YYYY-MM-DD format.".to_string());
    }
    let y_ok = d[0..4].chars().all(|c| c.is_ascii_digit());
    let m: u32 = d[5..7]
        .parse()
        .map_err(|_| "Invalid date.".to_string())?;
    let day: u32 = d[8..10]
        .parse()
        .map_err(|_| "Invalid date.".to_string())?;
    if !y_ok || !(1..=12).contains(&m) || !(1..=31).contains(&day) {
        return Err("Invalid date.".to_string());
    }
    Ok(d.to_string())
}

pub async fn list_customers_impl(
    pool: &SqlitePool,
    search: Option<String>,
) -> Result<Vec<CustomerSummary>, String> {
    let pattern = search
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let rows = match pattern {
        Some(pat) => {
            sqlx::query(
                "
                SELECT
                    c.id,
                    c.name,
                    c.phone,
                    c.gstin,
                    c.state_code,
                    c.note,
                    COALESCE(SUM(CASE WHEN l.entry_type = 'udhar' THEN l.amount_paise ELSE 0 END), 0) AS total_udhar_paise,
                    COALESCE(SUM(CASE WHEN l.entry_type = 'payment' THEN l.amount_paise ELSE 0 END), 0) AS total_paid_paise,
                    COUNT(l.id) AS entry_count
                FROM customers c
                LEFT JOIN customer_ledger l ON l.customer_id = c.id
                WHERE c.name LIKE ? OR c.phone LIKE ?
                GROUP BY c.id
                ORDER BY c.name COLLATE NOCASE ASC
                ",
            )
            .bind(&pat)
            .bind(&pat)
            .fetch_all(pool)
            .await
        }
        None => {
            sqlx::query(
                "
                SELECT
                    c.id,
                    c.name,
                    c.phone,
                    c.gstin,
                    c.state_code,
                    c.note,
                    COALESCE(SUM(CASE WHEN l.entry_type = 'udhar' THEN l.amount_paise ELSE 0 END), 0) AS total_udhar_paise,
                    COALESCE(SUM(CASE WHEN l.entry_type = 'payment' THEN l.amount_paise ELSE 0 END), 0) AS total_paid_paise,
                    COUNT(l.id) AS entry_count
                FROM customers c
                LEFT JOIN customer_ledger l ON l.customer_id = c.id
                GROUP BY c.id
                ORDER BY c.name COLLATE NOCASE ASC
                ",
            )
            .fetch_all(pool)
            .await
        }
    }
    .map_err(|e| format!("Failed to load customers: {e}"))?;

    Ok(rows
        .into_iter()
        .map(|r| {
            let udhar: i64 = r.get("total_udhar_paise");
            let paid: i64 = r.get("total_paid_paise");
            CustomerSummary {
                id: r.get("id"),
                name: r.get("name"),
                phone: r.get("phone"),
                gstin: r.get("gstin"),
                state_code: r.get("state_code"),
                note: r.get("note"),
                total_udhar_paise: udhar,
                total_paid_paise: paid,
                balance_paise: udhar - paid,
                entry_count: r.get("entry_count"),
            }
        })
        .collect())
}

pub async fn save_customer_impl(
    pool: &SqlitePool,
    input: SaveCustomerInput,
) -> Result<String, String> {
    let name = input.name.trim().to_string();
    let phone = input.phone.trim().to_string();
    let gstin = input.gstin.trim().to_uppercase();
    let state_code = input.state_code.trim().to_string();
    let note = input.note.trim().to_string();

    if name.is_empty() {
        return Err("Customer name is required.".to_string());
    }

    if let Some(id) = input.id.filter(|s| !s.trim().is_empty()) {
        let res = sqlx::query(
            "
            UPDATE customers
            SET name = ?, phone = ?, gstin = ?, state_code = ?, note = ?, updated_at = datetime('now')
            WHERE id = ?
            ",
        )
        .bind(&name)
        .bind(&phone)
        .bind(&gstin)
        .bind(&state_code)
        .bind(&note)
        .bind(&id)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to update customer: {e}"))?;

        if res.rows_affected() == 0 {
            return Err("Customer not found.".to_string());
        }
        Ok(id)
    } else {
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "
            INSERT INTO customers (id, name, phone, gstin, state_code, note)
            VALUES (?, ?, ?, ?, ?, ?)
            ",
        )
        .bind(&id)
        .bind(&name)
        .bind(&phone)
        .bind(&gstin)
        .bind(&state_code)
        .bind(&note)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to add customer: {e}"))?;
        Ok(id)
    }
}

pub async fn delete_customer_impl(pool: &SqlitePool, customer_id: &str) -> Result<(), String> {
    let res = sqlx::query("DELETE FROM customers WHERE id = ?")
        .bind(customer_id)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to delete customer: {e}"))?;

    if res.rows_affected() == 0 {
        return Err("Customer not found.".to_string());
    }
    Ok(())
}

pub async fn get_customer_detail_impl(
    pool: &SqlitePool,
    customer_id: &str,
) -> Result<CustomerDetailReport, String> {
    let row = sqlx::query(
        "
        SELECT
            c.id,
            c.name,
            c.phone,
            c.gstin,
            c.state_code,
            c.note,
            COALESCE(SUM(CASE WHEN l.entry_type = 'udhar' THEN l.amount_paise ELSE 0 END), 0) AS total_udhar_paise,
            COALESCE(SUM(CASE WHEN l.entry_type = 'payment' THEN l.amount_paise ELSE 0 END), 0) AS total_paid_paise,
            COUNT(l.id) AS entry_count
        FROM customers c
        LEFT JOIN customer_ledger l ON l.customer_id = c.id
        WHERE c.id = ?
        GROUP BY c.id
        ",
    )
    .bind(customer_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Failed to load customer details: {e}"))?
    .ok_or_else(|| "Customer not found.".to_string())?;

    let udhar: i64 = row.get("total_udhar_paise");
    let paid: i64 = row.get("total_paid_paise");
    let customer = CustomerSummary {
        id: row.get("id"),
        name: row.get("name"),
        phone: row.get("phone"),
        gstin: row.get("gstin"),
        state_code: row.get("state_code"),
        note: row.get("note"),
        total_udhar_paise: udhar,
        total_paid_paise: paid,
        balance_paise: udhar - paid,
        entry_count: row.get("entry_count"),
    };

    let l_rows = sqlx::query(
        "
        SELECT id, customer_id, entry_type, amount_paise, sale_id, bill_no, entry_date, note, created_at
        FROM customer_ledger
        WHERE customer_id = ?
        ORDER BY entry_date DESC, created_at DESC
        ",
    )
    .bind(customer_id)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Failed to load customer ledger: {e}"))?;

    let entries = l_rows
        .into_iter()
        .map(|r| CustomerLedgerRow {
            id: r.get("id"),
            customer_id: r.get("customer_id"),
            entry_type: r.get("entry_type"),
            amount_paise: r.get("amount_paise"),
            sale_id: r.get("sale_id"),
            bill_no: r.get("bill_no"),
            entry_date: r.get("entry_date"),
            note: r.get("note"),
            created_at: r.get("created_at"),
        })
        .collect();

    Ok(CustomerDetailReport { customer, entries })
}

pub async fn add_customer_ledger_entry_impl(
    pool: &SqlitePool,
    input: AddCustomerLedgerInput,
) -> Result<String, String> {
    let entry_type = input.entry_type.trim().to_lowercase();
    if !matches!(entry_type.as_str(), "udhar" | "payment") {
        return Err("Entry type must be 'udhar' or 'payment'.".to_string());
    }
    if input.amount_paise <= 0 {
        return Err("Amount must be greater than zero.".to_string());
    }
    let entry_date = validate_date(&input.entry_date)?;
    let note = input.note.trim().to_string();

    let exists: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM customers WHERE id = ?")
        .bind(&input.customer_id)
        .fetch_one(pool)
        .await
        .map_err(|e| format!("Failed to verify customer: {e}"))?;
    if exists.0 == 0 {
        return Err("Customer not found.".to_string());
    }

    let id = Uuid::new_v4().to_string();
    sqlx::query(
        "
        INSERT INTO customer_ledger (id, customer_id, entry_type, amount_paise, entry_date, note)
        VALUES (?, ?, ?, ?, ?, ?)
        ",
    )
    .bind(&id)
    .bind(&input.customer_id)
    .bind(&entry_type)
    .bind(input.amount_paise)
    .bind(&entry_date)
    .bind(&note)
    .execute(pool)
    .await
    .map_err(|e| format!("Failed to save ledger entry: {e}"))?;

    Ok(id)
}

pub async fn delete_customer_ledger_entry_impl(
    pool: &SqlitePool,
    entry_id: &str,
) -> Result<(), String> {
    let res = sqlx::query("DELETE FROM customer_ledger WHERE id = ?")
        .bind(entry_id)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to delete ledger entry: {e}"))?;

    if res.rows_affected() == 0 {
        return Err("Ledger entry not found.".to_string());
    }
    Ok(())
}

// ============================================================================
// Tauri Commands
// ============================================================================

#[tauri::command]
pub async fn list_customers(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    search: Option<String>,
) -> Result<Vec<CustomerSummary>, String> {
    license
        .require_any_view_or_export(&["customers", "billing"])
        .await?;
    let pool = db.pool().await;
    list_customers_impl(&pool, search).await
}

#[tauri::command]
pub async fn save_customer(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    input: SaveCustomerInput,
) -> Result<String, String> {
    license.require_active("customers").await?;
    let pool = db.pool().await;
    save_customer_impl(&pool, input).await
}

#[tauri::command]
pub async fn delete_customer(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    customer_id: String,
) -> Result<(), String> {
    license.require_active("customers").await?;
    let pool = db.pool().await;
    delete_customer_impl(&pool, &customer_id).await
}

#[tauri::command]
pub async fn get_customer_detail(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    customer_id: String,
) -> Result<CustomerDetailReport, String> {
    license
        .require_any_view_or_export(&["customers", "billing"])
        .await?;
    let pool = db.pool().await;
    get_customer_detail_impl(&pool, &customer_id).await
}

#[tauri::command]
pub async fn add_customer_ledger_entry(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    input: AddCustomerLedgerInput,
) -> Result<String, String> {
    license.require_active("customers").await?;
    let pool = db.pool().await;
    add_customer_ledger_entry_impl(&pool, input).await
}

#[tauri::command]
pub async fn delete_customer_ledger_entry(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    entry_id: String,
) -> Result<(), String> {
    license.require_active("customers").await?;
    let pool = db.pool().await;
    delete_customer_ledger_entry_impl(&pool, &entry_id).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::ensure_schema_and_seed;
    use sqlx::sqlite::SqlitePoolOptions;

    #[test]
    fn customer_udhar_and_payments_ledger() {
        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .unwrap();
            ensure_schema_and_seed(&pool).await.unwrap();

            let cid = save_customer_impl(
                &pool,
                SaveCustomerInput {
                    id: None,
                    name: "Mohan Traders".to_string(),
                    phone: "9876501234".to_string(),
                    gstin: "".to_string(),
                    state_code: "".to_string(),
                    note: "Regular painter".to_string(),
                },
            )
            .await
            .unwrap();

            add_customer_ledger_entry_impl(
                &pool,
                AddCustomerLedgerInput {
                    customer_id: cid.clone(),
                    entry_type: "udhar".to_string(),
                    amount_paise: 500_000, // Rs 5,000
                    entry_date: "2026-12-20".to_string(),
                    note: "Opening udhar".to_string(),
                },
            )
            .await
            .unwrap();

            add_customer_ledger_entry_impl(
                &pool,
                AddCustomerLedgerInput {
                    customer_id: cid.clone(),
                    entry_type: "payment".to_string(),
                    amount_paise: 200_000, // Rs 2,000 paid
                    entry_date: "2026-12-22".to_string(),
                    note: "Cash received".to_string(),
                },
            )
            .await
            .unwrap();

            let detail = get_customer_detail_impl(&pool, &cid).await.unwrap();
            assert_eq!(detail.customer.total_udhar_paise, 500_000);
            assert_eq!(detail.customer.total_paid_paise, 200_000);
            assert_eq!(detail.customer.balance_paise, 300_000);
            assert_eq!(detail.entries.len(), 2);
        });
    }
}
