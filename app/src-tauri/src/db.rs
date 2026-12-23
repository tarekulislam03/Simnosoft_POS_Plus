use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{Executor, SqlitePool};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::async_runtime::RwLock;
use tauri::{AppHandle, Manager};
use uuid::Uuid;

pub const SCHEMA_SQL: &str = include_str!("../schema.sql");

pub struct AppDb {
    pub pool: RwLock<SqlitePool>,
    pub db_path: PathBuf,
    pub backup_dir: PathBuf,
}

impl AppDb {
    pub async fn pool(&self) -> SqlitePool {
        self.pool.read().await.clone()
    }
}

pub async fn init_app_db(app: &AppHandle) -> Result<AppDb, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    fs::create_dir_all(&config_dir)
        .map_err(|e| format!("Failed to create app config directory: {e}"))?;

    let backup_dir = config_dir.join("backups");
    fs::create_dir_all(&backup_dir)
        .map_err(|e| format!("Failed to create backup directory: {e}"))?;

    let db_path = config_dir.join("dukandari.db");
    let pool = init_pool_at_path(&db_path).await?;

    Ok(AppDb {
        pool: RwLock::new(pool),
        db_path,
        backup_dir,
    })
}

pub async fn init_pool_at_path(db_path: &Path) -> Result<SqlitePool, String> {
    let options = SqliteConnectOptions::new()
        .filename(db_path)
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await
        .map_err(|e| format!("Failed to connect SQLite database: {e}"))?;

    ensure_schema_and_seed(&pool).await?;
    Ok(pool)
}

pub async fn ensure_schema_and_seed(pool: &SqlitePool) -> Result<(), String> {
    // If an older dev schema exists without `shade_code` on `products`, reset tables cleanly.
    let has_products: (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='products'",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| format!("Failed to inspect schema: {e}"))?;

    if has_products.0 > 0 {
        let has_shade: (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM pragma_table_info('products') WHERE name='shade_code'",
        )
        .fetch_one(pool)
        .await
        .map_err(|e| format!("Failed to inspect products columns: {e}"))?;

        if has_shade.0 == 0 {
            pool.execute(
                "
                PRAGMA foreign_keys = OFF;
                DROP TABLE IF EXISTS purchase_items;
                DROP TABLE IF EXISTS purchases;
                DROP TABLE IF EXISTS sales_return_items;
                DROP TABLE IF EXISTS sales_returns;
                DROP TABLE IF EXISTS payments;
                DROP TABLE IF EXISTS sale_items;
                DROP TABLE IF EXISTS sales;
                DROP TABLE IF EXISTS stock_movements;
                DROP TABLE IF EXISTS serial_numbers;
                DROP TABLE IF EXISTS batches;
                DROP TABLE IF EXISTS product_units;
                DROP TABLE IF EXISTS product_barcodes;
                DROP TABLE IF EXISTS product_variants;
                DROP TABLE IF EXISTS invoice_items;
                DROP TABLE IF EXISTS invoices;
                DROP TABLE IF EXISTS products;
                DROP TABLE IF EXISTS tax_rates;
                DROP TABLE IF EXISTS units;
                DROP TABLE IF EXISTS brands;
                DROP TABLE IF EXISTS categories;
                DROP TABLE IF EXISTS customers;
                DROP TABLE IF EXISTS suppliers;
                DROP TABLE IF EXISTS users;
                DROP TABLE IF EXISTS settings;
                DROP TABLE IF EXISTS _sqlx_migrations;
                PRAGMA foreign_keys = ON;
                ",
            )
            .await
            .map_err(|e| format!("Failed to reset legacy dev schema: {e}"))?;
        }
    }

    pool.execute(SCHEMA_SQL)
        .await
        .map_err(|e| format!("Failed to initialize database schema: {e}"))?;

    ensure_column(pool, "settings", "state_code", "TEXT NOT NULL DEFAULT '19'").await?;
    ensure_column(pool, "sales", "customer_gstin", "TEXT NOT NULL DEFAULT ''").await?;
    ensure_column(pool, "sales", "customer_state_code", "TEXT NOT NULL DEFAULT ''").await?;
    ensure_column(pool, "sales", "igst_paise", "INTEGER NOT NULL DEFAULT 0").await?;
    ensure_column(pool, "sales", "round_off_paise", "INTEGER NOT NULL DEFAULT 0").await?;
    ensure_column(pool, "sale_items", "igst_paise", "INTEGER NOT NULL DEFAULT 0").await?;

    seed_defaults(pool).await
}

async fn ensure_column(
    pool: &SqlitePool,
    table: &str,
    column: &str,
    definition: &str,
) -> Result<(), String> {
    let exists: (i64,) = sqlx::query_as(&format!(
        "SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name='{column}'"
    ))
    .fetch_one(pool)
    .await
    .map_err(|e| format!("Failed to inspect {table}.{column}: {e}"))?;

    if exists.0 == 0 {
        pool.execute(format!("ALTER TABLE {table} ADD COLUMN {column} {definition}").as_str())
            .await
            .map_err(|e| format!("Failed to add {table}.{column}: {e}"))?;
    }
    Ok(())
}

async fn seed_defaults(pool: &SqlitePool) -> Result<(), String> {
    let settings_count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM settings")
        .fetch_one(pool)
        .await
        .map_err(|e| format!("Failed to check settings: {e}"))?;

    if settings_count.0 == 0 {
        sqlx::query(
            "INSERT INTO settings (id, shop_name, address, phone, gstin, state_code) VALUES (1, ?, ?, ?, ?, ?)",
        )
        .bind("DukanDari Paint Store")
        .bind("Main Market Road, India")
        .bind("9876543210")
        .bind("")
        .bind("19")
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to seed settings: {e}"))?;

        // Seed sample paint products only on very first launch
        let prod_count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM products")
            .fetch_one(pool)
            .await
            .map_err(|e| format!("Failed to check products: {e}"))?;

        if prod_count.0 == 0 {
            let samples = [
                (
                    "Asian Paints",
                    "Apex Ultima Exterior Emulsion",
                    "0908 Morning Glory",
                    "4 Ltr",
                    185000_i64,
                    152000_i64,
                    18.0_f64,
                    "3209",
                    12.0_f64,
                ),
                (
                    "Berger",
                    "WeatherCoat Anti Dustt",
                    "7P0189 Ivory Silk",
                    "10 Ltr",
                    365000_i64,
                    310000_i64,
                    18.0_f64,
                    "3209",
                    8.0_f64,
                ),
                (
                    "Nerolac",
                    "Impressions HD Luxury Emulsion",
                    "4218 Pastel Mist",
                    "1 Ltr",
                    58000_i64,
                    47000_i64,
                    18.0_f64,
                    "3209",
                    4.0_f64,
                ),
            ];

            for (brand, name, shade, pack, sell, buy, gst, hsn, qty) in samples {
                let pid = Uuid::new_v4().to_string();
                sqlx::query(
                    "
                    INSERT INTO products (id, brand, name, shade_code, pack_size, selling_price, purchase_price, gst_percent, hsn_code, reorder_level)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 5)
                    ",
                )
                .bind(&pid)
                .bind(brand)
                .bind(name)
                .bind(shade)
                .bind(pack)
                .bind(sell)
                .bind(buy)
                .bind(gst)
                .bind(hsn)
                .execute(pool)
                .await
                .map_err(|e| format!("Failed to seed sample product: {e}"))?;

                sqlx::query(
                    "INSERT INTO stock_movements (id, product_id, qty_change, movement_type, note) VALUES (?, ?, ?, 'opening', 'Opening Stock')",
                )
                .bind(Uuid::new_v4().to_string())
                .bind(&pid)
                .bind(qty)
                .execute(pool)
                .await
                .map_err(|e| format!("Failed to seed opening stock: {e}"))?;
            }
        }
    }

    Ok(())
}
