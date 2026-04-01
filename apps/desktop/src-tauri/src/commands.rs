use crate::{
    menu,
    state::{
        file_name_from_path, validate_markdown_path, AppState, DocumentSnapshot,
        ExternalChangeSnapshot,
    },
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::mpsc,
    thread,
    time::Duration,
};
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
pub struct ListDirectoryEntriesPayload {
    pub path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenExternalLinkPayload {
    pub url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadImageDataUrlPayload {
    pub path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncWindowStatePayload {
    pub has_document: bool,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DirectoryEntryKind {
    Directory,
    File,
}

#[derive(Clone, Serialize)]
pub struct DirectoryEntrySnapshot {
    pub path: String,
    pub name: String,
    pub kind: DirectoryEntryKind,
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
pub fn list_directory_entries(
    payload: ListDirectoryEntriesPayload,
) -> Result<Vec<DirectoryEntrySnapshot>, String> {
    let directory_path = normalize_existing_directory_path(payload.path)?;
    read_directory_entries(&directory_path)
}

#[tauri::command]
pub fn open_external_link(payload: OpenExternalLinkPayload) -> Result<(), String> {
    let trimmed_url = payload.url.trim();
    if trimmed_url.is_empty() {
        return Err("A URL is required.".to_string());
    }

    let parsed_url = url::Url::parse(trimmed_url)
        .map_err(|error| format!("Invalid URL {}: {}", trimmed_url, error))?;

    if !matches!(parsed_url.scheme(), "http" | "https" | "mailto") {
        return Err(format!("Unsupported URL scheme: {}", parsed_url.scheme()));
    }

    open_url(trimmed_url)
}

#[tauri::command]
pub fn load_image_data_url(payload: LoadImageDataUrlPayload) -> Result<String, String> {
    let image_path = normalize_existing_file_path(payload.path)?;
    let mime_type = image_mime_type(&image_path)
        .ok_or_else(|| format!("Unsupported image type: {}", image_path.display()))?;

    let bytes = fs::read(&image_path)
        .map_err(|error| format!("Failed to read image {}: {}", image_path.display(), error))?;

    Ok(format!(
        "data:{};base64,{}",
        mime_type,
        BASE64.encode(bytes)
    ))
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

fn normalize_existing_file_path(raw_path: String) -> Result<PathBuf, String> {
    let trimmed_path = raw_path.trim();
    if trimmed_path.is_empty() {
        return Err("A file path is required.".to_string());
    }

    let path = PathBuf::from(trimmed_path);
    if !path.exists() || !path.is_file() {
        return Err(format!("File does not exist: {}", path.display()));
    }

    Ok(path)
}

fn open_url(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg(url);
        command
    };

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("cmd");
        command.args(["/C", "start", "", url]);
        command
    };

    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(url);
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Failed to open {}: {}", url, error))
}

fn image_mime_type(path: &Path) -> Option<&'static str> {
    path.extension()
        .and_then(|value| value.to_str())
        .map(|value| match value.to_ascii_lowercase().as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "bmp" => "image/bmp",
            "svg" => "image/svg+xml",
            _ => "",
        })
        .and_then(|value| if value.is_empty() { None } else { Some(value) })
}

fn normalize_existing_directory_path(raw_path: String) -> Result<PathBuf, String> {
    let trimmed_path = raw_path.trim();
    if trimmed_path.is_empty() {
        return Err("A directory path is required.".to_string());
    }

    let path = PathBuf::from(trimmed_path);
    if !path.exists() || !path.is_dir() {
        return Err(format!("Directory does not exist: {}", path.display()));
    }

    Ok(path)
}

fn read_directory_entries(path: &Path) -> Result<Vec<DirectoryEntrySnapshot>, String> {
    let mut entries = Vec::new();
    let reader = fs::read_dir(path)
        .map_err(|error| format!("Failed to read directory {}: {}", path.display(), error))?;

    for entry in reader {
        let entry = entry.map_err(|error| {
            format!(
                "Failed to inspect a directory entry in {}: {}",
                path.display(),
                error
            )
        })?;
        let entry_path = entry.path();
        let Some(name) = file_name_from_path(&entry_path) else {
            continue;
        };

        if is_hidden_name(&name) {
            continue;
        }

        if entry_path.is_dir() {
            entries.push(DirectoryEntrySnapshot {
                path: entry_path.display().to_string(),
                name,
                kind: DirectoryEntryKind::Directory,
            });
            continue;
        }

        if is_supported_markdown_path(&entry_path) {
            entries.push(DirectoryEntrySnapshot {
                path: entry_path.display().to_string(),
                name,
                kind: DirectoryEntryKind::File,
            });
        }
    }

    entries.sort_by(|left, right| {
        directory_kind_rank(left.kind)
            .cmp(&directory_kind_rank(right.kind))
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });

    Ok(entries)
}

fn directory_kind_rank(kind: DirectoryEntryKind) -> u8 {
    match kind {
        DirectoryEntryKind::Directory => 0,
        DirectoryEntryKind::File => 1,
    }
}

fn is_hidden_name(name: &str) -> bool {
    name.starts_with('.')
}

fn is_supported_markdown_path(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .map(|value| {
            matches!(
                value.to_ascii_lowercase().as_str(),
                "md" | "markdown" | "mdown" | "mkd"
            )
        })
        .unwrap_or(false)
}
