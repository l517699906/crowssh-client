use crate::device_identity::require_main_window;
use keyring::{Entry, Error};
use serde::Serialize;
use tauri::WebviewWindow;

const SERVICE: &str = "com.crowssh.ai";
const MAX_CREDENTIAL_ID_LEN: usize = 128;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretStatus {
    configured: bool,
    last_four: Option<String>,
}

fn entry(credential_id: &str) -> Result<Entry, String> {
    let trimmed = credential_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_CREDENTIAL_ID_LEN
        || !trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.')
    {
        return Err("密钥标识不合法".to_string());
    }
    Entry::new(SERVICE, trimmed).map_err(|error| error.to_string())
}

fn last_four(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    chars[chars.len().saturating_sub(4)..].iter().collect()
}

#[tauri::command]
pub async fn ai_secret_save(
    window: WebviewWindow,
    credential_id: String,
    secret: String,
) -> Result<SecretStatus, String> {
    require_main_window(&window)?;
    let normalized = secret.trim().to_string();
    if normalized.is_empty() {
        return Err("API Key 不能为空".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        entry(&credential_id)?
            .set_password(&normalized)
            .map_err(|error| error.to_string())?;
        Ok(SecretStatus {
            configured: true,
            last_four: Some(last_four(&normalized)),
        })
    })
    .await
    .map_err(|error| format!("保存 API Key 任务失败: {error}"))?
}

#[tauri::command]
pub async fn ai_secret_status(
    window: WebviewWindow,
    credential_id: String,
) -> Result<SecretStatus, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || match entry(&credential_id)?.get_password() {
        Ok(secret) => Ok(SecretStatus {
            configured: true,
            last_four: Some(last_four(&secret)),
        }),
        Err(Error::NoEntry) => Ok(SecretStatus {
            configured: false,
            last_four: None,
        }),
        Err(error) => Err(error.to_string()),
    })
    .await
    .map_err(|error| format!("读取 API Key 状态任务失败: {error}"))?
}

#[tauri::command]
pub async fn ai_secret_read_for_request(
    window: WebviewWindow,
    credential_id: String,
) -> Result<String, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        entry(&credential_id)?
            .get_password()
            .map_err(|error| match error {
                Error::NoEntry => "尚未保存 API Key".to_string(),
                other => other.to_string(),
            })
    })
    .await
    .map_err(|error| format!("读取 API Key 任务失败: {error}"))?
}

#[tauri::command]
pub async fn ai_secret_delete(
    window: WebviewWindow,
    credential_id: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || match entry(&credential_id)?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    })
    .await
    .map_err(|error| format!("删除 API Key 任务失败: {error}"))?
}
