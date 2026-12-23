use crate::db::{init_pool_at_path, AppDb};
use crate::license::LicenseManager;
use crate::pdf_invoice::generate_tally_invoice_pdf;
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use std::fs;
use std::path::Path;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

// ============================================================================
// DTOs
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ShopSettings {
    pub shop_name: String,
    pub address: String,
    pub phone: String,
    pub gstin: String,
    pub state_code: String,
}

#[derive(Debug, Serialize)]
pub struct ProductRow {
    pub id: String,
    pub brand: String,
    pub name: String,
    pub shade_code: String,
    pub pack_size: String,
    pub selling_price: i64,  // paise incl. GST
    pub purchase_price: i64, // paise
    pub gst_percent: f64,
    pub hsn_code: String,
    pub reorder_level: f64,
    pub current_stock: f64,
    pub is_low_stock: bool,
}

#[derive(Debug, Deserialize)]
pub struct SaveProductInput {
    pub id: Option<String>,
    pub brand: String,
    pub name: String,
    pub shade_code: String,
    pub pack_size: String,
    pub selling_price: i64,  // paise
    pub purchase_price: i64, // paise
    pub gst_percent: f64,
    pub hsn_code: String,
    pub reorder_level: f64,
    pub opening_stock: Option<f64>, // create only
}

#[derive(Debug, Deserialize)]
pub struct AddStockInput {
    pub product_id: String,
    pub qty: f64,
    pub note: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateSaleItemInput {
    pub product_id: String,
    pub qty: f64,
    pub rate_paise: i64, // incl. GST
}

#[derive(Debug, Deserialize)]
pub struct CreateSaleInput {
    #[serde(default)]
    pub customer_id: Option<String>,
    #[serde(default)]
    pub paid_paise: Option<i64>,
    pub customer_name: String,
    pub customer_phone: String,
    pub customer_gstin: Option<String>,
    pub customer_state_code: Option<String>,
    pub discount_paise: i64,
    pub payment_mode: String, // cash | upi | card | credit
    pub items: Vec<CreateSaleItemInput>,
}

#[derive(Debug, Serialize)]
pub struct SaleItemDetail {
    pub id: String,
    pub product_id: String,
    pub brand: String,
    pub product_name: String,
    pub shade_code: String,
    pub pack_size: String,
    pub hsn_code: String,
    pub qty: f64,
    pub rate_paise: i64,
    pub gst_percent: f64,
    pub taxable_paise: i64,
    pub cgst_paise: i64,
    pub sgst_paise: i64,
    pub igst_paise: i64,
    pub line_total_paise: i64,
}

#[derive(Debug, Serialize)]
pub struct SaleDetail {
    pub id: String,
    pub bill_no: String,
    pub customer_name: String,
    pub customer_phone: String,
    pub customer_gstin: String,
    pub customer_state_code: String,
    pub subtotal_paise: i64,
    pub discount_paise: i64,
    pub cgst_paise: i64,
    pub sgst_paise: i64,
    pub igst_paise: i64,
    pub round_off_paise: i64,
    pub total_paise: i64,
    pub payment_mode: String,
    pub status: String,
    pub created_at: String,
    pub cancelled_at: Option<String>,
    pub items: Vec<SaleItemDetail>,
}

#[derive(Debug, Serialize)]
pub struct SaleListRow {
    pub id: String,
    pub bill_no: String,
    pub customer_name: String,
    pub customer_phone: String,
    pub total_paise: i64,
    pub payment_mode: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
pub struct SalesListResponse {
    pub today_total_paise: i64,
    pub today_count: i64,
    pub month_total_paise: i64,
    pub month_count: i64,
    pub month_udhar_paise: i64,
    pub month_customers_count: i64,
    pub sales: Vec<SaleListRow>,
}

#[derive(Debug, Serialize)]
pub struct BackupFileInfo {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
}

// ============================================================================
// Core Logic (Testable without Tauri State)
// ============================================================================

pub async fn list_products_impl(
    pool: &SqlitePool,
    search: Option<String>,
) -> Result<Vec<ProductRow>, String> {
    let term = search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let rows = if let Some(pattern) = term {
        sqlx::query(
            "
            SELECT
                p.id, p.brand, p.name, p.shade_code, p.pack_size,
                p.selling_price, p.purchase_price, p.gst_percent, p.hsn_code, p.reorder_level,
                COALESCE(SUM(sm.qty_change), 0.0) AS current_stock
            FROM products p
            LEFT JOIN stock_movements sm ON sm.product_id = p.id
            WHERE p.brand LIKE ? OR p.name LIKE ? OR p.shade_code LIKE ? OR p.pack_size LIKE ?
            GROUP BY p.id
            ORDER BY p.brand ASC, p.name ASC, p.shade_code ASC
            ",
        )
        .bind(&pattern)
        .bind(&pattern)
        .bind(&pattern)
        .bind(&pattern)
        .fetch_all(pool)
        .await
    } else {
        sqlx::query(
            "
            SELECT
                p.id, p.brand, p.name, p.shade_code, p.pack_size,
                p.selling_price, p.purchase_price, p.gst_percent, p.hsn_code, p.reorder_level,
                COALESCE(SUM(sm.qty_change), 0.0) AS current_stock
            FROM products p
            LEFT JOIN stock_movements sm ON sm.product_id = p.id
            GROUP BY p.id
            ORDER BY p.brand ASC, p.name ASC, p.shade_code ASC
            ",
        )
        .fetch_all(pool)
        .await
    }
    .map_err(|e| format!("Failed to load products: {e}"))?;

    Ok(rows
        .into_iter()
        .map(|r| {
            let current_stock: f64 = r.get("current_stock");
            let reorder_level: f64 = r.get("reorder_level");
            ProductRow {
                id: r.get("id"),
                brand: r.get("brand"),
                name: r.get("name"),
                shade_code: r.get("shade_code"),
                pack_size: r.get("pack_size"),
                selling_price: r.get("selling_price"),
                purchase_price: r.get("purchase_price"),
                gst_percent: r.get("gst_percent"),
                hsn_code: r.get("hsn_code"),
                reorder_level,
                current_stock,
                is_low_stock: current_stock <= reorder_level,
            }
        })
        .collect())
}

pub async fn save_product_impl(
    pool: &SqlitePool,
    input: SaveProductInput,
) -> Result<String, String> {
    if input.brand.trim().is_empty() {
        return Err("Brand is required.".to_string());
    }
    if input.name.trim().is_empty() {
        return Err("Product name is required.".to_string());
    }
    if input.selling_price < 0 || input.purchase_price < 0 {
        return Err("Prices cannot be negative.".to_string());
    }
    if input.gst_percent < 0.0 {
        return Err("GST % cannot be negative.".to_string());
    }

    let mut tx = pool
        .begin()
        .await
        .map_err(|e| format!("Failed to begin transaction: {e}"))?;

    let product_id = if let Some(ref existing_id) = input.id {
        sqlx::query(
            "
            UPDATE products
            SET brand = ?, name = ?, shade_code = ?, pack_size = ?,
                selling_price = ?, purchase_price = ?, gst_percent = ?, hsn_code = ?, reorder_level = ?,
                updated_at = datetime('now')
            WHERE id = ?
            ",
        )
        .bind(input.brand.trim())
        .bind(input.name.trim())
        .bind(input.shade_code.trim())
        .bind(input.pack_size.trim())
        .bind(input.selling_price)
        .bind(input.purchase_price)
        .bind(input.gst_percent)
        .bind(input.hsn_code.trim())
        .bind(input.reorder_level)
        .bind(existing_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to update product: {e}"))?;

        existing_id.clone()
    } else {
        let new_id = Uuid::new_v4().to_string();
        sqlx::query(
            "
            INSERT INTO products (id, brand, name, shade_code, pack_size, selling_price, purchase_price, gst_percent, hsn_code, reorder_level)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ",
        )
        .bind(&new_id)
        .bind(input.brand.trim())
        .bind(input.name.trim())
        .bind(input.shade_code.trim())
        .bind(input.pack_size.trim())
        .bind(input.selling_price)
        .bind(input.purchase_price)
        .bind(input.gst_percent)
        .bind(input.hsn_code.trim())
        .bind(input.reorder_level)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to create product: {e}"))?;

        let opening = input.opening_stock.unwrap_or(0.0);
        if opening > 0.0 {
            sqlx::query(
                "INSERT INTO stock_movements (id, product_id, qty_change, movement_type, note) VALUES (?, ?, ?, 'opening', 'Opening Stock')",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&new_id)
            .bind(opening)
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("Failed to record opening stock: {e}"))?;
        }
        new_id
    };

    tx.commit()
        .await
        .map_err(|e| format!("Failed to save product: {e}"))?;

    Ok(product_id)
}

pub async fn add_stock_impl(pool: &SqlitePool, input: AddStockInput) -> Result<f64, String> {
    if input.qty <= 0.0 {
        return Err("Added stock quantity must be greater than 0.".to_string());
    }

    let note = if input.note.trim().is_empty() {
        "Stock Purchase".to_string()
    } else {
        input.note.trim().to_string()
    };

    sqlx::query(
        "INSERT INTO stock_movements (id, product_id, qty_change, movement_type, note) VALUES (?, ?, ?, 'purchase', ?)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&input.product_id)
    .bind(input.qty)
    .bind(&note)
    .execute(pool)
    .await
    .map_err(|e| format!("Failed to add stock: {e}"))?;

    let stock: (f64,) = sqlx::query_as(
        "SELECT COALESCE(SUM(qty_change), 0.0) FROM stock_movements WHERE product_id = ?",
    )
    .bind(&input.product_id)
    .fetch_one(pool)
    .await
    .map_err(|e| format!("Failed to read stock: {e}"))?;

    Ok(stock.0)
}

pub async fn create_sale_impl(
    pool: &SqlitePool,
    input: CreateSaleInput,
) -> Result<SaleDetail, String> {
    if input.items.is_empty() {
        return Err("Add at least one item to the bill.".to_string());
    }
    if input.discount_paise < 0 {
        return Err("Discount cannot be negative.".to_string());
    }
    let mode = input.payment_mode.trim().to_lowercase();
    if !matches!(mode.as_str(), "cash" | "upi" | "card" | "credit") {
        return Err("Invalid payment mode.".to_string());
    }
    if mode == "credit" && input.customer_name.trim().is_empty() {
        return Err("Credit bills require a customer name for udhar or khata adjustment.".to_string());
    }

    let mut tx = pool
        .begin()
        .await
        .map_err(|e| format!("Failed to start bill transaction: {e}"))?;

    struct PreparedLine {
        product_id: String,
        brand: String,
        product_name: String,
        shade_code: String,
        pack_size: String,
        hsn_code: String,
        qty: f64,
        rate_paise: i64,
        gst_percent: f64,
        gross_paise: i64,
    }

    let mut lines = Vec::with_capacity(input.items.len());
    let mut subtotal_paise: i64 = 0;

    // Aggregate requested qty per product so duplicate rows in cart cannot bypass stock check
    let mut requested_by_product: std::collections::HashMap<String, f64> =
        std::collections::HashMap::new();
    for item in &input.items {
        if item.qty <= 0.0 {
            return Err("Item quantity must be greater than 0.".to_string());
        }
        if item.rate_paise < 0 {
            return Err("Item rate cannot be negative.".to_string());
        }
        *requested_by_product
            .entry(item.product_id.clone())
            .or_insert(0.0) += item.qty;
    }

    for item in &input.items {
        let prod = sqlx::query(
            "SELECT id, brand, name, shade_code, pack_size, gst_percent, hsn_code FROM products WHERE id = ?",
        )
        .bind(&item.product_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| format!("Failed to load product: {e}"))?
        .ok_or_else(|| "Selected product no longer exists.".to_string())?;

        let available: (f64,) = sqlx::query_as(
            "SELECT COALESCE(SUM(qty_change), 0.0) FROM stock_movements WHERE product_id = ?",
        )
        .bind(&item.product_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| format!("Failed to check stock: {e}"))?;

        let total_req = requested_by_product[&item.product_id];
        let brand: String = prod.get("brand");
        let name: String = prod.get("name");
        if total_req > available.0 + 1e-9 {
            return Err(format!(
                "Insufficient stock for {brand} {name} (Available: {}, Requested: {}).",
                available.0, total_req
            ));
        }

        let gross_paise = (item.qty * (item.rate_paise as f64)).round() as i64;
        subtotal_paise += gross_paise;

        lines.push(PreparedLine {
            product_id: item.product_id.clone(),
            brand,
            product_name: name,
            shade_code: prod.get("shade_code"),
            pack_size: prod.get("pack_size"),
            hsn_code: prod.get("hsn_code"),
            qty: item.qty,
            rate_paise: item.rate_paise,
            gst_percent: prod.get("gst_percent"),
            gross_paise,
        });
    }

    if input.discount_paise > subtotal_paise {
        return Err("Discount cannot exceed the subtotal.".to_string());
    }

    let net_total = subtotal_paise - input.discount_paise;
    let rounded_total = ((net_total + 50) / 100) * 100;
    let round_off_paise = rounded_total - net_total;
    let total_paise = net_total + round_off_paise;

    let shop_state_code: String = sqlx::query_scalar("SELECT state_code FROM settings WHERE id = 1")
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| format!("Failed to read shop state code: {e}"))?
        .unwrap_or_else(|| "27".to_string());

    let cust_gstin = input.customer_gstin.unwrap_or_default().trim().to_string();
    let mut cust_state = input.customer_state_code.unwrap_or_default().trim().to_string();
    if cust_state.is_empty() && cust_gstin.len() >= 2 {
        cust_state = cust_gstin[..2].to_string();
    }
    let is_interstate = !cust_state.is_empty()
        && !shop_state_code.trim().is_empty()
        && cust_state != shop_state_code.trim();

    // Generate a unique random 6-digit invoice number: INV-XXXXXX
    let bill_no = loop {
        let bytes = Uuid::new_v4().into_bytes();
        let raw = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
        let num = 100_000 + (raw % 900_000);
        let candidate = format!("INV-{num}");
        let exists: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM sales WHERE bill_no = ?")
            .bind(&candidate)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| format!("Failed to verify bill number uniqueness: {e}"))?;
        if exists.0 == 0 {
            break candidate;
        }
    };
    let sale_id = Uuid::new_v4().to_string();

    // Distribute discount proportionally and split inclusive GST into CGST+SGST or IGST
    let mut total_cgst: i64 = 0;
    let mut total_sgst: i64 = 0;
    let mut total_igst: i64 = 0;
    let mut remaining_discount = input.discount_paise;
    let line_count = lines.len();

    struct ComputedLine {
        prep: PreparedLine,
        taxable_paise: i64,
        cgst_paise: i64,
        sgst_paise: i64,
        igst_paise: i64,
        line_total_paise: i64,
    }

    let mut computed_lines = Vec::with_capacity(line_count);
    for (idx, line) in lines.into_iter().enumerate() {
        let line_discount = if subtotal_paise == 0 || input.discount_paise == 0 {
            0
        } else if idx + 1 == line_count {
            remaining_discount
        } else {
            let d = ((line.gross_paise as f64 / subtotal_paise as f64)
                * input.discount_paise as f64)
                .round() as i64;
            let clamped = d.min(remaining_discount).min(line.gross_paise);
            remaining_discount -= clamped;
            clamped
        };

        let net_paise = (line.gross_paise - line_discount).max(0);
        let taxable_paise =
            ((net_paise as f64) * 100.0 / (100.0 + line.gst_percent)).round() as i64;
        let gst_paise = (net_paise - taxable_paise).max(0);
        let (cgst_paise, sgst_paise, igst_paise) = if is_interstate {
            (0, 0, gst_paise)
        } else {
            let half = gst_paise / 2;
            (half, gst_paise - half, 0)
        };

        total_cgst += cgst_paise;
        total_sgst += sgst_paise;
        total_igst += igst_paise;

        computed_lines.push(ComputedLine {
            prep: line,
            taxable_paise,
            cgst_paise,
            sgst_paise,
            igst_paise,
            line_total_paise: net_paise,
        });
    }

    sqlx::query(
        "
        INSERT INTO sales (
            id, bill_no, customer_name, customer_phone, customer_gstin, customer_state_code,
            subtotal_paise, discount_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')
        ",
    )
    .bind(&sale_id)
    .bind(&bill_no)
    .bind(input.customer_name.trim())
    .bind(input.customer_phone.trim())
    .bind(&cust_gstin)
    .bind(&cust_state)
    .bind(subtotal_paise)
    .bind(input.discount_paise)
    .bind(total_cgst)
    .bind(total_sgst)
    .bind(total_igst)
    .bind(round_off_paise)
    .bind(total_paise)
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Failed to save sale: {e}"))?;

    for cl in computed_lines {
        sqlx::query(
            "
            INSERT INTO sale_items (
                id, sale_id, product_id, brand, product_name, shade_code, pack_size, hsn_code,
                qty, rate_paise, gst_percent, taxable_paise, cgst_paise, sgst_paise, igst_paise, line_total_paise
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&sale_id)
        .bind(&cl.prep.product_id)
        .bind(&cl.prep.brand)
        .bind(&cl.prep.product_name)
        .bind(&cl.prep.shade_code)
        .bind(&cl.prep.pack_size)
        .bind(&cl.prep.hsn_code)
        .bind(cl.prep.qty)
        .bind(cl.prep.rate_paise)
        .bind(cl.prep.gst_percent)
        .bind(cl.taxable_paise)
        .bind(cl.cgst_paise)
        .bind(cl.sgst_paise)
        .bind(cl.igst_paise)
        .bind(cl.line_total_paise)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to save sale item: {e}"))?;

        sqlx::query(
            "
            INSERT INTO stock_movements (id, product_id, qty_change, movement_type, reference_id, note)
            VALUES (?, ?, ?, 'sale', ?, ?)
            ",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&cl.prep.product_id)
        .bind(-cl.prep.qty)
        .bind(&sale_id)
        .bind(format!("Bill {bill_no}"))
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to deduct stock: {e}"))?;
    }

    sqlx::query("INSERT INTO payments (id, sale_id, mode, amount_paise) VALUES (?, ?, ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(&sale_id)
        .bind(&mode)
        .bind(total_paise)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to record payment: {e}"))?;

    // Adjust customer udhar / khata whenever paid_paise differs from total_paise
    let paid_paise = input.paid_paise.unwrap_or(total_paise).max(0);
    if total_paise > 0 && paid_paise != total_paise {
        let trimmed_name = input.customer_name.trim();
        if trimmed_name.is_empty() {
            return Err("Credit bills require a customer name for udhar or khata adjustment.".to_string());
        }
        let trimmed_phone = input.customer_phone.trim();
        let mut resolved_customer_id: Option<String> = None;

        if let Some(cid) = input
            .customer_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let exists: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM customers WHERE id = ?")
                .bind(cid)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| format!("Failed to verify customer: {e}"))?;
            if exists.0 > 0 {
                resolved_customer_id = Some(cid.to_string());
            }
        }

        if resolved_customer_id.is_none() && !trimmed_phone.is_empty() {
            resolved_customer_id = sqlx::query_scalar(
                "SELECT id FROM customers WHERE phone = ? LIMIT 1",
            )
            .bind(trimmed_phone)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| format!("Failed to lookup customer by phone: {e}"))?;
        }

        if resolved_customer_id.is_none() {
            resolved_customer_id = sqlx::query_scalar(
                "SELECT id FROM customers WHERE LOWER(name) = LOWER(?) LIMIT 1",
            )
            .bind(trimmed_name)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| format!("Failed to lookup customer by name: {e}"))?;
        }

        let cid = match resolved_customer_id {
            Some(existing) => existing,
            None => {
                let new_cid = Uuid::new_v4().to_string();
                sqlx::query(
                    "
                    INSERT INTO customers (id, name, phone, gstin, state_code, note)
                    VALUES (?, ?, ?, ?, ?, '')
                    ",
                )
                .bind(&new_cid)
                .bind(trimmed_name)
                .bind(trimmed_phone)
                .bind(&cust_gstin)
                .bind(&cust_state)
                .execute(&mut *tx)
                .await
                .map_err(|e| format!("Failed to create customer record: {e}"))?;
                new_cid
            }
        };

        if paid_paise < total_paise {
            let udhar_paise = total_paise - paid_paise;
            let note = if paid_paise > 0 {
                format!(
                    "Credit Bill {bill_no} (Paid ₹{:.2})",
                    (paid_paise as f64) / 100.0
                )
            } else {
                format!("Credit Bill {bill_no}")
            };

            sqlx::query(
                "
                INSERT INTO customer_ledger (id, customer_id, entry_type, amount_paise, sale_id, bill_no, entry_date, note)
                VALUES (?, ?, 'udhar', ?, ?, ?, date('now', 'localtime'), ?)
                ",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&cid)
            .bind(udhar_paise)
            .bind(&sale_id)
            .bind(&bill_no)
            .bind(&note)
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("Failed to record customer udhar: {e}"))?;
        } else {
            let extra_paid_paise = paid_paise - total_paise;
            let note = format!(
                "Extra payment on Bill {bill_no} (Paid ₹{:.2})",
                (paid_paise as f64) / 100.0
            );

            sqlx::query(
                "
                INSERT INTO customer_ledger (id, customer_id, entry_type, amount_paise, sale_id, bill_no, entry_date, note)
                VALUES (?, ?, 'payment', ?, ?, ?, date('now', 'localtime'), ?)
                ",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&cid)
            .bind(extra_paid_paise)
            .bind(&sale_id)
            .bind(&bill_no)
            .bind(&note)
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("Failed to record khata payment: {e}"))?;
        }
    }

    tx.commit()
        .await
        .map_err(|e| format!("Failed to commit bill transaction: {e}"))?;

    get_sale_impl(pool, &sale_id).await
}

pub async fn get_sale_impl(pool: &SqlitePool, sale_id: &str) -> Result<SaleDetail, String> {
    let row = sqlx::query(
        "
        SELECT
            s.id, s.bill_no, s.customer_name, s.customer_phone, s.customer_gstin, s.customer_state_code,
            s.subtotal_paise, s.discount_paise, s.cgst_paise, s.sgst_paise, s.igst_paise, s.round_off_paise, s.total_paise,
            s.status, s.created_at, s.cancelled_at,
            COALESCE((SELECT mode FROM payments p WHERE p.sale_id = s.id LIMIT 1), 'cash') AS payment_mode
        FROM sales s
        WHERE s.id = ?
        ",
    )
    .bind(sale_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Failed to load bill: {e}"))?
    .ok_or_else(|| "Bill not found.".to_string())?;

    let item_rows = sqlx::query(
        "
        SELECT
            id, product_id, brand, product_name, shade_code, pack_size, hsn_code,
            qty, rate_paise, gst_percent, taxable_paise, cgst_paise, sgst_paise, igst_paise, line_total_paise
        FROM sale_items
        WHERE sale_id = ?
        ",
    )
    .bind(sale_id)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Failed to load bill items: {e}"))?;

    let items = item_rows
        .into_iter()
        .map(|r| SaleItemDetail {
            id: r.get("id"),
            product_id: r.get("product_id"),
            brand: r.get("brand"),
            product_name: r.get("product_name"),
            shade_code: r.get("shade_code"),
            pack_size: r.get("pack_size"),
            hsn_code: r.get("hsn_code"),
            qty: r.get("qty"),
            rate_paise: r.get("rate_paise"),
            gst_percent: r.get("gst_percent"),
            taxable_paise: r.get("taxable_paise"),
            cgst_paise: r.get("cgst_paise"),
            sgst_paise: r.get("sgst_paise"),
            igst_paise: r.get("igst_paise"),
            line_total_paise: r.get("line_total_paise"),
        })
        .collect();

    Ok(SaleDetail {
        id: row.get("id"),
        bill_no: row.get("bill_no"),
        customer_name: row.get("customer_name"),
        customer_phone: row.get("customer_phone"),
        customer_gstin: row.get("customer_gstin"),
        customer_state_code: row.get("customer_state_code"),
        subtotal_paise: row.get("subtotal_paise"),
        discount_paise: row.get("discount_paise"),
        cgst_paise: row.get("cgst_paise"),
        sgst_paise: row.get("sgst_paise"),
        igst_paise: row.get("igst_paise"),
        round_off_paise: row.get("round_off_paise"),
        total_paise: row.get("total_paise"),
        payment_mode: row.get("payment_mode"),
        status: row.get("status"),
        created_at: row.get("created_at"),
        cancelled_at: row.get("cancelled_at"),
        items,
    })
}

pub async fn list_sales_impl(
    pool: &SqlitePool,
    search: Option<String>,
    from_date: Option<String>,
    to_date: Option<String>,
) -> Result<SalesListResponse, String> {
    let today_row = sqlx::query(
        "
        SELECT
            COALESCE(SUM(total_paise), 0) AS today_total,
            COUNT(*) AS today_count
        FROM sales
        WHERE status = 'completed' AND date(created_at, 'localtime') = date('now', 'localtime')
        ",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| format!("Failed to load today's total: {e}"))?;

    let month_row = sqlx::query(
        "
        SELECT
            COALESCE(SUM(total_paise), 0) AS month_total,
            COUNT(*) AS month_count,
            COUNT(DISTINCT COALESCE(NULLIF(TRIM(customer_phone), ''), NULLIF(LOWER(TRIM(customer_name)), ''), id)) AS month_customers
        FROM sales
        WHERE status = 'completed' AND strftime('%Y-%m', created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')
        ",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| format!("Failed to load monthly totals: {e}"))?;

    let month_udhar_paise: i64 = sqlx::query_scalar(
        "
        SELECT COALESCE(SUM(amount_paise), 0)
        FROM customer_ledger
        WHERE entry_type = 'udhar' AND substr(entry_date, 1, 7) = strftime('%Y-%m', 'now', 'localtime')
        ",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| format!("Failed to load monthly udhar: {e}"))?;

    let pattern = search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let from = from_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let to = to_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let limit: i64 = if from.is_some() || to.is_some() { 2000 } else { 200 };

    let rows = sqlx::query(
        "
        SELECT
            s.id, s.bill_no, s.customer_name, s.customer_phone,
            s.total_paise, s.status, s.created_at,
            COALESCE((SELECT mode FROM payments p WHERE p.sale_id = s.id LIMIT 1), 'cash') AS payment_mode
        FROM sales s
        WHERE (?1 IS NULL OR s.bill_no LIKE ?1 OR s.customer_name LIKE ?1 OR s.customer_phone LIKE ?1)
          AND (?2 IS NULL OR date(s.created_at, 'localtime') >= ?2)
          AND (?3 IS NULL OR date(s.created_at, 'localtime') <= ?3)
        ORDER BY s.created_at DESC, s.rowid DESC
        LIMIT ?4
        ",
    )
    .bind(pattern.as_deref())
    .bind(from.as_deref())
    .bind(to.as_deref())
    .bind(limit)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Failed to load sales: {e}"))?;

    let sales = rows
        .into_iter()
        .map(|r| SaleListRow {
            id: r.get("id"),
            bill_no: r.get("bill_no"),
            customer_name: r.get("customer_name"),
            customer_phone: r.get("customer_phone"),
            total_paise: r.get("total_paise"),
            payment_mode: r.get("payment_mode"),
            status: r.get("status"),
            created_at: r.get("created_at"),
        })
        .collect();

    Ok(SalesListResponse {
        today_total_paise: today_row.get("today_total"),
        today_count: today_row.get("today_count"),
        month_total_paise: month_row.get("month_total"),
        month_count: month_row.get("month_count"),
        month_udhar_paise,
        month_customers_count: month_row.get("month_customers"),
        sales,
    })
}

pub async fn cancel_sale_impl(pool: &SqlitePool, sale_id: &str) -> Result<SaleDetail, String> {
    let mut tx = pool
        .begin()
        .await
        .map_err(|e| format!("Failed to start cancel transaction: {e}"))?;

    let row = sqlx::query("SELECT bill_no, status FROM sales WHERE id = ?")
        .bind(sale_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| format!("Failed to find bill: {e}"))?
        .ok_or_else(|| "Bill not found.".to_string())?;

    let status: String = row.get("status");
    if status == "cancelled" {
        return Err("Bill is already cancelled.".to_string());
    }
    let bill_no: String = row.get("bill_no");

    sqlx::query(
        "UPDATE sales SET status = 'cancelled', cancelled_at = datetime('now') WHERE id = ?",
    )
    .bind(sale_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Failed to mark bill cancelled: {e}"))?;

    sqlx::query("DELETE FROM customer_ledger WHERE sale_id = ?")
        .bind(sale_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to reverse customer udhar: {e}"))?;

    let items = sqlx::query("SELECT product_id, qty FROM sale_items WHERE sale_id = ?")
        .bind(sale_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| format!("Failed to load bill items for stock restore: {e}"))?;

    for item in items {
        let product_id: String = item.get("product_id");
        let qty: f64 = item.get("qty");
        sqlx::query(
            "
            INSERT INTO stock_movements (id, product_id, qty_change, movement_type, reference_id, note)
            VALUES (?, ?, ?, 'cancel', ?, ?)
            ",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(product_id)
        .bind(qty)
        .bind(sale_id)
        .bind(format!("Cancelled {bill_no}"))
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to restore stock: {e}"))?;
    }

    tx.commit()
        .await
        .map_err(|e| format!("Failed to commit cancellation: {e}"))?;

    get_sale_impl(pool, sale_id).await
}

// ============================================================================
// Tauri Commands
// ============================================================================

#[tauri::command]
pub async fn list_products(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    search: Option<String>,
) -> Result<Vec<ProductRow>, String> {
    license
        .require_any_view_or_export(&["inventory", "billing"])
        .await?;
    let pool = db.pool().await;
    list_products_impl(&pool, search).await
}

#[tauri::command]
pub async fn save_product(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    input: SaveProductInput,
) -> Result<String, String> {
    license.require_active("inventory").await?;
    let pool = db.pool().await;
    save_product_impl(&pool, input).await
}

#[tauri::command]
pub async fn add_stock(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    input: AddStockInput,
) -> Result<f64, String> {
    license.require_active("inventory").await?;
    let pool = db.pool().await;
    add_stock_impl(&pool, input).await
}

pub async fn delete_product_impl(pool: &SqlitePool, product_id: &str) -> Result<(), String> {
    let mut tx = pool
        .begin()
        .await
        .map_err(|e| format!("Failed to begin transaction: {e}"))?;

    let active_sale_count: (i64,) = sqlx::query_as(
        "
        SELECT COUNT(*)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.product_id = ? AND s.status = 'completed'
        ",
    )
    .bind(product_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| format!("Failed to check product usage: {e}"))?;

    if active_sale_count.0 > 0 {
        return Err("Cannot delete product because it is used in active bills.".to_string());
    }

    sqlx::query(
        "
        DELETE FROM sale_items
        WHERE product_id = ?
          AND sale_id IN (SELECT id FROM sales WHERE status = 'cancelled')
        ",
    )
    .bind(product_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Failed to remove cancelled bill items: {e}"))?;

    sqlx::query("DELETE FROM stock_movements WHERE product_id = ?")
        .bind(product_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to delete stock movements: {e}"))?;

    let res = sqlx::query("DELETE FROM products WHERE id = ?")
        .bind(product_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to delete product: {e}"))?;

    if res.rows_affected() == 0 {
        return Err("Product not found.".to_string());
    }

    tx.commit()
        .await
        .map_err(|e| format!("Failed to commit delete: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn delete_product(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    product_id: String,
) -> Result<(), String> {
    license.require_active("inventory").await?;
    let pool = db.pool().await;
    delete_product_impl(&pool, &product_id).await
}

#[tauri::command]
pub async fn create_sale(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    input: CreateSaleInput,
) -> Result<SaleDetail, String> {
    license.require_active("billing").await?;
    let pool = db.pool().await;
    create_sale_impl(&pool, input).await
}

#[tauri::command]
pub async fn list_sales(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    search: Option<String>,
    from_date: Option<String>,
    to_date: Option<String>,
) -> Result<SalesListResponse, String> {
    license.require_view_or_export("sales").await?;
    let pool = db.pool().await;
    list_sales_impl(&pool, search, from_date, to_date).await
}

#[tauri::command]
pub async fn get_sale(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    sale_id: String,
) -> Result<SaleDetail, String> {
    license
        .require_any_view_or_export(&["sales", "billing"])
        .await?;
    let pool = db.pool().await;
    get_sale_impl(&pool, &sale_id).await
}

#[tauri::command]
pub async fn cancel_sale(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    sale_id: String,
) -> Result<SaleDetail, String> {
    license.require_active("sales").await?;
    let pool = db.pool().await;
    cancel_sale_impl(&pool, &sale_id).await
}

#[tauri::command]
pub async fn get_settings(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
) -> Result<ShopSettings, String> {
    license.require_activated_any().await?;
    let pool = db.pool().await;
    let row =
        sqlx::query("SELECT shop_name, address, phone, gstin, state_code FROM settings WHERE id = 1")
            .fetch_one(&pool)
            .await
            .map_err(|e| format!("Failed to load settings: {e}"))?;
    Ok(ShopSettings {
        shop_name: row.get("shop_name"),
        address: row.get("address"),
        phone: row.get("phone"),
        gstin: row.get("gstin"),
        state_code: row.get("state_code"),
    })
}

#[tauri::command]
pub async fn update_settings(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    input: ShopSettings,
) -> Result<ShopSettings, String> {
    license.require_active("settings").await?;
    if input.shop_name.trim().is_empty() {
        return Err("Shop name is required.".to_string());
    }
    let gstin = input.gstin.trim().to_string();
    let mut state_code = input.state_code.trim().to_string();
    if state_code.is_empty() && gstin.len() >= 2 {
        state_code = gstin[..2].to_string();
    }
    let pool = db.pool().await;
    sqlx::query(
        "UPDATE settings SET shop_name = ?, address = ?, phone = ?, gstin = ?, state_code = ?, updated_at = datetime('now') WHERE id = 1",
    )
    .bind(input.shop_name.trim())
    .bind(input.address.trim())
    .bind(input.phone.trim())
    .bind(&gstin)
    .bind(&state_code)
    .execute(&pool)
    .await
    .map_err(|e| format!("Failed to update settings: {e}"))?;
    Ok(ShopSettings {
        shop_name: input.shop_name.trim().to_string(),
        address: input.address.trim().to_string(),
        phone: input.phone.trim().to_string(),
        gstin,
        state_code,
    })
}

#[tauri::command]
pub async fn list_backups(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
) -> Result<Vec<BackupFileInfo>, String> {
    license.require_view_or_export("settings").await?;
    let entries = fs::read_dir(&db.backup_dir)
        .map_err(|e| format!("Failed to read backup directory: {e}"))?;
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) == Some("db") {
            let meta = entry.metadata().ok();
            files.push(BackupFileInfo {
                name: entry.file_name().to_string_lossy().to_string(),
                path: path.to_string_lossy().to_string(),
                size_bytes: meta.map(|m| m.len()).unwrap_or(0),
            });
        }
    }
    files.sort_by(|a, b| b.name.cmp(&a.name));
    Ok(files)
}

#[tauri::command]
pub async fn backup_database(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
) -> Result<BackupFileInfo, String> {
    license.require_view_or_export("settings").await?;
    let pool = db.pool().await;
    let stamp: (String,) =
        sqlx::query_as("SELECT strftime('%Y%m%d-%H%M%S', 'now', 'localtime')")
            .fetch_one(&pool)
            .await
            .map_err(|e| format!("Failed to read timestamp: {e}"))?;

    let filename = format!("dukandari-{}.db", stamp.0);
    let dest = db.backup_dir.join(&filename);
    let dest_str = dest.to_string_lossy().to_string();

    sqlx::query("VACUUM INTO ?")
        .bind(&dest_str)
        .execute(&pool)
        .await
        .map_err(|e| format!("Backup failed: {e}"))?;

    let size_bytes = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
    Ok(BackupFileInfo {
        name: filename,
        path: dest_str,
        size_bytes,
    })
}

#[tauri::command]
pub async fn restore_database(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    backup_path: String,
) -> Result<(), String> {
    license.require_active("settings").await?;
    let src = Path::new(backup_path.trim());
    if !src.exists() {
        return Err("Backup file does not exist.".to_string());
    }

    // Validate backup SQLite file has required tables before replacing active DB
    let check_opts = SqliteConnectOptions::new().filename(src).read_only(true);
    let check_pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(check_opts)
        .await
        .map_err(|e| format!("Invalid backup database file: {e}"))?;
    let table_count: (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('settings', 'products', 'stock_movements', 'sales', 'sale_items', 'payments')",
    )
    .fetch_one(&check_pool)
    .await
    .map_err(|e| format!("Failed to verify backup tables: {e}"))?;
    check_pool.close().await;

    if table_count.0 < 6 {
        return Err("Selected file is not a valid DukanDari backup.".to_string());
    }

    let mut pool_guard = db.pool.write().await;
    pool_guard.close().await;

    let wal = db.db_path.with_extension("db-wal");
    let shm = db.db_path.with_extension("db-shm");
    let _ = fs::remove_file(&wal);
    let _ = fs::remove_file(&shm);

    fs::copy(src, &db.db_path).map_err(|e| format!("Failed to copy backup file: {e}"))?;
    *pool_guard = init_pool_at_path(&db.db_path).await?;
    Ok(())
}

#[tauri::command]
pub async fn save_invoice_pdf(
    app: AppHandle,
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    sale_id: String,
) -> Result<String, String> {
    license
        .require_any_view_or_export(&["sales", "billing"])
        .await?;
    let pool = db.pool().await;
    let sale = get_sale_impl(&pool, &sale_id).await?;
    let row =
        sqlx::query("SELECT shop_name, address, phone, gstin, state_code FROM settings WHERE id = 1")
            .fetch_one(&pool)
            .await
            .map_err(|e| format!("Failed to load settings: {e}"))?;
    let settings = ShopSettings {
        shop_name: row.get("shop_name"),
        address: row.get("address"),
        phone: row.get("phone"),
        gstin: row.get("gstin"),
        state_code: row.get("state_code"),
    };

    let downloads_dir = app
        .path()
        .download_dir()
        .map_err(|e| format!("Failed to resolve Downloads folder: {e}"))?;
    fs::create_dir_all(&downloads_dir)
        .map_err(|e| format!("Failed to access Downloads folder: {e}"))?;

    let safe_bill_no: String = sale
        .bill_no
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let dest = downloads_dir.join(format!("Tax_Invoice_{safe_bill_no}.pdf"));
    let pdf_bytes = generate_tally_invoice_pdf(&sale, &settings);

    fs::write(&dest, pdf_bytes)
        .map_err(|e| format!("Failed to write PDF to Downloads: {e}"))?;

    Ok(dest.to_string_lossy().to_string())
}

// ============================================================================
// Unit Tests: Billing, Stock & Cancellation
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::ensure_schema_and_seed;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    async fn setup_test_pool() -> SqlitePool {
        let opts = SqliteConnectOptions::new()
            .filename(":memory:")
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(opts)
            .await
            .expect("in-memory sqlite");
        ensure_schema_and_seed(&pool).await.expect("schema & seed");
        pool
    }

    #[test]
    fn test_stock_billing_and_cancellation() {
        tauri::async_runtime::block_on(async {
            let pool = setup_test_pool().await;

            // 1. Add a product with opening stock 10 @ Rs 1180.00 (118000 paise, 18% GST)
            let pid = save_product_impl(
                &pool,
                SaveProductInput {
                    id: None,
                    brand: "Asian Paints".to_string(),
                    name: "Royale Luxury".to_string(),
                    shade_code: "L104".to_string(),
                    pack_size: "4 Ltr".to_string(),
                    selling_price: 118000,
                    purchase_price: 95000,
                    gst_percent: 18.0,
                    hsn_code: "3209".to_string(),
                    reorder_level: 3.0,
                    opening_stock: Some(10.0),
                },
            )
            .await
            .expect("create product");

            // Add 2 more units -> stock = 12
            let new_stock = add_stock_impl(
                &pool,
                AddStockInput {
                    product_id: pid.clone(),
                    qty: 2.0,
                    note: "New arrival".to_string(),
                },
            )
            .await
            .expect("add stock");
            assert_eq!(new_stock, 12.0);

            // 2. Reject selling more than available (15 > 12)
            let oversell = create_sale_impl(
                &pool,
                CreateSaleInput {
                    customer_id: None,
                    paid_paise: None,
                    customer_name: "Ramesh".to_string(),
                    customer_phone: "".to_string(),
                    customer_gstin: None,
                    customer_state_code: None,
                    discount_paise: 0,
                    payment_mode: "cash".to_string(),
                    items: vec![CreateSaleItemInput {
                        product_id: pid.clone(),
                        qty: 15.0,
                        rate_paise: 118000,
                    }],
                },
            )
            .await
            .unwrap_err();
            assert!(oversell.contains("Insufficient stock"));

            // 3. Reject credit bill without customer name
            let credit_err = create_sale_impl(
                &pool,
                CreateSaleInput {
                    customer_id: None,
                    paid_paise: None,
                    customer_name: "   ".to_string(),
                    customer_phone: "9999999999".to_string(),
                    customer_gstin: None,
                    customer_state_code: None,
                    discount_paise: 0,
                    payment_mode: "credit".to_string(),
                    items: vec![CreateSaleItemInput {
                        product_id: pid.clone(),
                        qty: 2.0,
                        rate_paise: 118000,
                    }],
                },
            )
            .await
            .unwrap_err();
            assert!(credit_err.contains("customer name"));

            // 4. Create valid intra-state bill for 2 units (236000 paise = Rs 2360.00 incl. 18% GST)
            // Taxable = 200000, CGST = 18000, SGST = 18000
            let sale = create_sale_impl(
                &pool,
                CreateSaleInput {
                    customer_id: None,
                    paid_paise: None,
                    customer_name: "Suresh".to_string(),
                    customer_phone: "9876500000".to_string(),
                    customer_gstin: None,
                    customer_state_code: None,
                    discount_paise: 0,
                    payment_mode: "upi".to_string(),
                    items: vec![CreateSaleItemInput {
                        product_id: pid.clone(),
                        qty: 2.0,
                        rate_paise: 118000,
                    }],
                },
            )
            .await
            .expect("create sale");

            assert_eq!(sale.total_paise, 236000);
            assert_eq!(sale.cgst_paise, 18000);
            assert_eq!(sale.sgst_paise, 18000);
            assert_eq!(sale.igst_paise, 0);
            assert_eq!(sale.status, "completed");

            // 4b. Inter-state (IGST) bill with customer_state_code "29" != shop "27"
            let igst_sale = create_sale_impl(
                &pool,
                CreateSaleInput {
                    customer_id: None,
                    paid_paise: None,
                    customer_name: "Kiran Enterprises".to_string(),
                    customer_phone: "9876511111".to_string(),
                    customer_gstin: Some("29AAFFC8126N1ZZ".to_string()),
                    customer_state_code: Some("29".to_string()),
                    discount_paise: 0,
                    payment_mode: "card".to_string(),
                    items: vec![CreateSaleItemInput {
                        product_id: pid.clone(),
                        qty: 1.0,
                        rate_paise: 118000,
                    }],
                },
            )
            .await
            .expect("create igst sale");
            assert!(sale.bill_no.starts_with("INV-"));
            assert_eq!(sale.bill_no.len(), 10);
            assert_ne!(sale.bill_no, igst_sale.bill_no);
            assert_eq!(igst_sale.cgst_paise, 0);
            assert_eq!(igst_sale.sgst_paise, 0);
            assert_eq!(igst_sale.igst_paise, 18000);

            // Stock should now be 9 (12 - 2 - 1)
            let products = list_products_impl(&pool, Some("L104".to_string()))
                .await
                .unwrap();
            assert_eq!(products[0].current_stock, 9.0);

            // 5. Cancel first bill -> marks cancelled (not deleted) and restores stock to 11
            let cancelled = cancel_sale_impl(&pool, &sale.id)
                .await
                .expect("cancel sale");
            assert_eq!(cancelled.status, "cancelled");

            let products_after = list_products_impl(&pool, Some("L104".to_string()))
                .await
                .unwrap();
            assert_eq!(products_after[0].current_stock, 11.0);

            // Today's total should only include the non-cancelled IGST bill (118000 paise)
            let sales_resp = list_sales_impl(&pool, None, None, None).await.unwrap();
            assert_eq!(sales_resp.today_total_paise, 118000);
            assert_eq!(sales_resp.sales.len(), 2);

            // 6. Product used in an active (completed) bill cannot be deleted
            let del_used_err = delete_product_impl(&pool, &pid).await.unwrap_err();
            assert!(del_used_err.contains("active bills"));

            // 7. Product used only in a cancelled bill (or unused) can be deleted cleanly
            let unused_pid = save_product_impl(
                &pool,
                SaveProductInput {
                    id: None,
                    brand: "Berger".to_string(),
                    name: "Silk Glamor".to_string(),
                    shade_code: "B101".to_string(),
                    pack_size: "1 Ltr".to_string(),
                    selling_price: 50000,
                    purchase_price: 40000,
                    gst_percent: 18.0,
                    hsn_code: "3209".to_string(),
                    reorder_level: 2.0,
                    opening_stock: Some(5.0),
                },
            )
            .await
            .unwrap();
            let temp_sale = create_sale_impl(
                &pool,
                CreateSaleInput {
                    customer_id: None,
                    paid_paise: None,
                    customer_name: "Test".to_string(),
                    customer_phone: "".to_string(),
                    customer_gstin: None,
                    customer_state_code: None,
                    discount_paise: 0,
                    payment_mode: "cash".to_string(),
                    items: vec![CreateSaleItemInput {
                        product_id: unused_pid.clone(),
                        qty: 1.0,
                        rate_paise: 50000,
                    }],
                },
            )
            .await
            .unwrap();
            cancel_sale_impl(&pool, &temp_sale.id).await.unwrap();
            delete_product_impl(&pool, &unused_pid).await.unwrap();
            let remaining = list_products_impl(&pool, Some("B101".to_string()))
                .await
                .unwrap();
            assert!(remaining.is_empty());
        });
    }
}
