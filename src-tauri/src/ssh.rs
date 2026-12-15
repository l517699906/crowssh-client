// CrowSSH · 桌面端直连 SSH 交互终端引擎
// 基于 russh 0.62 + Tokio TcpStream (TCP_NODELAY) + 有序输入队列 + OS Keychain 凭据直读
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use russh::client::{self, Handle};
use russh::keys::{decode_secret_key, ssh_key, PrivateKeyWithHashAlg};
use russh::{compression, ChannelMsg, Disconnect, Preferred};
use tauri::async_runtime::JoinHandle;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, State, WebviewWindow};
use tokio::net::TcpStream;
use tokio::sync::mpsc::{self, UnboundedSender};

use crate::device_identity::require_main_window;
use crate::ssh_secrets::{read_credentials_sync, SshCredentials};

type SessionId = String;

/// 前端传入的可选认证参数（仅当用户未持久化密码到 Keychain 时在内存态传入）
#[derive(serde::Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AuthArg {
    Password {
        password: String,
    },
    Key {
        #[serde(rename = "privateKey")]
        private_key: String,
        passphrase: Option<String>,
    },
}

impl From<SshCredentials> for AuthArg {
    fn from(value: SshCredentials) -> Self {
        match value {
            SshCredentials::Password { password } => AuthArg::Password { password },
            SshCredentials::Key {
                private_key,
                passphrase,
            } => AuthArg::Key {
                private_key,
                passphrase,
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct HostKeyChallenge {
    pub fingerprint: String,
    pub algorithm: String,
    pub changed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum SshConnectOutcome {
    Connected {
        #[serde(rename = "connectRttMs")]
        connect_rtt_ms: u64,
    },
    HostKeyChallenge {
        fingerprint: String,
        algorithm: String,
        changed: bool,
    },
    CredentialsUnavailable,
}

enum SessionCommand {
    Input(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

/// 单个本地直连 SSH 会话
struct SshSession {
    handle: Handle<ClientHandler>,
    command_tx: UnboundedSender<SessionCommand>,
    reader_task: JoinHandle<()>,
    writer_task: JoinHandle<()>,
}

#[derive(Clone, Default)]
pub struct AppState {
    sessions: Arc<Mutex<HashMap<SessionId, SshSession>>>,
}

struct ClientHandler {
    expected_fingerprint: Option<String>,
    rejection: Arc<Mutex<Option<HostKeyChallenge>>>,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &ssh_key::PublicKey,
    ) -> Result<bool, Self::Error> {
        let presented = server_public_key
            .fingerprint(ssh_key::HashAlg::Sha256)
            .to_string();
        let algorithm = server_public_key.algorithm().as_str().to_string();

        match verify_pinned_fingerprint(
            self.expected_fingerprint.as_deref(),
            &presented,
            &algorithm,
        ) {
            Ok(()) => Ok(true),
            Err(challenge) => {
                *self.rejection.lock().unwrap() = Some(challenge);
                Ok(false)
            }
        }
    }
}

fn normalize_fingerprint(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.trim_end_matches('=').to_string())
}

fn verify_pinned_fingerprint(
    expected: Option<&str>,
    presented: &str,
    algorithm: &str,
) -> Result<(), HostKeyChallenge> {
    let normalized_presented = normalize_fingerprint(Some(presented)).unwrap_or_default();
    match normalize_fingerprint(expected) {
        None => Err(HostKeyChallenge {
            fingerprint: presented.to_string(),
            algorithm: algorithm.to_string(),
            changed: false,
        }),
        Some(pinned) if pinned == normalized_presented => Ok(()),
        Some(_) => Err(HostKeyChallenge {
            fingerprint: presented.to_string(),
            algorithm: algorithm.to_string(),
            changed: true,
        }),
    }
}

fn client_config(keepalive_interval: u64, enable_compression: bool) -> client::Config {
    let preferred = if enable_compression {
        Preferred {
            compression: Cow::Owned(vec![
                compression::ZLIB_LEGACY,
                compression::ZLIB,
                compression::NONE,
            ]),
            ..Preferred::default()
        }
    } else {
        Preferred::default()
    };

    client::Config {
        preferred,
        inactivity_timeout: None,
        keepalive_interval: (keepalive_interval > 0).then(|| Duration::from_secs(keepalive_interval)),
        ..Default::default()
    }
}

async fn authenticate(
    handle: &mut Handle<ClientHandler>,
    username: String,
    auth: AuthArg,
) -> Result<(), String> {
    let authed = match auth {
        AuthArg::Password { password } => handle
            .authenticate_password(username, password)
            .await
            .map_err(|e| format!("认证出错: {e}"))?
            .success(),
        AuthArg::Key {
            private_key,
            passphrase,
        } => {
            let key = decode_secret_key(&private_key, passphrase.as_deref())
                .map_err(|e| format!("私钥解析失败: {e}"))?;
            let alg = handle
                .best_supported_rsa_hash()
                .await
                .ok()
                .flatten()
                .flatten();
            handle
                .authenticate_publickey(username, PrivateKeyWithHashAlg::new(Arc::new(key), alg))
                .await
                .map_err(|e| format!("认证出错: {e}"))?
                .success()
        }
    };

    if !authed {
        return Err("认证失败：用户名、密码或私钥不正确".into());
    }
    Ok(())
}

/// 建立桌面端直连 SSH 连接并开启交互式 shell
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn ssh_connect(
    window: WebviewWindow,
    state: State<'_, AppState>,
    app: AppHandle,
    session_id: String,
    connection_id: String,
    host: String,
    port: u16,
    username: String,
    auth: Option<AuthArg>,
    expected_fingerprint: Option<String>,
    cols: u16,
    rows: u16,
    connection_timeout: u64,
    keepalive_interval: u64,
    compression: bool,
    startup_command: Option<String>,
    on_output: Channel,
) -> Result<SshConnectOutcome, String> {
    require_main_window(&window)?;
    if session_id.trim().is_empty() || host.trim().is_empty() || username.trim().is_empty() {
        return Err("终端连接参数不完整".to_string());
    }

    let resolved_auth = match auth {
        Some(provided) => provided,
        None => {
            let cid = connection_id.clone();
            match tauri::async_runtime::spawn_blocking(move || read_credentials_sync(&cid))
                .await
                .map_err(|e| format!("读取本地 SSH 凭据失败: {e}"))??
            {
                Some(stored) => stored.into(),
                None => return Ok(SshConnectOutcome::CredentialsUnavailable),
            }
        }
    };

    let timeout_duration = Duration::from_secs(connection_timeout.max(1));
    let connect_started = Instant::now();
    let stream = tokio::time::timeout(
        timeout_duration,
        TcpStream::connect((host.trim(), port)),
    )
    .await
    .map_err(|_| format!("连接超时（{} 秒）", connection_timeout.max(1)))?
    .map_err(|e| format!("连接失败: {e}"))?;
    let connect_rtt_ms = connect_started.elapsed().as_millis() as u64;
    let _ = stream.set_nodelay(true);

    let rejection = Arc::new(Mutex::new(None));
    let handler = ClientHandler {
        expected_fingerprint,
        rejection: rejection.clone(),
    };
    let config = Arc::new(client_config(keepalive_interval, compression));

    let mut handle: Handle<ClientHandler> = match tokio::time::timeout(
        timeout_duration,
        client::connect_stream(config, stream, handler),
    )
    .await
    {
        Ok(Ok(handle)) => handle,
        Ok(Err(err)) => {
            if let Some(challenge) = rejection.lock().unwrap().take() {
                return Ok(SshConnectOutcome::HostKeyChallenge {
                    fingerprint: challenge.fingerprint,
                    algorithm: challenge.algorithm,
                    changed: challenge.changed,
                });
            }
            return Err(format!("SSH 握手失败: {err}"));
        }
        Err(_) => return Err(format!("SSH 握手超时（{} 秒）", connection_timeout.max(1))),
    };

    authenticate(&mut handle, username, resolved_auth).await?;

    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("打开通道失败: {e}"))?;
    channel
        .request_pty(false, "xterm-256color", cols as u32, rows as u32, 0, 0, &[])
        .await
        .map_err(|e| format!("请求 PTY 失败: {e}"))?;
    channel
        .request_shell(true)
        .await
        .map_err(|e| format!("请求 shell 失败: {e}"))?;

    if let Some(command) = startup_command.filter(|cmd| !cmd.trim().is_empty()) {
        channel
            .data(format!("{}\n", command.trim()).as_bytes())
            .await
            .map_err(|e| format!("发送启动命令失败: {e}"))?;
    }

    let (mut read_half, write_half) = channel.split();
    let (command_tx, mut command_rx) = mpsc::unbounded_channel::<SessionCommand>();

    let writer_task = tauri::async_runtime::spawn(async move {
        let mut pending: Option<SessionCommand> = None;
        while let Some(cmd) = match pending.take() {
            Some(next) => Some(next),
            None => command_rx.recv().await,
        } {
            match cmd {
                SessionCommand::Input(mut bytes) => {
                    while let Ok(next) = command_rx.try_recv() {
                        match next {
                            SessionCommand::Input(more) => bytes.extend_from_slice(&more),
                            other => {
                                pending = Some(other);
                                break;
                            }
                        }
                    }
                    if write_half.data(&bytes[..]).await.is_err() {
                        break;
                    }
                }
                SessionCommand::Resize { cols, rows } => {
                    if write_half.window_change(cols, rows, 0, 0).await.is_err() {
                        break;
                    }
                }
                SessionCommand::Close => {
                    let _ = write_half.eof().await;
                    break;
                }
            }
        }
    });

    let sessions = state.sessions.clone();
    let sid = session_id.clone();
    let reader_task = tauri::async_runtime::spawn(async move {
        while let Some(msg) = read_half.wait().await {
            match msg {
                ChannelMsg::Data { ref data } => {
                    let _ = on_output.send(InvokeResponseBody::Raw(data.to_vec()));
                }
                ChannelMsg::ExtendedData { ref data, .. } => {
                    let _ = on_output.send(InvokeResponseBody::Raw(data.to_vec()));
                }
                ChannelMsg::Eof | ChannelMsg::Close | ChannelMsg::ExitStatus { .. } => break,
                _ => {}
            }
        }
        if let Some(removed) = sessions.lock().unwrap().remove(&sid) {
            let _ = removed.command_tx.send(SessionCommand::Close);
            removed.writer_task.abort();
            let _ = app.emit(&format!("ssh://closed/{sid}"), ());
        }
    });

    let previous = state.sessions.lock().unwrap().insert(
        session_id,
        SshSession {
            handle,
            command_tx,
            reader_task,
            writer_task,
        },
    );
    if let Some(old) = previous {
        let _ = old.command_tx.send(SessionCommand::Close);
        old.reader_task.abort();
        old.writer_task.abort();
        let _ = old
            .handle
            .disconnect(Disconnect::ByApplication, "replaced", "en")
            .await;
    }

    Ok(SshConnectOutcome::Connected { connect_rtt_ms })
}

/// 写入终端输入（同步入队，按序发往 SSH channel）
#[tauri::command]
pub fn ssh_send_input(
    window: WebviewWindow,
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    let tx = {
        let map = state.sessions.lock().unwrap();
        map.get(&session_id).map(|s| s.command_tx.clone())
    }
    .ok_or("会话不存在")?;
    tx.send(SessionCommand::Input(data.into_bytes()))
        .map_err(|_| "写入失败：终端输出通道已关闭".to_string())
}

/// 同步终端窗口尺寸
#[tauri::command]
pub fn ssh_resize(
    window: WebviewWindow,
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    require_main_window(&window)?;
    let tx = {
        let map = state.sessions.lock().unwrap();
        map.get(&session_id).map(|s| s.command_tx.clone())
    }
    .ok_or("会话不存在")?;
    tx.send(SessionCommand::Resize {
        cols: cols as u32,
        rows: rows as u32,
    })
    .map_err(|_| "调整尺寸失败：终端通道已关闭".to_string())
}

/// 主动断开（幂等）
#[tauri::command]
pub async fn ssh_disconnect(
    window: WebviewWindow,
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    let session = state.sessions.lock().unwrap().remove(&session_id);
    if let Some(s) = session {
        let _ = s.command_tx.send(SessionCommand::Close);
        s.reader_task.abort();
        s.writer_task.abort();
        let _ = s
            .handle
            .disconnect(Disconnect::ByApplication, "", "en")
            .await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{normalize_fingerprint, verify_pinned_fingerprint, HostKeyChallenge};

    #[test]
    fn host_key_pinning_handles_first_use_match_and_mismatch() {
        assert_eq!(normalize_fingerprint(Some("  SHA256:abc== ")), Some("SHA256:abc".into()));
        assert_eq!(normalize_fingerprint(Some("   ")), None);

        let untrusted = verify_pinned_fingerprint(None, "SHA256:abc", "ssh-ed25519").unwrap_err();
        assert_eq!(
            untrusted,
            HostKeyChallenge {
                fingerprint: "SHA256:abc".to_string(),
                algorithm: "ssh-ed25519".to_string(),
                changed: false,
            }
        );

        assert!(verify_pinned_fingerprint(Some("SHA256:abc="), "SHA256:abc", "ssh-ed25519").is_ok());

        let changed =
            verify_pinned_fingerprint(Some("SHA256:old"), "SHA256:new", "ssh-ed25519").unwrap_err();
        assert_eq!(
            changed,
            HostKeyChallenge {
                fingerprint: "SHA256:new".to_string(),
                algorithm: "ssh-ed25519".to_string(),
                changed: true,
            }
        );
    }
}
