#[cfg(windows)]
use crate::errors::AppError;
use crate::errors::AppResult;
use tauri::AppHandle;

#[cfg(windows)]
const OVERLAY_LABEL: &str = "player-controls";

#[cfg(windows)]
const OVERLAY_MAX_WIDTH: f64 = 1_152.0;
#[cfg(windows)]
const OVERLAY_HEIGHT: f64 = 104.0;
#[cfg(windows)]
const OVERLAY_BOTTOM_MARGIN: f64 = 20.0;

#[cfg(windows)]
pub fn set_controls_overlay(app: &AppHandle, visible: bool) -> AppResult<bool> {
    use tauri::{Manager, PhysicalPosition, PhysicalSize};

    let main = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Task("The main window is unavailable.".to_owned()))?;

    if !visible {
        if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
            overlay
                .hide()
                .map_err(|error| AppError::Task(error.to_string()))?;
        }
        return Ok(true);
    }

    let overlay = if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
        overlay
    } else {
        build_overlay(app, &main)?
    };

    let scale = main
        .scale_factor()
        .map_err(|error| AppError::Task(error.to_string()))?;
    let main_position = main
        .outer_position()
        .map_err(|error| AppError::Task(error.to_string()))?;
    let main_size = main
        .inner_size()
        .map_err(|error| AppError::Task(error.to_string()))?;

    let logical_main_width = f64::from(main_size.width) / scale;
    let logical_main_height = f64::from(main_size.height) / scale;
    let logical_width = logical_main_width.min(OVERLAY_MAX_WIDTH).max(1.0);
    let logical_height = OVERLAY_HEIGHT.min(logical_main_height).max(1.0);
    let logical_bottom_margin =
        OVERLAY_BOTTOM_MARGIN.min((logical_main_height - logical_height).max(0.0));

    let width = (logical_width * scale).round() as u32;
    let height = (logical_height * scale).round() as u32;
    let x = main_position.x + (main_size.width.saturating_sub(width) / 2) as i32;
    let y = main_position.y
        + main_size
            .height
            .saturating_sub(height + (logical_bottom_margin * scale).round().max(0.0) as u32)
            as i32;

    overlay
        .set_size(PhysicalSize::new(width, height))
        .and_then(|_| overlay.set_position(PhysicalPosition::new(x, y)))
        .and_then(|_| overlay.show())
        .map_err(|error| AppError::Task(error.to_string()))?;

    Ok(true)
}

#[cfg(windows)]
fn build_overlay(app: &AppHandle, main: &tauri::WebviewWindow) -> AppResult<tauri::WebviewWindow> {
    tauri::WebviewWindowBuilder::new(
        app,
        OVERLAY_LABEL,
        tauri::WebviewUrl::App("index.html?player-controls-overlay=1".into()),
    )
    .owner(main)
    .map_err(|error| AppError::Task(error.to_string()))?
    .transparent(true)
    .decorations(false)
    .shadow(false)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .visible(false)
    .inner_size(OVERLAY_MAX_WIDTH, OVERLAY_HEIGHT)
    .build()
    .map_err(|error| AppError::Task(error.to_string()))
}

#[cfg(windows)]
pub fn close_controls_overlay(app: &AppHandle) -> AppResult<()> {
    use tauri::Manager;

    if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
        overlay
            .destroy()
            .map_err(|error| AppError::Task(error.to_string()))?;
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn set_controls_overlay(_app: &AppHandle, visible: bool) -> AppResult<bool> {
    Ok(!visible)
}

#[cfg(not(windows))]
pub fn close_controls_overlay(_app: &AppHandle) -> AppResult<()> {
    Ok(())
}
