use std::error::Error;
use tauri::{App, Manager};

pub fn setup(app: &mut App) -> Result<(), Box<dyn Error>> {
    if let Some(window) = app.get_webview_window("main") {
        window.set_title("zoymd")?;
    }

    Ok(())
}
