use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use chrono::{Local, NaiveDate};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::async_runtime::RwLock;
use tauri::{AppHandle, Manager, State};

/// 32-byte Ed25519 public key (base64). Private key is never bundled in the app.
pub const LICENSE_PUBLIC_KEY_B64: &str = "YckFqMfOVpFWUuEN5cP6ImzG9kbzi3KOMF5Q8w9LZaA=";

const LICENSE_FILE_NAME: &str = "license.key";
const LAST_OPENED_FILE_NAME: &str = "last_opened_date";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicensePayload {
    pub machine: String,
    pub shop: String,
    pub features: Vec<String>,
    pub expires: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicenseStatus {
    /// "active" | "expired" | "unactivated" | "invalid" | "clock_tampered"
    pub status: String,
    pub machine_id: String,
    pub shop: Option<String>,
    pub features: Vec<String>,
    pub expires: Option<String>,
    pub last_opened_date: Option<String>,
    pub error: Option<String>,
}

pub struct LicenseManager {
    pub app_data_dir: PathBuf,
    pub machine_id: String,
    pub state: RwLock<LicenseStatus>,
}

impl LicenseManager {
    pub fn init(app: &AppHandle) -> Result<Self, String> {
        let app_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
        fs::create_dir_all(&app_data_dir)
            .map_err(|e| format!("Failed to create app data directory: {e}"))?;

        let machine_id = get_machine_id()?;
        let today = Local::now().date_naive();
        let initial_status = evaluate_license_dir(&app_data_dir, &machine_id, LICENSE_PUBLIC_KEY_B64, today);

        Ok(Self {
            app_data_dir,
            machine_id,
            state: RwLock::new(initial_status),
        })
    }

    pub async fn refresh(&self) -> LicenseStatus {
        let today = Local::now().date_naive();
        let next = evaluate_license_dir(
            &self.app_data_dir,
            &self.machine_id,
            LICENSE_PUBLIC_KEY_B64,
            today,
        );
        let mut guard = self.state.write().await;
        *guard = next.clone();
        next
    }

    pub async fn activate(&self, raw_key: &str) -> Result<LicenseStatus, String> {
        let today = Local::now().date_naive();
        let last_opened = check_and_update_last_opened(&self.app_data_dir, today)?;
        let trimmed = raw_key.trim();

        let (payload, is_expired) =
            verify_license_key(trimmed, &self.machine_id, LICENSE_PUBLIC_KEY_B64, today)?;

        let license_path = self.app_data_dir.join(LICENSE_FILE_NAME);
        fs::write(&license_path, trimmed)
            .map_err(|e| format!("Failed to save license key: {e}"))?;

        let next = LicenseStatus {
            status: if is_expired {
                "expired".to_string()
            } else {
                "active".to_string()
            },
            machine_id: self.machine_id.clone(),
            shop: Some(payload.shop),
            features: payload.features,
            expires: Some(payload.expires),
            last_opened_date: Some(last_opened),
            error: if is_expired {
                Some("License has expired. Viewing and exporting data remain available.".to_string())
            } else {
                None
            },
        };

        let mut guard = self.state.write().await;
        *guard = next.clone();
        Ok(next)
    }

    pub async fn require_active(&self, feature: &str) -> Result<(), String> {
        let st = self.state.read().await;
        check_active_status(&st, &[feature])
    }

    pub async fn require_view_or_export(&self, feature: &str) -> Result<(), String> {
        let st = self.state.read().await;
        check_view_or_export_status(&st, &[feature])
    }

    pub async fn require_any_view_or_export(&self, features: &[&str]) -> Result<(), String> {
        let st = self.state.read().await;
        check_view_or_export_status(&st, features)
    }

    pub async fn require_activated_any(&self) -> Result<(), String> {
        let st = self.state.read().await;
        match st.status.as_str() {
            "active" | "expired" => Ok(()),
            _ => Err(st
                .error
                .clone()
                .unwrap_or_else(|| "Application is not activated.".to_string())),
        }
    }
}

pub fn get_machine_id() -> Result<String, String> {
    let raw = machine_uid::get().map_err(|e| format!("Failed to read machine ID: {e}"))?;
    let trimmed = raw.trim().to_string();
    if trimmed.is_empty() {
        return Err("Machine ID is empty.".to_string());
    }
    Ok(trimmed)
}

pub fn has_any_feature(granted: &[String], required: &[&str]) -> bool {
    if granted
        .iter()
        .any(|f| f.eq_ignore_ascii_case("all") || f == "*")
    {
        return true;
    }
    required.iter().any(|req| {
        granted
            .iter()
            .any(|g| g.trim().eq_ignore_ascii_case(req))
    })
}

pub fn check_active_status(st: &LicenseStatus, required_features: &[&str]) -> Result<(), String> {
    match st.status.as_str() {
        "active" => {
            if has_any_feature(&st.features, required_features) {
                Ok(())
            } else {
                Err(format!(
                    "This feature ({}) is not included in your license.",
                    required_features.join("/")
                ))
            }
        }
        "expired" => Err(
            "License expired. New bills and edits are blocked; viewing and exporting data remain available."
                .to_string(),
        ),
        _ => Err(st
            .error
            .clone()
            .unwrap_or_else(|| "Application is not activated.".to_string())),
    }
}

pub fn check_view_or_export_status(
    st: &LicenseStatus,
    required_features: &[&str],
) -> Result<(), String> {
    match st.status.as_str() {
        "active" | "expired" => {
            if has_any_feature(&st.features, required_features) {
                Ok(())
            } else {
                Err(format!(
                    "This feature ({}) is not included in your license.",
                    required_features.join("/")
                ))
            }
        }
        _ => Err(st
            .error
            .clone()
            .unwrap_or_else(|| "Application is not activated.".to_string())),
    }
}

pub fn check_and_update_last_opened(dir: &Path, today: NaiveDate) -> Result<String, String> {
    let path = dir.join(LAST_OPENED_FILE_NAME);
    let today_str = today.format("%Y-%m-%d").to_string();

    if path.exists() {
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read last-opened date: {e}"))?;
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let prev_date = NaiveDate::parse_from_str(trimmed, "%Y-%m-%d").map_err(|_| {
                "Corrupted last-opened date record. Please re-activate your license.".to_string()
            })?;
            if today < prev_date {
                return Err(format!(
                    "System date ({today_str}) is earlier than the last-opened date ({trimmed}). Please restore your system clock."
                ));
            }
            if today == prev_date {
                return Ok(today_str);
            }
        }
    }

    fs::write(&path, &today_str)
        .map_err(|e| format!("Failed to update last-opened date: {e}"))?;
    Ok(today_str)
}

pub fn verify_license_key(
    raw_key: &str,
    expected_machine: &str,
    pub_key_b64: &str,
    today: NaiveDate,
) -> Result<(LicensePayload, bool), String> {
    let parts: Vec<&str> = raw_key.trim().split('.').collect();
    if parts.len() != 2 || parts[0].is_empty() || parts[1].is_empty() {
        return Err("Invalid license key format. Expected payload.signature.".to_string());
    }
    let payload_b64 = parts[0];
    let sig_b64 = parts[1];

    let pub_bytes = STANDARD
        .decode(pub_key_b64.trim())
        .map_err(|e| format!("Invalid embedded public key: {e}"))?;
    let pub_array: [u8; 32] = pub_bytes
        .try_into()
        .map_err(|_| "Embedded public key must be 32 bytes.".to_string())?;
    let verifying_key = VerifyingKey::from_bytes(&pub_array)
        .map_err(|e| format!("Invalid Ed25519 public key: {e}"))?;

    let sig_bytes = URL_SAFE_NO_PAD
        .decode(sig_b64)
        .map_err(|_| "Invalid signature encoding in license key.".to_string())?;
    let signature = Signature::from_slice(&sig_bytes)
        .map_err(|_| "Invalid Ed25519 signature length.".to_string())?;

    verifying_key
        .verify_strict(payload_b64.as_bytes(), &signature)
        .map_err(|_| "License signature verification failed.".to_string())?;

    let payload_bytes = URL_SAFE_NO_PAD
        .decode(payload_b64)
        .map_err(|_| "Invalid payload encoding in license key.".to_string())?;
    let payload: LicensePayload = serde_json::from_slice(&payload_bytes)
        .map_err(|_| "Invalid JSON payload in license key.".to_string())?;

    if payload.machine.trim() != expected_machine.trim() {
        return Err("License key is not valid for this machine.".to_string());
    }

    let expires_date = NaiveDate::parse_from_str(payload.expires.trim(), "%Y-%m-%d")
        .map_err(|_| "Invalid expiry date format in license (expected YYYY-MM-DD).".to_string())?;

    let is_expired = today > expires_date;
    Ok((payload, is_expired))
}

pub fn evaluate_license_dir(
    dir: &Path,
    machine_id: &str,
    pub_key_b64: &str,
    today: NaiveDate,
) -> LicenseStatus {
    let last_opened = match check_and_update_last_opened(dir, today) {
        Ok(d) => Some(d),
        Err(msg) => {
            return LicenseStatus {
                status: "clock_tampered".to_string(),
                machine_id: machine_id.to_string(),
                shop: None,
                features: vec![],
                expires: None,
                last_opened_date: None,
                error: Some(msg),
            };
        }
    };

    let license_path = dir.join(LICENSE_FILE_NAME);
    if !license_path.exists() {
        return LicenseStatus {
            status: "unactivated".to_string(),
            machine_id: machine_id.to_string(),
            shop: None,
            features: vec![],
            expires: None,
            last_opened_date: last_opened,
            error: Some("Application is not activated. Enter your license key.".to_string()),
        };
    }

    let raw_key = match fs::read_to_string(&license_path) {
        Ok(k) => k,
        Err(e) => {
            return LicenseStatus {
                status: "invalid".to_string(),
                machine_id: machine_id.to_string(),
                shop: None,
                features: vec![],
                expires: None,
                last_opened_date: last_opened,
                error: Some(format!("Failed to read saved license key: {e}")),
            };
        }
    };

    match verify_license_key(&raw_key, machine_id, pub_key_b64, today) {
        Ok((payload, is_expired)) => LicenseStatus {
            status: if is_expired {
                "expired".to_string()
            } else {
                "active".to_string()
            },
            machine_id: machine_id.to_string(),
            shop: Some(payload.shop),
            features: payload.features,
            expires: Some(payload.expires),
            last_opened_date: last_opened,
            error: if is_expired {
                Some("License has expired. New bills are blocked; viewing and exporting data remain available.".to_string())
            } else {
                None
            },
        },
        Err(msg) => LicenseStatus {
            status: "invalid".to_string(),
            machine_id: machine_id.to_string(),
            shop: None,
            features: vec![],
            expires: None,
            last_opened_date: last_opened,
            error: Some(msg),
        },
    }
}

#[tauri::command]
pub async fn get_license_status(
    license: State<'_, LicenseManager>,
) -> Result<LicenseStatus, String> {
    Ok(license.refresh().await)
}

#[tauri::command]
pub async fn activate_license(
    license: State<'_, LicenseManager>,
    key: String,
) -> Result<LicenseStatus, String> {
    license.activate(&key).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("dukandari_lic_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sign_test_license(
        signing_key: &SigningKey,
        machine: &str,
        shop: &str,
        features: &[&str],
        expires: &str,
    ) -> String {
        let payload = LicensePayload {
            machine: machine.to_string(),
            shop: shop.to_string(),
            features: features.iter().map(|s| s.to_string()).collect(),
            expires: expires.to_string(),
        };
        let payload_json = serde_json::to_vec(&payload).unwrap();
        let payload_b64 = URL_SAFE_NO_PAD.encode(&payload_json);
        let sig = signing_key.sign(payload_b64.as_bytes());
        let sig_b64 = URL_SAFE_NO_PAD.encode(sig.to_bytes());
        format!("{payload_b64}.{sig_b64}")
    }

    #[test]
    fn verify_valid_expired_wrong_machine_and_tampered_keys() {
        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let pub_b64 = STANDARD.encode(signing_key.verifying_key().to_bytes());
        let today = NaiveDate::from_ymd_opt(2026, 12, 23).unwrap();

        let key = sign_test_license(
            &signing_key,
            "MACHINE-123",
            "Rofik Paints",
            &["billing", "inventory"],
            "2027-12-31",
        );

        let (payload, expired) =
            verify_license_key(&key, "MACHINE-123", &pub_b64, today).unwrap();
        assert!(!expired);
        assert_eq!(payload.shop, "Rofik Paints");
        assert_eq!(payload.features, vec!["billing", "inventory"]);

        // Wrong machine
        let wrong_machine = verify_license_key(&key, "OTHER-999", &pub_b64, today).unwrap_err();
        assert!(wrong_machine.contains("not valid for this machine"));

        // Tampered payload
        let parts: Vec<&str> = key.split('.').collect();
        let tampered = format!("{}A.{}", &parts[0][..parts[0].len() - 1], parts[1]);
        assert!(verify_license_key(&tampered, "MACHINE-123", &pub_b64, today).is_err());

        // Expired license
        let expired_key = sign_test_license(
            &signing_key,
            "MACHINE-123",
            "Rofik Paints",
            &["billing", "sales"],
            "2026-12-22",
        );
        let (_, is_expired) =
            verify_license_key(&expired_key, "MACHINE-123", &pub_b64, today).unwrap();
        assert!(is_expired);
    }

    #[test]
    fn clock_rollback_and_feature_guards() {
        let dir = make_temp_dir("clock");
        let day2 = NaiveDate::from_ymd_opt(2026, 12, 23).unwrap();
        let day1 = NaiveDate::from_ymd_opt(2026, 12, 22).unwrap();

        assert_eq!(check_and_update_last_opened(&dir, day2).unwrap(), "2026-12-23");
        let rollback = check_and_update_last_opened(&dir, day1).unwrap_err();
        assert!(rollback.contains("earlier than the last-opened date"));

        // Expired status blocks active writes, allows view/export
        let expired_status = LicenseStatus {
            status: "expired".to_string(),
            machine_id: "M1".to_string(),
            shop: Some("Shop".to_string()),
            features: vec!["billing".to_string(), "sales".to_string()],
            expires: Some("2026-12-01".to_string()),
            last_opened_date: Some("2026-12-23".to_string()),
            error: None,
        };
        assert!(check_active_status(&expired_status, &["billing"]).is_err());
        assert!(check_view_or_export_status(&expired_status, &["sales"]).is_ok());
        assert!(check_view_or_export_status(&expired_status, &["staff"]).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
