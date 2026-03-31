use crate::{
    menu,
    state::{
        file_name_from_path, validate_markdown_path, AppState, DocumentSnapshot,
        ExternalChangeSnapshot,
    },
};
use serde::Deserialize;
use std::{fs, path::PathBuf, sync::mpsc, thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenDocumentPayload {
    pub path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentPayload {
    pub path: String,
    pub content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartChangeMonitorPayload {
    pub path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncWindowStatePayload {
    pub has_document: bool,
}

#[tauri::command]
pub fn sync_window_state(
    app_handle: AppHandle,
    payload: SyncWindowStatePayload,
) -> Result<(), String> {
    menu::sync_enabled_states(&app_handle, payload.has_document)
        .map_err(|error| format!("Failed to sync window state: {}", error))
}

#[tauri::command]
pub fn exit_application(app_handle: AppHandle) {
    app_handle.exit(0);
}

#[tauri::command]
pub fn get_external_change_state(state: State<'_, AppState>) -> ExternalChangeSnapshot {
    state.external_change_snapshot()
}

#[tauri::command]
pub fn get_document_state(state: State<'_, AppState>) -> DocumentSnapshot {
    state.document_snapshot()
}

#[tauri::command]
pub fn open_document(
    payload: OpenDocumentPayload,
    state: State<'_, AppState>,
) -> Result<DocumentSnapshot, String> {
    state.open_document_from_path(payload.path)
}

#[tauri::command]
pub fn save_document(
    payload: SaveDocumentPayload,
    state: State<'_, AppState>,
) -> Result<DocumentSnapshot, String> {
    state.save_document_to_path(payload.path, payload.content)
}

#[tauri::command]
pub fn start_change_monitor(
    app_handle: AppHandle,
    payload: StartChangeMonitorPayload,
    state: State<'_, AppState>,
) -> Result<ExternalChangeSnapshot, String> {
    let trimmed_path = payload.path.trim().to_string();
    if trimmed_path.is_empty() {
        return Err("A file path is required to start monitoring.".to_string());
    }
    validate_markdown_path(&trimmed_path)?;

    let path_buf = PathBuf::from(&trimmed_path);
    if !path_buf.exists() || !path_buf.is_file() {
        return Err(format!(
            "Cannot monitor a missing file: {}",
            path_buf.display()
        ));
    }

    let mut last_modified = fs::metadata(&path_buf)
        .and_then(|metadata| metadata.modified())
        .map_err(|error| format!("Failed to inspect {}: {}", path_buf.display(), error))?;

    let file_label = file_name_from_path(&path_buf).unwrap_or_else(|| trimmed_path.clone());
    let watched_path = trimmed_path.clone();
    let (stop_tx, stop_rx) = mpsc::channel();

    state.replace_change_monitor(watched_path, stop_tx);

    thread::spawn(move || loop {
        match stop_rx.recv_timeout(Duration::from_millis(900)) {
            Ok(_) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }

        let current_modified =
            match fs::metadata(&path_buf).and_then(|metadata| metadata.modified()) {
                Ok(value) => value,
                Err(_) => continue,
            };

        if current_modified == last_modified {
            continue;
        }

        last_modified = current_modified;

        let state = app_handle.state::<AppState>();
        if state.has_pending_external_change() {
            continue;
        }

        let snapshot = state.mark_external_change(Some(file_label.clone()));
        let _ = app_handle.emit("external-change-detected", snapshot);
    });

    Ok(state.external_change_snapshot())
}

#[tauri::command]
pub fn stop_change_monitor(state: State<'_, AppState>) -> ExternalChangeSnapshot {
    state.stop_change_monitor();
    state.external_change_snapshot()
}

#[tauri::command]
pub fn reload_from_disk(state: State<'_, AppState>) -> Result<DocumentSnapshot, String> {
    state.reload_document_from_disk()
}

#[tauri::command]
pub fn ignore_external_change(state: State<'_, AppState>) -> ExternalChangeSnapshot {
    state.ignore_external_change()
}
