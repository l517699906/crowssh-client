use crate::device_identity::{self, require_main_window};
use keyring::{Entry, Error};
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

const SERVICE: &str = "com.crowssh.ssh.v2";

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SshCredentials {
    Password { password: String },
    Key {
        #[serde(rename = "privateKey")]
        private_key: String,
        passphrase: Option<String>,
    },
}

fn entry(connection_id: &str) -> Result<Entry, String> {
    let account = credential_account(&device_identity::current_principal_id()?, connection_id)?;
    Entry::new(SERVICE, &account).map_err(|error| error.to_string())
}

fn credential_account(principal_id: &str, connection_id: &str) -> Result<String, String> {
    if principal_id.trim().is_empty() {
        return Err("设备身份标识不能为空".to_string());
    }
    if connection_id.trim().is_empty() {
        return Err("服务器标识不能为空".to_string());
    }
    Ok(format!("{}:{}", principal_id.trim(), connection_id.trim()))
}

fn validate_credentials(credentials: &SshCredentials) -> Result<(), String> {
    match credentials {
        SshCredentials::Password { password } if password.is_empty() => {
            Err("服务器密码不能为空".to_string())
        }
        SshCredentials::Key { private_key, .. } if private_key.trim().is_empty() => {
            Err("服务器私钥不能为空".to_string())
        }
        _ => Ok(()),
    }
}

#[tauri::command]
pub async fn ssh_credentials_save(
    window: WebviewWindow,
    connection_id: String,
    credentials: SshCredentials,
) -> Result<(), String> {
    require_main_window(&window)?;
    validate_credentials(&credentials)?;
    let serialized = serde_json::to_string(&credentials).map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        entry(&connection_id)?
            .set_password(&serialized)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("保存服务器凭据任务失败: {error}"))?
}

pub(crate) fn read_credentials_sync(connection_id: &str) -> Result<Option<SshCredentials>, String> {
    match entry(connection_id)?.get_password() {
        Ok(serialized) => serde_json::from_str(&serialized)
            .map(Some)
            .map_err(|error| error.to_string()),
        Err(Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub async fn ssh_credentials_read(
    window: WebviewWindow,
    connection_id: String,
) -> Result<Option<SshCredentials>, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || read_credentials_sync(&connection_id))
        .await
        .map_err(|error| format!("读取服务器凭据任务失败: {error}"))?
}

#[tauri::command]
pub async fn ssh_credentials_delete(
    window: WebviewWindow,
    connection_id: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || match entry(&connection_id)?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    })
    .await
    .map_err(|error| format!("删除服务器凭据任务失败: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::{credential_account, SshCredentials};

    #[test]
    fn key_credentials_use_frontend_field_names() {
        let credentials = SshCredentials::Key {
            private_key: "private-key".to_string(),
            passphrase: Some("passphrase".to_string()),
        };

        let json = serde_json::to_value(&credentials).unwrap();
        assert_eq!(json["type"], "key");
        assert_eq!(json["privateKey"], "private-key");
        assert_eq!(json["passphrase"], "passphrase");
        assert!(serde_json::from_value::<SshCredentials>(json).is_ok());
    }

    #[test]
    fn credential_account_is_scoped_by_device_identity() {
        assert_eq!(
            credential_account("owner-a", "connection-1").unwrap(),
            "owner-a:connection-1"
        );
        assert_ne!(
            credential_account("owner-a", "connection-1").unwrap(),
            credential_account("owner-b", "connection-1").unwrap()
        );
    }
}
