use serde::Serialize;
use std::{
    fs,
    path::Path,
    sync::{mpsc, Mutex},
};

const IDLE_EXTERNAL_CHANGE_MESSAGE: &str = "No external modification detected.";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ExternalChangeDecision {
    Reload,
    Ignore,
}

#[derive(Clone, Serialize)]
pub struct ExternalChangeSnapshot {
    pub has_pending_change: bool,
    pub file_label: Option<String>,
    pub message: String,
}

#[derive(Clone, Serialize)]
pub struct DocumentSnapshot {
    pub path: Option<String>,
    pub file_name: Option<String>,
    pub content: String,
    pub is_dirty: bool,
}

#[derive(Default)]
struct ExternalChangeState {
    has_pending_change: bool,
    file_label: Option<String>,
    message: String,
}

#[derive(Default)]
struct DocumentState {
    path: Option<String>,
    file_name: Option<String>,
    content: String,
    is_dirty: bool,
}

#[derive(Default)]
struct ChangeMonitorState {
    watched_path: Option<String>,
    stop_signal: Option<mpsc::Sender<()>>,
}

fn external_snapshot_from_state(state: &ExternalChangeState) -> ExternalChangeSnapshot {
    ExternalChangeSnapshot {
        has_pending_change: state.has_pending_change,
        file_label: state.file_label.clone(),
        message: state.message.clone(),
    }
}

fn reset_external_change_state(state: &mut ExternalChangeState) {
    state.has_pending_change = false;
    state.file_label = None;
    state.message = IDLE_EXTERNAL_CHANGE_MESSAGE.to_string();
}

pub struct AppState {
    external_change: Mutex<ExternalChangeState>,
    document: Mutex<DocumentState>,
    change_monitor: Mutex<ChangeMonitorState>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            external_change: Mutex::new(ExternalChangeState {
                has_pending_change: false,
                file_label: None,
                message: IDLE_EXTERNAL_CHANGE_MESSAGE.to_string(),
            }),
            document: Mutex::new(DocumentState {
                path: None,
                file_name: None,
                content: String::new(),
                is_dirty: false,
            }),
            change_monitor: Mutex::new(ChangeMonitorState::default()),
        }
    }
}

impl AppState {
    pub fn current_document_path(&self) -> Option<String> {
        self.document
            .lock()
            .expect("document state poisoned")
            .path
            .clone()
    }

    pub fn current_document_label(&self) -> String {
        let state = self.document.lock().expect("document state poisoned");
        state
            .file_name
            .clone()
            .or_else(|| state.path.clone())
            .unwrap_or_else(|| "current document".to_string())
    }

    pub fn external_change_snapshot(&self) -> ExternalChangeSnapshot {
        let state = self
            .external_change
            .lock()
            .expect("external change state poisoned");

        external_snapshot_from_state(&state)
    }

    pub fn document_snapshot(&self) -> DocumentSnapshot {
        let state = self.document.lock().expect("document state poisoned");

        DocumentSnapshot {
            path: state.path.clone(),
            file_name: state.file_name.clone(),
            content: state.content.clone(),
            is_dirty: state.is_dirty,
        }
    }

    pub fn open_document_from_path(&self, raw_path: String) -> Result<DocumentSnapshot, String> {
        let normalized_path = normalize_path(raw_path)?;
        validate_markdown_path(&normalized_path)?;

        let path = Path::new(&normalized_path);
        if !path.exists() || !path.is_file() {
            return Err(format!("File does not exist: {}", normalized_path));
        }

        let content = fs::read_to_string(path)
            .map_err(|error| format!("Failed to read {}: {}", normalized_path, error))?;

        let file_name = file_name_from_path(path);
        let snapshot = self.set_document_state(Some(normalized_path), file_name, content, false);
        self.clear_external_change_notice();
        Ok(snapshot)
    }

    pub fn save_document_to_path(
        &self,
        raw_path: String,
        content: String,
    ) -> Result<DocumentSnapshot, String> {
        let normalized_path = normalize_path(raw_path)?;
        validate_markdown_path(&normalized_path)?;

        let path = Path::new(&normalized_path);
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                return Err(format!(
                    "Parent directory does not exist: {}",
                    parent.display()
                ));
            }
        }

        fs::write(path, &content)
            .map_err(|error| format!("Failed to save {}: {}", normalized_path, error))?;

        let file_name = file_name_from_path(path);
        let snapshot = self.set_document_state(Some(normalized_path), file_name, content, false);
        self.clear_external_change_notice();
        Ok(snapshot)
    }

    pub fn mark_external_change(&self, file_label: Option<String>) -> ExternalChangeSnapshot {
        let display_name = file_label.unwrap_or_else(|| self.current_document_label());

        let mut state = self
            .external_change
            .lock()
            .expect("external change state poisoned");

        state.has_pending_change = true;
        state.file_label = Some(display_name.clone());
        state.message = format!(
            "{} was modified outside zoymd. Choose Reload or Ignore.",
            display_name
        );

        external_snapshot_from_state(&state)
    }

    pub fn reload_document_from_disk(&self) -> Result<DocumentSnapshot, String> {
        let current_path = self
            .current_document_path()
            .ok_or_else(|| "No document is currently open.".to_string())?;

        let path = Path::new(&current_path);
        let content = fs::read_to_string(path)
            .map_err(|error| format!("Failed to reload {}: {}", current_path, error))?;
        let file_name = file_name_from_path(path);
        let snapshot = self.set_document_state(Some(current_path), file_name, content, false);
        self.set_external_decision(ExternalChangeDecision::Reload);
        Ok(snapshot)
    }

    pub fn ignore_external_change(&self) -> ExternalChangeSnapshot {
        self.set_external_decision(ExternalChangeDecision::Ignore)
    }

    pub fn has_pending_external_change(&self) -> bool {
        self.external_change
            .lock()
            .expect("external change state poisoned")
            .has_pending_change
    }

    pub fn replace_change_monitor(&self, watched_path: String, stop_signal: mpsc::Sender<()>) {
        self.stop_change_monitor();
        let mut state = self
            .change_monitor
            .lock()
            .expect("change monitor state poisoned");
        state.watched_path = Some(watched_path);
        state.stop_signal = Some(stop_signal);
    }

    pub fn stop_change_monitor(&self) {
        let stop_signal = {
            let mut state = self
                .change_monitor
                .lock()
                .expect("change monitor state poisoned");
            state.watched_path = None;
            state.stop_signal.take()
        };

        if let Some(signal) = stop_signal {
            let _ = signal.send(());
        }
    }

    fn set_document_state(
        &self,
        path: Option<String>,
        file_name: Option<String>,
        content: String,
        is_dirty: bool,
    ) -> DocumentSnapshot {
        let mut state = self.document.lock().expect("document state poisoned");

        state.path = path;
        state.file_name = file_name;
        state.content = content;
        state.is_dirty = is_dirty;

        DocumentSnapshot {
            path: state.path.clone(),
            file_name: state.file_name.clone(),
            content: state.content.clone(),
            is_dirty: state.is_dirty,
        }
    }

    fn clear_external_change_notice(&self) {
        let mut state = self
            .external_change
            .lock()
            .expect("external change state poisoned");

        reset_external_change_state(&mut state);
    }

    fn set_external_decision(&self, decision: ExternalChangeDecision) -> ExternalChangeSnapshot {
        let document_label = self.current_document_label();
        let mut state = self
            .external_change
            .lock()
            .expect("external change state poisoned");

        state.has_pending_change = false;
        state.message = match decision {
            ExternalChangeDecision::Reload => {
                format!(
                    "Reloaded {} from disk after external modification.",
                    document_label
                )
            }
            ExternalChangeDecision::Ignore => {
                format!("Ignored the external modification for {}.", document_label)
            }
        };

        external_snapshot_from_state(&state)
    }
}

fn normalize_path(raw_path: String) -> Result<String, String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("A file path is required.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_markdown_path(path: &str) -> Result<(), String> {
    let extension = Path::new(path)
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .ok_or_else(|| "zoymd currently requires a Markdown file extension.".to_string())?;

    if matches!(extension.as_str(), "md" | "markdown" | "mdown" | "mkd") {
        return Ok(());
    }

    Err(format!(
        "Unsupported file extension .{}; use a Markdown file such as .md or .markdown.",
        extension
    ))
}

pub fn file_name_from_path(path: &Path) -> Option<String> {
    path.file_name()
        .and_then(|value| value.to_str())
        .map(|value| value.to_string())
}

#[cfg(test)]
mod tests {
    use super::{validate_markdown_path, AppState};
    use std::{
        env, fs,
        path::PathBuf,
        process,
        time::{SystemTime, UNIX_EPOCH},
    };

    #[test]
    fn accepts_common_markdown_extensions() {
        for path in ["note.md", "note.markdown", "note.mdown", "note.mkd"] {
            assert!(
                validate_markdown_path(path).is_ok(),
                "expected {path} to be valid"
            );
        }
    }

    #[test]
    fn rejects_non_markdown_extension() {
        let error = validate_markdown_path("note.txt").expect_err("expected extension rejection");
        assert!(error.contains("Unsupported file extension"));
    }

    #[test]
    fn reload_flow_replaces_content_and_records_reload_decision() {
        let file_path = temp_markdown_path("reload-flow");
        fs::write(&file_path, "# first\n").expect("failed to write initial markdown file");

        let state = AppState::default();
        let open_snapshot = state
            .open_document_from_path(file_path.display().to_string())
            .expect("expected open to succeed");
        assert_eq!(open_snapshot.content, "# first\n");
        assert!(!open_snapshot.is_dirty);

        fs::write(&file_path, "# second\n").expect("failed to write external markdown change");
        let pending = state.mark_external_change(Some("reload-flow.md".to_string()));
        assert!(pending.has_pending_change);

        let reloaded = state
            .reload_document_from_disk()
            .expect("expected reload to succeed");
        assert_eq!(reloaded.content, "# second\n");

        let external_snapshot = state.external_change_snapshot();
        assert!(!external_snapshot.has_pending_change);
        assert!(external_snapshot.message.contains("Reloaded"));

        cleanup_temp_file(&file_path);
    }

    #[test]
    fn ignore_flow_clears_pending_change_and_records_decision() {
        let state = AppState::default();
        state.mark_external_change(Some("draft.md".to_string()));

        let snapshot = state.ignore_external_change();
        assert!(!snapshot.has_pending_change);
        assert!(snapshot.message.contains("Ignored"));
    }

    fn temp_markdown_path(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system time should be after UNIX_EPOCH")
            .as_nanos();
        env::temp_dir().join(format!("zoymd-{label}-{}-{unique}.md", process::id()))
    }

    fn cleanup_temp_file(path: &PathBuf) {
        if path.exists() {
            fs::remove_file(path).expect("failed to remove temporary markdown file");
        }
    }
}
