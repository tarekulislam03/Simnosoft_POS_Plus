mod customers;
mod db;
mod license;
mod pdf_invoice;
mod pos;
mod staff;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let app_db = tauri::async_runtime::block_on(db::init_app_db(&handle))
                .expect("failed to initialize SQLite database");
            let license_mgr = license::LicenseManager::init(&handle)
                .expect("failed to initialize license manager");
            app.manage(app_db);
            app.manage(license_mgr);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pos::list_products,
            pos::save_product,
            pos::add_stock,
            pos::delete_product,
            pos::create_sale,
            pos::list_sales,
            pos::get_sale,
            pos::cancel_sale,
            pos::get_settings,
            pos::update_settings,
            pos::list_backups,
            pos::backup_database,
            pos::restore_database,
            pos::save_invoice_pdf,
            staff::list_staff_monthly,
            staff::save_staff,
            staff::delete_staff,
            staff::get_staff_report,
            staff::add_staff_withdrawal,
            staff::delete_staff_withdrawal,
            customers::list_customers,
            customers::save_customer,
            customers::delete_customer,
            customers::get_customer_detail,
            customers::add_customer_ledger_entry,
            customers::delete_customer_ledger_entry,
            license::get_license_status,
            license::activate_license,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
