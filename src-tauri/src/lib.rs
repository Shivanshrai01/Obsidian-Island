mod clipboard;
mod files;
mod media;
mod qr;
mod signature;
mod system;

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS, ERROR_SUCCESS, HWND, POINT, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWCP_DONOTROUND, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
    DWMWA_WINDOW_CORNER_PREFERENCE,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Registry::{
    RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_SZ,
};
use windows::Win32::System::Threading::CreateMutexW;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, RegisterHotKey, MOD_ALT, MOD_NOREPEAT, MOD_SHIFT, VK_LBUTTON,
};
use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN};
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, GetClassNameW, GetCursorPos, GetForegroundWindow, GetMessageW, GetWindow,
    GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    SetWindowDisplayAffinity, SetWindowLongW, SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE,
    GW_HWNDPREV, HWND_TOPMOST, MSG, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_HIDE, SW_RESTORE,
    SW_SHOWNOACTIVATE, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WM_HOTKEY, WS_CAPTION, WS_EX_TOOLWINDOW,
    WS_EX_TOPMOST, WS_EX_TRANSPARENT,
};

static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);
static HIDE_ON_FULLSCREEN: AtomicBool = AtomicBool::new(true);
static HIDE_FROM_CAPTURE: AtomicBool = AtomicBool::new(true);
static MAGIC_SHAKE_ENABLED: AtomicBool = AtomicBool::new(true);
static FULLSCREEN_SUPPRESSED: AtomicBool = AtomicBool::new(false);
static ISLAND_DISMISSED: AtomicBool = AtomicBool::new(false);

fn apply_display_affinity(hwnd: HWND, exclude: bool) {
    unsafe {
        let mode = if exclude { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
        let _ = SetWindowDisplayAffinity(hwnd, mode);
    }
}

static DOCK_CFG: LazyLock<Mutex<DockConfig>> = LazyLock::new(|| {
    Mutex::new(DockConfig {
        monitor_index: 0,
        top_offset: 0,
        horiz_offset: 0,
    })
});

#[derive(Debug, Clone)]
struct DockConfig {
    monitor_index: usize,
    top_offset: i32,
    horiz_offset: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LayoutKey {
    mon_x: i32,
    mon_y: i32,
    mon_w: i32,
    mon_h: i32,
    w: i32,
    h: i32,
    x: i32,
    y: i32,
}

struct WindowLayoutState {
    last: Option<LayoutKey>,
    mon_x: i32,
    mon_y: i32,
    mon_w: i32,
    mon_h: i32,
    last_log_w: f64,
    last_log_h: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MonitorInfo {
    index: usize,
    name: String,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    scale: f64,
    primary: bool,
}

fn apply_dwm_borderless(hwnd: HWND) {
    unsafe {
        let border_none = DWMWA_COLOR_NONE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border_none as *const u32 as *const _,
            std::mem::size_of::<u32>() as u32,
        );
        let corner_pref = DWMWCP_DONOTROUND.0 as u32;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner_pref as *const u32 as *const _,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

fn configure_initial_window(hwnd: HWND) {
    unsafe {
        let mut ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        ex_style |= WS_EX_TOOLWINDOW.0 as i32;
        ex_style &= !(WS_EX_TRANSPARENT.0 as i32);
        let _ = SetWindowLongW(hwnd, GWL_EXSTYLE, ex_style);
        apply_dwm_borderless(hwnd);
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

fn ensure_hwnd_visible_and_topmost(
    hwnd: HWND,
    mon_x: i32,
    mon_y: i32,
    mon_w: i32,
    force_topmost: bool,
) {
    if FULLSCREEN_SUPPRESSED.load(Ordering::Acquire) || ISLAND_DISMISSED.load(Ordering::Acquire) {
        return;
    }
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        } else if !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }

        let mut rect = RECT::default();
        let mut offscreen = false;
        let mut cur_w = 0;
        let mut cur_h = 0;
        if GetWindowRect(hwnd, &mut rect).is_ok() {
            cur_w = rect.right - rect.left;
            cur_h = rect.bottom - rect.top;
            if rect.left <= -10000 || rect.top <= -10000 || cur_w <= 0 || cur_h <= 0 {
                offscreen = true;
            }
        }

        if offscreen && cur_w > 0 && cur_h > 0 {
            let x = mon_x + (mon_w - cur_w) / 2;
            let _ = SetWindowPos(hwnd, HWND_TOPMOST, x, mon_y, cur_w, cur_h, SWP_NOACTIVATE);
            return;
        }

        let mut needs_topmost =
            force_topmost || (GetWindowLongW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST.0 as i32) == 0;
        if !needs_topmost {
            let mut prev = GetWindow(hwnd, GW_HWNDPREV).ok();
            let mut hops = 0;
            while let Some(p) = prev {
                if p.0.is_null() || hops >= 8 {
                    break;
                }
                if IsWindowVisible(p).as_bool() {
                    let mut pr = RECT::default();
                    if GetWindowRect(p, &mut pr).is_ok()
                        && (pr.right - pr.left) > 4
                        && (pr.bottom - pr.top) > 4
                    {
                        let p_ex = GetWindowLongW(p, GWL_EXSTYLE);
                        if (p_ex & WS_EX_TOPMOST.0 as i32) == 0 {
                            needs_topmost = true;
                            break;
                        }
                    }
                }
                prev = GetWindow(p, GW_HWNDPREV).ok();
                hops += 1;
            }
        }

        if needs_topmost {
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

fn ordered_monitors(window: &WebviewWindow) -> Vec<tauri::Monitor> {
    let Ok(mut list) = window.available_monitors() else {
        return Vec::new();
    };
    let primary = window.primary_monitor().ok().flatten();
    if let Some(pm) = primary {
        let pm_name = pm.name().cloned();
        let pm_pos = *pm.position();
        if let Some(pos) = list.iter().position(|m| {
            m.position().x == pm_pos.x
                && m.position().y == pm_pos.y
                && (pm_name.is_none() || m.name() == pm_name.as_ref())
        }) {
            if pos != 0 {
                let pm_item = list.remove(pos);
                list.insert(0, pm_item);
            }
        }
    }
    list
}

fn ensure_window_visible_on_target(window: &WebviewWindow, force_topmost: bool) {
    let Ok(hwnd_ptr) = window.hwnd() else {
        return;
    };
    let hwnd = HWND(hwnd_ptr.0 as *mut std::ffi::c_void);
    let (mon_x, mon_y, mon_w) = window
        .try_state::<Mutex<WindowLayoutState>>()
        .and_then(|s| s.try_lock().ok().map(|g| (g.mon_x, g.mon_y, g.mon_w)))
        .unwrap_or_else(|| {
            let (mx, my, mw, _, _) = select_target_monitor(window);
            (mx, my, mw)
        });
    ensure_hwnd_visible_and_topmost(hwnd, mon_x, mon_y, mon_w, force_topmost);
}

fn select_target_monitor(window: &WebviewWindow) -> (i32, i32, i32, i32, f64) {
    let idx = DOCK_CFG.lock().map(|g| g.monitor_index).unwrap_or(0);
    let mons = ordered_monitors(window);
    if let Some(m) = mons.into_iter().nth(idx) {
        return (
            m.position().x,
            m.position().y,
            m.size().width as i32,
            m.size().height as i32,
            m.scale_factor(),
        );
    }
    if let Ok(Some(m)) = window.primary_monitor() {
        return (
            m.position().x,
            m.position().y,
            m.size().width as i32,
            m.size().height as i32,
            m.scale_factor(),
        );
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    (0, 0, 1920, 1080, scale)
}

fn resize_and_center_window(
    window: &WebviewWindow,
    state: &Mutex<WindowLayoutState>,
    logical_w: f64,
    logical_h: f64,
) {
    let Ok(hwnd_ptr) = window.hwnd() else {
        return;
    };
    let hwnd = HWND(hwnd_ptr.0 as *mut std::ffi::c_void);
    let (mon_x, mon_y, mon_w, mon_h, mon_scale) = select_target_monitor(window);
    let scale = if mon_scale > 0.0 {
        mon_scale
    } else {
        window.scale_factor().unwrap_or(1.0)
    };
    let phys_w = (logical_w * scale).round() as i32;
    let phys_h = (logical_h * scale).round() as i32;

    let dock = DOCK_CFG.lock().map(|g| g.clone()).unwrap_or(DockConfig {
        monitor_index: 0,
        top_offset: 0,
        horiz_offset: 0,
    });

    let top_off_px = (dock.top_offset as f64 * scale).round() as i32;
    let horiz_off_px = (dock.horiz_offset as f64 * scale).round() as i32;

    let max_x = mon_x + (mon_w - phys_w).max(0);
    let raw_x = mon_x + (mon_w - phys_w) / 2 + horiz_off_px;
    let (x, y) = (
        raw_x.clamp(mon_x, max_x),
        (mon_y + top_off_px).clamp(mon_y, mon_y + (mon_h - phys_h).max(0)),
    );

    if let Ok(mut guard) = state.try_lock() {
        guard.mon_x = mon_x;
        guard.mon_y = mon_y;
        guard.mon_w = mon_w;
        guard.mon_h = mon_h;
        guard.last_log_w = logical_w;
        guard.last_log_h = logical_h;

        let key = LayoutKey {
            mon_x,
            mon_y,
            mon_w,
            mon_h,
            w: phys_w,
            h: phys_h,
            x,
            y,
        };
        if guard.last.as_ref() == Some(&key) {
            ensure_hwnd_visible_and_topmost(hwnd, mon_x, mon_y, mon_w, false);
            return;
        }
        guard.last = Some(key);
    }

    if FULLSCREEN_SUPPRESSED.load(Ordering::Acquire) || ISLAND_DISMISSED.load(Ordering::Acquire) {
        return;
    }

    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        if !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        let _ = SetWindowPos(hwnd, HWND_TOPMOST, x, y, phys_w, phys_h, SWP_NOACTIVATE);
    }
}

#[tauri::command]
fn set_window_layout(
    window: WebviewWindow,
    state: tauri::State<'_, Mutex<WindowLayoutState>>,
    width: f64,
    height: f64,
    expanded: bool,
) {
    media::set_ui_expanded_hint(expanded);
    system::set_system_ui_active(expanded);
    resize_and_center_window(&window, &state, width, height);
}

#[tauri::command]
fn set_dock_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, Mutex<WindowLayoutState>>,
    _dock_edge: String,
    monitor_index: usize,
    top_offset: i32,
    horiz_offset: i32,
    hide_on_fullscreen: bool,
    hide_from_capture: bool,
    magic_shake: bool,
) {
    if let Ok(mut g) = DOCK_CFG.lock() {
        g.monitor_index = monitor_index;
        g.top_offset = top_offset;
        g.horiz_offset = horiz_offset;
    }
    HIDE_ON_FULLSCREEN.store(hide_on_fullscreen, Ordering::Relaxed);
    HIDE_FROM_CAPTURE.store(hide_from_capture, Ordering::Release);
    MAGIC_SHAKE_ENABLED.store(magic_shake, Ordering::Relaxed);

    if let Some(w) = app.get_webview_window("main") {
        if let Ok(hwnd_ptr) = w.hwnd() {
            apply_display_affinity(HWND(hwnd_ptr.0 as *mut std::ffi::c_void), hide_from_capture);
        }
        let (lw, lh) = state
            .try_lock()
            .map(|g| (g.last_log_w, g.last_log_h))
            .unwrap_or((182.0, 44.0));
        resize_and_center_window(&w, &state, lw, lh);
    }
}

#[tauri::command]
fn enum_monitors(window: WebviewWindow) -> Vec<MonitorInfo> {
    let primary_name = window
        .primary_monitor()
        .ok()
        .flatten()
        .and_then(|m| m.name().cloned());
    let list = ordered_monitors(&window);
    list.into_iter()
        .enumerate()
        .map(|(index, m)| {
            let name = m
                .name()
                .cloned()
                .unwrap_or_else(|| format!("Display {}", index + 1));
            let primary = index == 0 || primary_name.as_deref() == Some(&name);
            MonitorInfo {
                index,
                name,
                width: m.size().width,
                height: m.size().height,
                x: m.position().x,
                y: m.position().y,
                scale: m.scale_factor(),
                primary,
            }
        })
        .collect()
}

#[tauri::command]
fn get_autostart() -> bool {
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
            0,
            KEY_READ,
            &mut hkey,
        ) != ERROR_SUCCESS
        {
            return false;
        }
        let mut size = 0u32;
        let exists =
            RegQueryValueExW(hkey, w!("ObsidianIsland"), None, None, None, Some(&mut size))
                == ERROR_SUCCESS;
        let _ = RegCloseKey(hkey);
        exists
    }
}

#[tauri::command]
fn set_autostart(enabled: bool) -> bool {
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
            0,
            KEY_WRITE,
            &mut hkey,
        ) != ERROR_SUCCESS
        {
            return false;
        }
        let ok = if enabled {
            let exe = std::env::current_exe()
                .map(|p| format!("\"{}\" --autostart", p.to_string_lossy()))
                .unwrap_or_default();
            if exe.is_empty() {
                false
            } else {
                let wide: Vec<u16> = exe.encode_utf16().chain(std::iter::once(0)).collect();
                let bytes =
                    std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2);
                RegSetValueExW(hkey, w!("ObsidianIsland"), 0, REG_SZ, Some(bytes)) == ERROR_SUCCESS
            }
        } else {
            RegDeleteValueW(hkey, w!("ObsidianIsland")) == ERROR_SUCCESS
        };
        let _ = RegCloseKey(hkey);
        ok
    }
}

#[tauri::command]
async fn open_settings_window(app: tauri::AppHandle, section: Option<String>) -> bool {
    if let Some(existing) = app.get_webview_window("settings") {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        if let Some(sec) = section {
            let _ = app.emit("settings-navigate", sec);
        }
        return true;
    }

    let sec_script = match section.as_deref() {
        Some(s) => format!(
            "window.__OBSIDIAN_WINDOW__='settings';window.__OBSIDIAN_SECTION__='{}';",
            s.replace('\'', "")
        ),
        None => "window.__OBSIDIAN_WINDOW__='settings';".to_string(),
    };

    let res = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("index.html".into()))
        .title("Obsidian Island Settings")
        .inner_size(900.0, 610.0)
        .min_inner_size(760.0, 500.0)
        .background_color(tauri::window::Color(11, 13, 19, 255))
        .initialization_script(&sec_script)
        .center()
        .decorations(true)
        .resizable(true)
        .build();

    if let Ok(win) = res {
        let _ = win.show();
        let _ = win.set_focus();
        true
    } else {
        false
    }
}

#[tauri::command]
fn trigger_tour(app: tauri::AppHandle) {
    let was_dismissed = ISLAND_DISMISSED.swap(false, Ordering::AcqRel);
    if let Some(w) = app.get_webview_window("main") {
        ensure_window_visible_on_target(&w, true);
    }
    if was_dismissed {
        let _ = app.emit("restore-dismissed", ());
    }
    let _ = app.emit("start-tour", ());
}

#[tauri::command]
fn is_pointer_inside_island(window: WebviewWindow) -> (bool, bool) {
    let Ok(hwnd_ptr) = window.hwnd() else {
        return (false, false);
    };
    let hwnd = HWND(hwnd_ptr.0 as *mut std::ffi::c_void);
    unsafe {
        let mut pt = POINT::default();
        let mut rect = RECT::default();
        let inside = if GetCursorPos(&mut pt).is_ok() && GetWindowRect(hwnd, &mut rect).is_ok() {
            pt.x >= rect.left && pt.x <= rect.right && pt.y >= rect.top && pt.y <= rect.bottom
        } else {
            false
        };
        let lbutton_down = (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0;
        (inside, lbutton_down)
    }
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    ALLOW_EXIT.store(true, Ordering::Release);
    app.exit(0);
}

#[tauri::command]
fn set_island_dismissed(window: WebviewWindow, dismissed: bool) {
    ISLAND_DISMISSED.store(dismissed, Ordering::Release);
    if let Ok(hwnd_ptr) = window.hwnd() {
        let hwnd = HWND(hwnd_ptr.0 as *mut std::ffi::c_void);
        unsafe {
            if dismissed {
                let _ = ShowWindow(hwnd, SW_HIDE);
            } else {
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                ensure_window_visible_on_target(&window, true);
            }
        }
    }
}

fn parse_hex_rgb(hex: &str) -> (u8, u8, u8) {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&clean[0..2], 16),
            u8::from_str_radix(&clean[2..4], 16),
            u8::from_str_radix(&clean[4..6], 16),
        ) {
            return (r, g, b);
        }
    }
    (96, 165, 250)
}

#[tauri::command]
fn set_tray_accent(app: tauri::AppHandle, hex: String) {
    let Some(tray) = app.tray_by_id("obsidian-tray") else {
        return;
    };
    let (ar, ag, ab) = parse_hex_rgb(&hex);
    let size = 32usize;
    let mut rgba = vec![0u8; size * size * 4];
    for y in 0..size {
        for x in 0..size {
            let fx = x as f32 + 0.5;
            let fy = y as f32 + 0.5;
            // Outer obsidian pill SDF: center (16, 16), half-size (13, 6.5), radius 6.5
            let dx = (fx - 16.0).abs() - 6.5;
            let dy = (fy - 16.0).abs();
            let dist = (dx.max(0.0).powi(2) + dy.powi(2)).sqrt() - 6.5;
            // Glowing accent dot inside left side of pill: center (11.5, 16), radius 2.5
            let dot_d = ((fx - 11.5).powi(2) + (fy - 16.0).powi(2)).sqrt() - 2.4;
            // Subtle progress bar inside right side of pill
            let bar_x = (fx - 20.5).abs() - 3.6;
            let bar_y = (fy - 16.0).abs();
            let bar_d = (bar_x.max(0.0).powi(2) + bar_y.powi(2)).sqrt() - 1.25;

            let idx = (y * size + x) * 4;
            if dist < 0.8 {
                let edge_alpha = ((0.8 - dist).clamp(0.0, 1.0) * 255.0) as u8;
                let border_t = if dist > -1.3 { 0.42 } else { 0.0 };
                let mut r = ((12.0 * (1.0 - border_t)) + (ar as f32 * 0.55 * border_t)) as u8;
                let mut g = ((14.0 * (1.0 - border_t)) + (ag as f32 * 0.55 * border_t)) as u8;
                let mut b = ((20.0 * (1.0 - border_t)) + (ab as f32 * 0.55 * border_t)) as u8;
                if dot_d < 0.6 {
                    let t = (0.6 - dot_d).clamp(0.0, 1.0);
                    r = ((r as f32) * (1.0 - t) + (ar as f32) * t) as u8;
                    g = ((g as f32) * (1.0 - t) + (ag as f32) * t) as u8;
                    b = ((b as f32) * (1.0 - t) + (ab as f32) * t) as u8;
                } else if bar_d < 0.6 {
                    let t = (0.6 - bar_d).clamp(0.0, 1.0) * 0.78;
                    r = ((r as f32) * (1.0 - t) + 226.0 * t) as u8;
                    g = ((g as f32) * (1.0 - t) + 232.0 * t) as u8;
                    b = ((b as f32) * (1.0 - t) + 240.0 * t) as u8;
                }
                rgba[idx] = r;
                rgba[idx + 1] = g;
                rgba[idx + 2] = b;
                rgba[idx + 3] = edge_alpha;
            }
        }
    }
    let _ = tray.set_icon(Some(Image::new_owned(rgba, size as u32, size as u32)));
}

fn is_fullscreen_active() -> bool {
    if !HIDE_ON_FULLSCREEN.load(Ordering::Relaxed) {
        return false;
    }
    unsafe {
        if let Ok(state) = SHQueryUserNotificationState() {
            if state == QUNS_RUNNING_D3D_FULL_SCREEN {
                return true;
            }
        }

        let fg = GetForegroundWindow();
        if fg.0.is_null() || !IsWindowVisible(fg).as_bool() {
            return false;
        }
        let mut fg_pid = 0u32;
        GetWindowThreadProcessId(fg, Some(&mut fg_pid));
        if fg_pid == std::process::id() {
            return false;
        }

        let mut cls_buf = [0u16; 64];
        let cls_len = GetClassNameW(fg, &mut cls_buf);
        let cls = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
        if matches!(
            cls.as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        ) {
            return false;
        }

        let mut fg_rect = RECT::default();
        if GetWindowRect(fg, &mut fg_rect).is_err() {
            return false;
        }
        let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
            return false;
        }
        let mr = mi.rcMonitor;
        let fg_style = GetWindowLongW(fg, GWL_STYLE);
        // True fullscreen (F11 video, exclusive/borderless game) removes window caption and fills entire monitor
        (fg_style & WS_CAPTION.0 as i32) == 0
            && fg_rect.left <= mr.left
            && fg_rect.top <= mr.top
            && fg_rect.right >= mr.right
            && fg_rect.bottom >= mr.bottom
    }
}

fn spawn_topmost_watchdog(window: WebviewWindow) {
    let Ok(hwnd_ptr) = window.hwnd() else {
        return;
    };
    let hwnd_raw = hwnd_ptr.0 as isize;
    std::thread::spawn(move || {
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        loop {
            std::thread::sleep(Duration::from_millis(450));

            if ISLAND_DISMISSED.load(Ordering::Acquire) {
                continue;
            }

            if is_fullscreen_active() {
                if !FULLSCREEN_SUPPRESSED.swap(true, Ordering::AcqRel) {
                    unsafe {
                        let _ = ShowWindow(hwnd, SW_HIDE);
                    }
                }
                continue;
            } else if FULLSCREEN_SUPPRESSED.swap(false, Ordering::AcqRel) {
                unsafe {
                    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
            }

            let (mon_x, mon_y, mon_w) = window
                .try_state::<Mutex<WindowLayoutState>>()
                .and_then(|s| s.try_lock().ok().map(|g| (g.mon_x, g.mon_y, g.mon_w)))
                .unwrap_or((0, 0, 1920));
            ensure_hwnd_visible_and_topmost(hwnd, mon_x, mon_y, mon_w, false);
        }
    });
}

fn spawn_shake_watcher(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut last_x = 0i32;
        let mut leg_start_x = 0i32;
        let mut last_dir = 0i8;
        let mut flips: Vec<Instant> = Vec::new();
        let mut cooldown_until = Instant::now();
        let mut init = false;

        loop {
            std::thread::sleep(Duration::from_millis(26));
            if !MAGIC_SHAKE_ENABLED.load(Ordering::Relaxed) {
                init = false;
                flips.clear();
                continue;
            }
            let lbutton = unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 };
            if lbutton {
                init = false;
                flips.clear();
                continue;
            }

            let mut pt = POINT::default();
            if unsafe { GetCursorPos(&mut pt) }.is_err() {
                continue;
            }
            if !init {
                last_x = pt.x;
                leg_start_x = pt.x;
                init = true;
                continue;
            }

            let dx = pt.x - last_x;
            last_x = pt.x;
            if dx.abs() < 6 {
                continue;
            }

            let dir: i8 = if dx > 0 { 1 } else { -1 };
            let now = Instant::now();
            if last_dir == 0 {
                last_dir = dir;
                leg_start_x = pt.x - dx;
                continue;
            }

            if dir != last_dir {
                let travel = (pt.x - dx - leg_start_x).abs();
                if travel >= 44 {
                    flips.retain(|&t| now.duration_since(t) <= Duration::from_millis(550));
                    flips.push(now);
                    if flips.len() >= 3 && now >= cooldown_until {
                        flips.clear();
                        cooldown_until = now + Duration::from_millis(950);
                        ISLAND_DISMISSED.store(false, Ordering::Release);
                        let _ = app.emit("restore-dismissed", ());
                        let _ = app.emit("toggle-island", ());
                    }
                }
                last_dir = dir;
                leg_start_x = pt.x - dx;
            }
        }
    });
}

fn spawn_hotkey_thread(app: tauri::AppHandle) {
    std::thread::spawn(move || unsafe {
        let ok = RegisterHotKey(
            HWND::default(),
            1001,
            MOD_ALT | MOD_SHIFT | MOD_NOREPEAT,
            0x20,
        );
        if ok.is_err() {
            return;
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, HWND::default(), 0, 0).into() {
            if msg.message == WM_HOTKEY && msg.wParam.0 == 1001 {
                ISLAND_DISMISSED.store(false, Ordering::Release);
                if let Some(w) = app.get_webview_window("main") {
                    ensure_window_visible_on_target(&w, true);
                }
                let _ = app.emit("restore-dismissed", ());
                let _ = app.emit("toggle-island", ());
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _single_instance_mutex = unsafe {
        let handle = CreateMutexW(None, false, w!("Local\\ObsidianIslandSingleInstance_v1"));
        if GetLastError() == ERROR_ALREADY_EXISTS {
            if let Ok(existing) = FindWindowW(PCWSTR::null(), w!("Obsidian Island")) {
                if !existing.0.is_null() {
                    let _ = ShowWindow(existing, SW_SHOWNOACTIVATE);
                    let _ = SetWindowPos(
                        existing,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
            }
            return;
        }
        handle
    };

    tauri::Builder::default()
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if !ALLOW_EXIT.load(Ordering::Acquire) {
                        api.prevent_close();
                        if let Ok(wv) = window.app_handle().get_webview_window("main").ok_or(()) {
                            ensure_window_visible_on_target(&wv, true);
                        }
                    }
                }
                WindowEvent::Focused(false) | WindowEvent::Moved(_) => {
                    let app_h = window.app_handle().clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(60));
                        if let Some(wv) = app_h.get_webview_window("main") {
                            ensure_window_visible_on_target(&wv, true);
                        }
                        std::thread::sleep(Duration::from_millis(220));
                        if let Some(wv) = app_h.get_webview_window("main") {
                            ensure_window_visible_on_target(&wv, true);
                        }
                    });
                }
                _ => {}
            }
        })
        .setup(|app| {
            let window = app.get_webview_window("main").unwrap();

            if let Ok(hwnd_ptr) = window.hwnd() {
                configure_initial_window(HWND(hwnd_ptr.0 as *mut std::ffi::c_void));
            }

            let (mon_x, mon_y, mon_w, mon_h, _) = select_target_monitor(&window);

            let layout_state = Mutex::new(WindowLayoutState {
                last: None,
                mon_x,
                mon_y,
                mon_w,
                mon_h,
                last_log_w: 182.0,
                last_log_h: 44.0,
            });
            resize_and_center_window(&window, &layout_state, 182.0, 44.0);
            app.manage(layout_state);

            if get_autostart() {
                let _ = set_autostart(true);
            }
            let at_login = std::env::args().any(|a| a == "--autostart")
                || unsafe { windows::Win32::System::SystemInformation::GetTickCount64() }
                    < 90_000;
            let app_handle = app.handle().clone();
            let startup_window = window.clone();

            if at_login {
                let emit_handle = app_handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1150));
                    let _ = app_handle.run_on_main_thread(move || {
                        let _ = startup_window.show();
                        ensure_window_visible_on_target(&startup_window, true);
                        if let Ok(hwnd_ptr) = startup_window.hwnd() {
                            apply_display_affinity(
                                HWND(hwnd_ptr.0 as *mut std::ffi::c_void),
                                HIDE_FROM_CAPTURE.load(Ordering::Acquire),
                            );
                        }
                        let _ = emit_handle.emit("startup-animate", ());
                    });
                });
            } else {
                let _ = window.show();
                ensure_window_visible_on_target(&window, true);
                if let Ok(hwnd_ptr) = window.hwnd() {
                    apply_display_affinity(
                        HWND(hwnd_ptr.0 as *mut std::ffi::c_void),
                        HIDE_FROM_CAPTURE.load(Ordering::Acquire),
                    );
                }
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(260));
                    let _ = app_handle.emit("startup-animate", ());
                });
            }

            media::start_media_workers(app.handle().clone());
            system::start_system_worker(app.handle().clone());
            clipboard::start_clipboard_watcher(app.handle().clone());
            spawn_topmost_watchdog(window.clone());
            spawn_shake_watcher(app.handle().clone());
            spawn_hotkey_thread(app.handle().clone());

            let toggle_i = MenuItem::with_id(
                app,
                "toggle",
                "Toggle Island (Alt+Shift+Space)",
                true,
                None::<&str>,
            )?;
            let shape_i =
                MenuItem::with_id(app, "shape", "Switch Pill / Notch", true, None::<&str>)?;
            let settings_i = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let quit_i =
                MenuItem::with_id(app, "quit", "Quit Obsidian Island", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&toggle_i, &shape_i, &settings_i, &quit_i])?;

            if let Some(icon) = app.default_window_icon() {
                let _ = TrayIconBuilder::with_id("obsidian-tray")
                    .icon(icon.clone())
                    .tooltip("Obsidian Island")
                    .menu(&menu)
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            ISLAND_DISMISSED.store(false, Ordering::Release);
                            if let Some(w) = app.get_webview_window("main") {
                                ensure_window_visible_on_target(&w, true);
                            }
                            let _ = app.emit("restore-dismissed", ());
                            let _ = app.emit("toggle-island", ());
                        }
                    })
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "toggle" => {
                            ISLAND_DISMISSED.store(false, Ordering::Release);
                            if let Some(w) = app.get_webview_window("main") {
                                ensure_window_visible_on_target(&w, true);
                            }
                            let _ = app.emit("restore-dismissed", ());
                            let _ = app.emit("toggle-island", ());
                        }
                        "shape" => {
                            let _ = app.emit("cycle-shape", ());
                        }
                        "settings" => {
                            let app_h = app.clone();
                            tauri::async_runtime::spawn(async move {
                                open_settings_window(app_h, None).await;
                            });
                        }
                        "quit" => {
                            ALLOW_EXIT.store(true, Ordering::Release);
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .build(app);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_window_layout,
            set_dock_config,
            enum_monitors,
            get_autostart,
            set_autostart,
            open_settings_window,
            trigger_tour,
            is_pointer_inside_island,
            set_island_dismissed,
            set_tray_accent,
            quit_app,
            media::get_media_state,
            media::media_control,
            media::open_media_source,
            media::get_audio_peak,
            media::get_audio_bands,
            system::get_system_state,
            system::get_privacy_state,
            system::get_audio_sessions,
            system::get_audio_outputs,
            system::set_default_audio_device,
            system::get_notifications_available,
            system::set_hide_system_osd,
            system::get_osd_hide_blocked,
            system::set_volume,
            system::toggle_mute,
            system::set_brightness,
            system::set_app_volume,
            system::toggle_app_mute,
            files::inspect_files,
            files::stash_dropped_file,
            files::paste_clipboard_to_shelf,
            files::zip_shelf_files,
            files::start_lan_share,
            files::stop_lan_share,
            files::cleanup_shelf_files,
            files::pick_files_dialog,
            files::copy_files_to_clipboard,
            files::start_file_drag,
            files::open_target,
            files::reveal_in_explorer,
            files::run_system_action,
            clipboard::set_clipboard_enabled,
            clipboard::get_clipboard_history,
            clipboard::copy_clipboard_item,
            clipboard::stash_clipboard_entry,
            clipboard::delete_clipboard_item,
            clipboard::clear_clipboard_history,
            signature::get_creator_signature,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Obsidian Island");
}
