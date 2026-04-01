use serde::Serialize;
use tauri::{
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Manager, Runtime,
};

const FILE_MENU_LABEL: &str = "File";
const APP_MENU_EVENT: &str = "app-menu-action";
const MENU_OPEN_ID: &str = "file.open";
const MENU_SAVE_ID: &str = "file.save";
const MENU_SAVE_AS_ID: &str = "file.save_as";
const MENU_EXPORT_PDF_ID: &str = "file.export_pdf";
const MENU_RELOAD_FROM_DISK_ID: &str = "file.reload_from_disk";
const MENU_CLOSE_WINDOW_ID: &str = "file.close_window";
const ACTION_OPEN: &str = "open";
const ACTION_SAVE: &str = "save";
const ACTION_SAVE_AS: &str = "save_as";
const ACTION_EXPORT_PDF: &str = "export_pdf";
const ACTION_RELOAD_FROM_DISK: &str = "reload_from_disk";

#[derive(Clone, Copy)]
struct MenuItemSpec {
    id: &'static str,
    label: &'static str,
    accelerator: &'static str,
}

#[derive(Clone, Serialize)]
struct MenuActionPayload {
    action: &'static str,
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let open = build_item(
        app,
        MenuItemSpec {
            id: MENU_OPEN_ID,
            label: "Open...",
            accelerator: "CmdOrCtrl+O",
        },
    )?;
    let save = build_item(
        app,
        MenuItemSpec {
            id: MENU_SAVE_ID,
            label: "Save",
            accelerator: "CmdOrCtrl+S",
        },
    )?;
    let save_as = build_item(
        app,
        MenuItemSpec {
            id: MENU_SAVE_AS_ID,
            label: "Save As...",
            accelerator: "CmdOrCtrl+Shift+S",
        },
    )?;
    let export_pdf = build_item(
        app,
        MenuItemSpec {
            id: MENU_EXPORT_PDF_ID,
            label: "Export PDF...",
            accelerator: "CmdOrCtrl+P",
        },
    )?;
    let reload_from_disk = build_item(
        app,
        MenuItemSpec {
            id: MENU_RELOAD_FROM_DISK_ID,
            label: "Reload From Disk",
            accelerator: "CmdOrCtrl+Shift+R",
        },
    )?;
    let close_window = build_item(
        app,
        MenuItemSpec {
            id: MENU_CLOSE_WINDOW_ID,
            label: "Quit zoymd",
            accelerator: "CmdOrCtrl+Q",
        },
    )?;
    let separator = PredefinedMenuItem::separator(app)?;

    let file = Submenu::with_items(
        app,
        FILE_MENU_LABEL,
        true,
        &[
            &open,
            &save,
            &save_as,
            &export_pdf,
            &reload_from_disk,
            &separator,
            &close_window,
        ],
    )?;

    Menu::with_items(app, &[&file])
}

pub fn handle_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let menu_id = event.id().as_ref();
    if menu_id == MENU_CLOSE_WINDOW_ID {
        close_main_window(app);
        return;
    }

    if let Some(action) = menu_action(menu_id) {
        emit_menu_action(app, action);
    }
}

pub fn sync_enabled_states<R: Runtime>(
    app: &AppHandle<R>,
    has_document: bool,
) -> tauri::Result<()> {
    let Some(menu) = app.menu() else {
        return Ok(());
    };

    set_menu_item_enabled(&menu, MENU_SAVE_ID, has_document)?;
    set_menu_item_enabled(&menu, MENU_EXPORT_PDF_ID, has_document)?;
    set_menu_item_enabled(&menu, MENU_RELOAD_FROM_DISK_ID, has_document)?;
    Ok(())
}

fn build_item<R: Runtime>(app: &AppHandle<R>, spec: MenuItemSpec) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(app, spec.id, spec.label, true, Some(spec.accelerator))
}

fn close_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.close();
    }
}

fn menu_action(menu_id: &str) -> Option<&'static str> {
    match menu_id {
        MENU_OPEN_ID => Some(ACTION_OPEN),
        MENU_SAVE_ID => Some(ACTION_SAVE),
        MENU_SAVE_AS_ID => Some(ACTION_SAVE_AS),
        MENU_EXPORT_PDF_ID => Some(ACTION_EXPORT_PDF),
        MENU_RELOAD_FROM_DISK_ID => Some(ACTION_RELOAD_FROM_DISK),
        _ => None,
    }
}

fn emit_menu_action<R: Runtime>(app: &AppHandle<R>, action: &'static str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit(APP_MENU_EVENT, MenuActionPayload { action });
    }
}

fn set_menu_item_enabled<R: Runtime>(menu: &Menu<R>, id: &str, enabled: bool) -> tauri::Result<()> {
    for item in menu.items()? {
        if item.id().as_ref() == id {
            if let Some(menu_item) = item.as_menuitem() {
                menu_item.set_enabled(enabled)?;
            }
            return Ok(());
        }

        if let Some(submenu) = item.as_submenu() {
            set_submenu_item_enabled(submenu, id, enabled)?;
        }
    }

    Ok(())
}

fn set_submenu_item_enabled<R: Runtime>(
    submenu: &Submenu<R>,
    id: &str,
    enabled: bool,
) -> tauri::Result<()> {
    for item in submenu.items()? {
        if item.id().as_ref() == id {
            if let Some(menu_item) = item.as_menuitem() {
                menu_item.set_enabled(enabled)?;
            }
            return Ok(());
        }

        if let Some(child_submenu) = item.as_submenu() {
            set_submenu_item_enabled(child_submenu, id, enabled)?;
        }
    }

    Ok(())
}
