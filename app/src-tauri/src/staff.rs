use crate::db::AppDb;
use crate::license::LicenseManager;
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};
use tauri::State;
use uuid::Uuid;

#[derive(Debug, Serialize, Clone)]
pub struct StaffMonthlySummary {
    pub id: String,
    pub name: String,
    pub phone: String,
    pub monthly_salary_paise: i64,
    pub withdrawn_paise: i64,
    pub remaining_paise: i64,
    pub withdrawal_count: i64,
}

#[derive(Debug, Deserialize)]
pub struct SaveStaffInput {
    pub id: Option<String>,
    pub name: String,
    pub phone: String,
    pub monthly_salary_paise: i64,
}

#[derive(Debug, Serialize, Clone)]
pub struct StaffWithdrawalRow {
    pub id: String,
    pub staff_id: String,
    pub amount_paise: i64,
    pub withdrawal_date: String,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
pub struct StaffIndividualReport {
    pub staff: StaffMonthlySummary,
    pub month: String,
    pub withdrawals: Vec<StaffWithdrawalRow>,
}

#[derive(Debug, Deserialize)]
pub struct AddWithdrawalInput {
    pub staff_id: String,
    pub amount_paise: i64,
    pub withdrawal_date: String,
    pub note: String,
}

fn validate_month(month: &str) -> Result<String, String> {
    let m = month.trim();
    if m.len() != 7 || &m[4..5] != "-" {
        return Err("Month must be in YYYY-MM format.".to_string());
    }
    let year_ok = m[0..4].chars().all(|c| c.is_ascii_digit());
    let mon: u32 = m[5..7]
        .parse()
        .map_err(|_| "Month must be in YYYY-MM format.".to_string())?;
    if !year_ok || !(1..=12).contains(&mon) {
        return Err("Invalid month value. Expected YYYY-MM.".to_string());
    }
    Ok(m.to_string())
}

fn validate_date(date: &str) -> Result<String, String> {
    let d = date.trim();
    if d.len() != 10 || &d[4..5] != "-" || &d[7..8] != "-" {
        return Err("Withdrawal date must be in YYYY-MM-DD format.".to_string());
    }
    let y_ok = d[0..4].chars().all(|c| c.is_ascii_digit());
    let m: u32 = d[5..7]
        .parse()
        .map_err(|_| "Invalid withdrawal date.".to_string())?;
    let day: u32 = d[8..10]
        .parse()
        .map_err(|_| "Invalid withdrawal date.".to_string())?;
    if !y_ok || !(1..=12).contains(&m) || !(1..=31).contains(&day) {
        return Err("Invalid withdrawal date.".to_string());
    }
    Ok(d.to_string())
}

pub async fn list_staff_monthly_impl(
    pool: &SqlitePool,
    month: &str,
    search: Option<String>,
) -> Result<Vec<StaffMonthlySummary>, String> {
    let month = validate_month(month)?;
    let pattern = search
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let rows = match pattern {
        Some(pat) => {
            sqlx::query(
                "
                SELECT
                    s.id,
                    s.name,
                    s.phone,
                    s.monthly_salary_paise,
                    COALESCE(SUM(w.amount_paise), 0) AS withdrawn_paise,
                    COUNT(w.id) AS withdrawal_count
                FROM staff s
                LEFT JOIN staff_withdrawals w
                    ON w.staff_id = s.id
                    AND substr(w.withdrawal_date, 1, 7) = ?
                WHERE s.name LIKE ? OR s.phone LIKE ?
                GROUP BY s.id
                ORDER BY s.name COLLATE NOCASE ASC
                ",
            )
            .bind(&month)
            .bind(&pat)
            .bind(&pat)
            .fetch_all(pool)
            .await
        }
        None => {
            sqlx::query(
                "
                SELECT
                    s.id,
                    s.name,
                    s.phone,
                    s.monthly_salary_paise,
                    COALESCE(SUM(w.amount_paise), 0) AS withdrawn_paise,
                    COUNT(w.id) AS withdrawal_count
                FROM staff s
                LEFT JOIN staff_withdrawals w
                    ON w.staff_id = s.id
                    AND substr(w.withdrawal_date, 1, 7) = ?
                GROUP BY s.id
                ORDER BY s.name COLLATE NOCASE ASC
                ",
            )
            .bind(&month)
            .fetch_all(pool)
            .await
        }
    }
    .map_err(|e| format!("Failed to load staff list: {e}"))?;

    Ok(rows
        .into_iter()
        .map(|r| {
            let salary: i64 = r.get("monthly_salary_paise");
            let withdrawn: i64 = r.get("withdrawn_paise");
            StaffMonthlySummary {
                id: r.get("id"),
                name: r.get("name"),
                phone: r.get("phone"),
                monthly_salary_paise: salary,
                withdrawn_paise: withdrawn,
                remaining_paise: salary - withdrawn,
                withdrawal_count: r.get("withdrawal_count"),
            }
        })
        .collect())
}

pub async fn save_staff_impl(
    pool: &SqlitePool,
    input: SaveStaffInput,
) -> Result<String, String> {
    let name = input.name.trim().to_string();
    let phone = input.phone.trim().to_string();
    if name.is_empty() {
        return Err("Staff name is required.".to_string());
    }
    if input.monthly_salary_paise < 0 {
        return Err("Monthly salary cannot be negative.".to_string());
    }

    if let Some(id) = input.id.filter(|s| !s.trim().is_empty()) {
        let res = sqlx::query(
            "
            UPDATE staff
            SET name = ?, phone = ?, monthly_salary_paise = ?, updated_at = datetime('now')
            WHERE id = ?
            ",
        )
        .bind(&name)
        .bind(&phone)
        .bind(input.monthly_salary_paise)
        .bind(&id)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to update staff: {e}"))?;

        if res.rows_affected() == 0 {
            return Err("Staff member not found.".to_string());
        }
        Ok(id)
    } else {
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "
            INSERT INTO staff (id, name, phone, monthly_salary_paise)
            VALUES (?, ?, ?, ?)
            ",
        )
        .bind(&id)
        .bind(&name)
        .bind(&phone)
        .bind(input.monthly_salary_paise)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to add staff: {e}"))?;

        Ok(id)
    }
}

pub async fn delete_staff_impl(pool: &SqlitePool, staff_id: &str) -> Result<(), String> {
    let res = sqlx::query("DELETE FROM staff WHERE id = ?")
        .bind(staff_id)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to delete staff: {e}"))?;

    if res.rows_affected() == 0 {
        return Err("Staff member not found.".to_string());
    }
    Ok(())
}

pub async fn get_staff_report_impl(
    pool: &SqlitePool,
    staff_id: &str,
    month: &str,
) -> Result<StaffIndividualReport, String> {
    let month = validate_month(month)?;

    let staff_row = sqlx::query(
        "
        SELECT
            s.id,
            s.name,
            s.phone,
            s.monthly_salary_paise,
            COALESCE(SUM(w.amount_paise), 0) AS withdrawn_paise,
            COUNT(w.id) AS withdrawal_count
        FROM staff s
        LEFT JOIN staff_withdrawals w
            ON w.staff_id = s.id
            AND substr(w.withdrawal_date, 1, 7) = ?
        WHERE s.id = ?
        GROUP BY s.id
        ",
    )
    .bind(&month)
    .bind(staff_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Failed to load staff report: {e}"))?
    .ok_or_else(|| "Staff member not found.".to_string())?;

    let salary: i64 = staff_row.get("monthly_salary_paise");
    let withdrawn: i64 = staff_row.get("withdrawn_paise");
    let staff = StaffMonthlySummary {
        id: staff_row.get("id"),
        name: staff_row.get("name"),
        phone: staff_row.get("phone"),
        monthly_salary_paise: salary,
        withdrawn_paise: withdrawn,
        remaining_paise: salary - withdrawn,
        withdrawal_count: staff_row.get("withdrawal_count"),
    };

    let w_rows = sqlx::query(
        "
        SELECT id, staff_id, amount_paise, withdrawal_date, note, created_at
        FROM staff_withdrawals
        WHERE staff_id = ? AND substr(withdrawal_date, 1, 7) = ?
        ORDER BY withdrawal_date DESC, created_at DESC
        ",
    )
    .bind(staff_id)
    .bind(&month)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Failed to load staff withdrawals: {e}"))?;

    let withdrawals = w_rows
        .into_iter()
        .map(|r| StaffWithdrawalRow {
            id: r.get("id"),
            staff_id: r.get("staff_id"),
            amount_paise: r.get("amount_paise"),
            withdrawal_date: r.get("withdrawal_date"),
            note: r.get("note"),
            created_at: r.get("created_at"),
        })
        .collect();

    Ok(StaffIndividualReport {
        staff,
        month,
        withdrawals,
    })
}

pub async fn add_staff_withdrawal_impl(
    pool: &SqlitePool,
    input: AddWithdrawalInput,
) -> Result<String, String> {
    if input.amount_paise <= 0 {
        return Err("Withdrawal amount must be greater than zero.".to_string());
    }
    let withdrawal_date = validate_date(&input.withdrawal_date)?;
    let note = input.note.trim().to_string();

    let exists: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM staff WHERE id = ?")
        .bind(&input.staff_id)
        .fetch_one(pool)
        .await
        .map_err(|e| format!("Failed to verify staff member: {e}"))?;
    if exists.0 == 0 {
        return Err("Staff member not found.".to_string());
    }

    let id = Uuid::new_v4().to_string();
    sqlx::query(
        "
        INSERT INTO staff_withdrawals (id, staff_id, amount_paise, withdrawal_date, note)
        VALUES (?, ?, ?, ?, ?)
        ",
    )
    .bind(&id)
    .bind(&input.staff_id)
    .bind(input.amount_paise)
    .bind(&withdrawal_date)
    .bind(&note)
    .execute(pool)
    .await
    .map_err(|e| format!("Failed to record withdrawal: {e}"))?;

    Ok(id)
}

pub async fn delete_staff_withdrawal_impl(
    pool: &SqlitePool,
    withdrawal_id: &str,
) -> Result<(), String> {
    let res = sqlx::query("DELETE FROM staff_withdrawals WHERE id = ?")
        .bind(withdrawal_id)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to delete withdrawal: {e}"))?;

    if res.rows_affected() == 0 {
        return Err("Withdrawal entry not found.".to_string());
    }
    Ok(())
}

// ============================================================================
// Tauri Commands
// ============================================================================

#[tauri::command]
pub async fn list_staff_monthly(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    month: String,
    search: Option<String>,
) -> Result<Vec<StaffMonthlySummary>, String> {
    license.require_view_or_export("staff").await?;
    let pool = db.pool().await;
    list_staff_monthly_impl(&pool, &month, search).await
}

#[tauri::command]
pub async fn save_staff(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    input: SaveStaffInput,
) -> Result<String, String> {
    license.require_active("staff").await?;
    let pool = db.pool().await;
    save_staff_impl(&pool, input).await
}

#[tauri::command]
pub async fn delete_staff(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    staff_id: String,
) -> Result<(), String> {
    license.require_active("staff").await?;
    let pool = db.pool().await;
    delete_staff_impl(&pool, &staff_id).await
}

#[tauri::command]
pub async fn get_staff_report(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    staff_id: String,
    month: String,
) -> Result<StaffIndividualReport, String> {
    license.require_view_or_export("staff").await?;
    let pool = db.pool().await;
    get_staff_report_impl(&pool, &staff_id, &month).await
}

#[tauri::command]
pub async fn add_staff_withdrawal(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    input: AddWithdrawalInput,
) -> Result<String, String> {
    license.require_active("staff").await?;
    let pool = db.pool().await;
    add_staff_withdrawal_impl(&pool, input).await
}

#[tauri::command]
pub async fn delete_staff_withdrawal(
    db: State<'_, AppDb>,
    license: State<'_, LicenseManager>,
    withdrawal_id: String,
) -> Result<(), String> {
    license.require_active("staff").await?;
    let pool = db.pool().await;
    delete_staff_withdrawal_impl(&pool, &withdrawal_id).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::ensure_schema_and_seed;
    use sqlx::sqlite::SqlitePoolOptions;

    #[test]
    fn staff_monthly_salary_and_withdrawals_report() {
        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .unwrap();
            ensure_schema_and_seed(&pool).await.unwrap();

            // 1. Add staff with Rs 15,000.00 monthly salary (1500000 paise)
            let staff_id = save_staff_impl(
                &pool,
                SaveStaffInput {
                    id: None,
                    name: "Ramesh Kumar".to_string(),
                    phone: "9876543210".to_string(),
                    monthly_salary_paise: 1_500_000,
                },
            )
            .await
            .expect("save staff");

            // 2. Record two weekly withdrawals in 2026-12 and one in 2026-11
            let w1 = add_staff_withdrawal_impl(
                &pool,
                AddWithdrawalInput {
                    staff_id: staff_id.clone(),
                    amount_paise: 300_000, // Rs 3,000
                    withdrawal_date: "2026-12-07".to_string(),
                    note: "Week 1".to_string(),
                },
            )
            .await
            .unwrap();

            add_staff_withdrawal_impl(
                &pool,
                AddWithdrawalInput {
                    staff_id: staff_id.clone(),
                    amount_paise: 250_000, // Rs 2,500
                    withdrawal_date: "2026-12-14".to_string(),
                    note: "Week 2".to_string(),
                },
            )
            .await
            .unwrap();

            add_staff_withdrawal_impl(
                &pool,
                AddWithdrawalInput {
                    staff_id: staff_id.clone(),
                    amount_paise: 400_000, // Rs 4,000 in previous month
                    withdrawal_date: "2026-11-28".to_string(),
                    note: "Nov Week 4".to_string(),
                },
            )
            .await
            .unwrap();

            // 3. Check 2026-12 monthly summary -> 15000 - 5500 = 9500 (950000 paise)
            let report = get_staff_report_impl(&pool, &staff_id, "2026-12")
                .await
                .unwrap();
            assert_eq!(report.staff.monthly_salary_paise, 1_500_000);
            assert_eq!(report.staff.withdrawn_paise, 550_000);
            assert_eq!(report.staff.remaining_paise, 950_000);
            assert_eq!(report.withdrawals.len(), 2);

            // 4. Delete w1 -> remaining becomes 15000 - 2500 = 12500 (1250000 paise)
            delete_staff_withdrawal_impl(&pool, &w1).await.unwrap();
            let list = list_staff_monthly_impl(&pool, "2026-12", None)
                .await
                .unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].remaining_paise, 1_250_000);
            assert_eq!(list[0].withdrawal_count, 1);

            // 5. Delete staff -> cascades cleanly
            delete_staff_impl(&pool, &staff_id).await.unwrap();
            let empty = list_staff_monthly_impl(&pool, "2026-12", None)
                .await
                .unwrap();
            assert!(empty.is_empty());
        });
    }
}
