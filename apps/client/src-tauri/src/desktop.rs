use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Default)]
struct Binding(Mutex<Option<String>>);

fn dispatch(app: &AppHandle, action: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let background = !window.is_focused().unwrap_or(false);
        if action != "quit" || !window.is_visible().unwrap_or(true) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        let _ = app.emit("desktop-action", (action, background));
    }
}

pub fn configure(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            dispatch(app, "open")
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Binding::default())
        .setup(|application| {
            let app = application.handle();
            let open = MenuItem::with_id(app, "open", "打开时光屿", true, None::<&str>)?;
            let capture = MenuItem::with_id(app, "capture", "快速记录", true, None::<&str>)?;
            let task = MenuItem::with_id(app, "task", "添加待办", true, None::<&str>)?;
            let today = MenuItem::with_id(app, "today", "查看今天", true, None::<&str>)?;
            let timer = MenuItem::with_id(app, "timer", "返回专注", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "退出时光屿", true, None::<&str>)?;
            let menu =
                Menu::with_items(app, &[&open, &capture, &task, &today, &timer, &sep, &quit])?;
            if let Some(icon) = app.default_window_icon() {
                let result = TrayIconBuilder::with_id("timeisle")
                    .icon(icon.clone())
                    .tooltip("时光屿 · TimeIsle")
                    .menu(&menu)
                    .show_menu_on_left_click(true)
                    .on_menu_event(|app, event| dispatch(app, event.id().as_ref()))
                    .build(app);
                if let Err(err) = result {
                    eprintln!("托盘不可用: {err}");
                }
            }
            Ok(())
        })
}

pub fn register(app: &AppHandle, key: &str) -> Result<bool, String> {
    let value = match key {
        "space" => "CommandOrControl+Shift+Space",
        "i" => "CommandOrControl+Alt+I",
        "off" => "",
        _ => return Err("未知快捷键".into()),
    };
    let state = app.state::<Binding>();
    let mut current = state.0.lock().map_err(|_| "快捷键状态不可用")?;
    let shortcuts = app.global_shortcut();
    if current.as_deref() != Some(value) {
        if current.is_some() {
            shortcuts.unregister_all().map_err(|e| e.to_string())?;
            *current = None;
        }
        if !value.is_empty() {
            shortcuts
                .on_shortcut(value, |app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        dispatch(app, "capture");
                    }
                })
                .map_err(|e| e.to_string())?;
            *current = Some(value.to_owned());
        }
    }
    Ok(app.tray_by_id("timeisle").is_some())
}
