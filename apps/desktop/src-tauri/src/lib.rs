mod bootstrap;
mod commands;
mod logging;
mod menu;
mod state;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    logging::init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .menu(menu::build)
        .on_menu_event(menu::handle_event)
        .manage(state::AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::sync_window_state,
            commands::exit_application,
            commands::get_external_change_state,
            commands::get_document_state,
            commands::open_document,
            commands::list_directory_entries,
            commands::open_external_link,
            commands::load_image_data_url,
            commands::save_document,
            commands::start_change_monitor,
            commands::stop_change_monitor,
            commands::reload_from_disk,
            commands::ignore_external_change
        ])
        .setup(bootstrap::setup)
        .run(tauri::generate_context!())
        .expect("error while running zoymd application");
}
