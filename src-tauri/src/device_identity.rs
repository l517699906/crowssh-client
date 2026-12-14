use std::sync::{OnceLock, RwLock};

use keyring::{Entry, Error};
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

const SERVICE: &str = "com.crowssh.device";
const ACCOUNT: &str = "identity.v1";

static PRINCIPAL_ID_CACHE: OnceLock<RwLock<Option<String>>> = OnceLock::new();

fn principal_cache() -> &'static RwLock<Option<String>> {
    PRINCIPAL_ID_CACHE.get_or_init(|| RwLock::new(None))
}

fn cache_principal_id(value: Option<String>) {
    if let Ok(mut guard) = principal_cache().write() {
        *guard = value;
    }
}

pub(crate) fn require_main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅主窗口可执行敏感配置操作".to_string());
    }
    Ok(())
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceIdentity {
    principal_id: String,
    access_token: String,
}

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, ACCOUNT).map_err(|error| error.to_string())
}

fn validate(principal_id: &str, access_token: &str) -> Result<(), String> {
    if principal_id.trim().is_empty() {
        return Err("设备身份标识不能为空".to_string());
    }
    if access_token.trim().is_empty() {
        return Err("设备访问令牌不能为空".to_string());
    }
    Ok(())
}

pub(crate) fn read_device_identity_value() -> Result<Option<DeviceIdentity>, String> {
    match entry()?.get_password() {
        Ok(serialized) => {
            let identity = serde_json::from_str::<DeviceIdentity>(&serialized)
                .map_err(|error| error.to_string())?;
            cache_principal_id(Some(identity.principal_id.clone()));
            Ok(Some(identity))
        }
        Err(Error::NoEntry) => {
            cache_principal_id(None);
            Ok(None)
        }
        Err(error) => Err(error.to_string()),
    }
}

pub(crate) fn current_principal_id() -> Result<String, String> {
    if let Ok(guard) = principal_cache().read() {
        if let Some(cached) = guard.as_ref() {
            return Ok(cached.clone());
        }
    }
    read_device_identity_value()?
        .map(|identity| identity.principal_id)
        .ok_or_else(|| "设备身份尚未初始化".to_string())
}

#[tauri::command]
pub async fn device_identity_save(
    window: WebviewWindow,
    principal_id: String,
    access_token: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    validate(&principal_id, &access_token)?;
    let normalized_principal = principal_id.trim().to_string();
    let identity = DeviceIdentity {
        principal_id: normalized_principal.clone(),
        access_token: access_token.trim().to_string(),
    };
    let serialized = serde_json::to_string(&identity).map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        entry()?
            .set_password(&serialized)
            .map_err(|error| error.to_string())?;
        cache_principal_id(Some(normalized_principal));
        Ok(())
    })
    .await
    .map_err(|error| format!("保存设备身份任务失败: {error}"))?
}

#[tauri::command]
pub async fn device_identity_read() -> Result<Option<DeviceIdentity>, String> {
    tauri::async_runtime::spawn_blocking(read_device_identity_value)
        .await
        .map_err(|error| format!("读取设备身份任务失败: {error}"))?
}

#[tauri::command]
pub async fn device_identity_delete(window: WebviewWindow) -> Result<(), String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        match entry()?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => {
                cache_principal_id(None);
                Ok(())
            }
            Err(error) => Err(error.to_string()),
        }
    })
    .await
    .map_err(|error| format!("删除设备身份任务失败: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::DeviceIdentity;

    #[test]
    fn identity_uses_frontend_field_names() {
        let identity = DeviceIdentity {
            principal_id: "owner-a".to_string(),
            access_token: "token-a".to_string(),
        };

        let json = serde_json::to_value(&identity).unwrap();
        assert_eq!(json["principalId"], "owner-a");
        assert_eq!(json["accessToken"], "token-a");
    }
}
