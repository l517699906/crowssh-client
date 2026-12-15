mod ai_secrets;
mod device_identity;
mod ssh;
mod ssh_secrets;

#[tauri::command]
fn restart_app(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<(), String> {
    device_identity::require_main_window(&window)?;
    app.restart();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ssh::AppState::default())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ai_secrets::ai_secret_save,
            ai_secrets::ai_secret_status,
            ai_secrets::ai_secret_read_for_request,
            ai_secrets::ai_secret_delete,
            device_identity::device_identity_save,
            device_identity::device_identity_read,
            device_identity::device_identity_delete,
            ssh_secrets::ssh_credentials_save,
            ssh_secrets::ssh_credentials_read,
            ssh_secrets::ssh_credentials_delete,
            ssh::ssh_connect,
            ssh::ssh_send_input,
            ssh::ssh_resize,
            ssh::ssh_disconnect,
            restart_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
