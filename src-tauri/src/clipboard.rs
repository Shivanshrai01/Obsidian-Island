use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex, RwLock};
use tauri::{AppHandle, Emitter};
use windows::core::w;
use windows::Win32::Foundation::{HANDLE, HGLOBAL, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{BI_BITFIELDS, BI_RGB};
use windows::Win32::System::DataExchange::{
    AddClipboardFormatListener, CloseClipboard, EmptyClipboard, GetClipboardData,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
use windows::Win32::System::Ole::{CF_DIB, CF_HDROP, CF_UNICODETEXT};
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
    TranslateMessage, HWND_MESSAGE, MSG, WM_CLIPBOARDUPDATE, WNDCLASSW,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardEntry {
    pub id: String,
    pub kind: String,
    pub text: String,
    pub preview: String,
    pub image_preview: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub copied_at: u64,
    #[serde(skip)]
    pub png_bytes: Option<Vec<u8>>,
    #[serde(skip)]
    pub dib_bytes: Option<Vec<u8>>,
    #[serde(skip)]
    pub fingerprint: u64,
}

pub(crate) enum ClipboardPastePayload {
    Files(Vec<String>),
    Image {
        png: Option<Vec<u8>>,
        dib: Option<Vec<u8>>,
    },
    Text(String),
}

enum CapturedClipboard {
    Text(String),
    Image {
        png: Option<Vec<u8>>,
        dib: Option<Vec<u8>>,
        width: u32,
        height: u32,
        image_preview: Option<String>,
        fingerprint: u64,
    },
}

struct DibLayout {
    width: u32,
    height: u32,
    top_down: bool,
    bit_count: u16,
    compression: u32,
    pixel_offset_in_dib: usize,
}

static HISTORY: LazyLock<RwLock<Vec<ClipboardEntry>>> = LazyLock::new(|| RwLock::new(Vec::new()));
static ENABLED: AtomicBool = AtomicBool::new(true);
static APP_HANDLE: LazyLock<Mutex<Option<AppHandle>>> = LazyLock::new(|| Mutex::new(None));
static IGNORE_NEXT: AtomicBool = AtomicBool::new(false);

fn current_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

unsafe fn png_clipboard_format() -> u32 {
    static PNG_FMT: LazyLock<u32> =
        LazyLock::new(|| unsafe { RegisterClipboardFormatW(w!("PNG")) });
    *PNG_FMT
}

unsafe fn try_open_clipboard(attempts: usize, delay_ms: u64) -> bool {
    for i in 0..attempts {
        if OpenClipboard(HWND::default()).is_ok() {
            return true;
        }
        if i + 1 < attempts {
            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
        }
    }
    false
}

unsafe fn read_open_clipboard_bytes(fmt: u32, max_bytes: usize) -> Option<Vec<u8>> {
    let handle = GetClipboardData(fmt).ok()?;
    if handle.0.is_null() {
        return None;
    }
    let hglobal = HGLOBAL(handle.0);
    let size = GlobalSize(hglobal);
    if size == 0 || size > max_bytes {
        return None;
    }
    let ptr = GlobalLock(hglobal) as *const u8;
    if ptr.is_null() {
        return None;
    }
    let bytes = std::slice::from_raw_parts(ptr, size).to_vec();
    let _ = GlobalUnlock(hglobal);
    Some(bytes)
}

unsafe fn read_open_clipboard_text() -> Option<String> {
    let handle = GetClipboardData(CF_UNICODETEXT.0 as u32).ok()?;
    if handle.0.is_null() {
        return None;
    }
    let hglobal = HGLOBAL(handle.0);
    let ptr = GlobalLock(hglobal) as *const u16;
    if ptr.is_null() {
        return None;
    }
    let mut len = 0usize;
    while len < 8192 && *ptr.add(len) != 0 {
        len += 1;
    }
    let slice = std::slice::from_raw_parts(ptr, len);
    let text = String::from_utf16_lossy(slice);
    let _ = GlobalUnlock(hglobal);
    Some(text)
}

unsafe fn read_open_clipboard_hdrop() -> Vec<String> {
    let Ok(handle) = GetClipboardData(CF_HDROP.0 as u32) else {
        return Vec::new();
    };
    if handle.0.is_null() {
        return Vec::new();
    }
    let hdrop = HDROP(handle.0);
    let count = DragQueryFileW(hdrop, u32::MAX, None);
    let mut out = Vec::with_capacity(count as usize);
    for i in 0..count {
        let len = DragQueryFileW(hdrop, i, None);
        if len == 0 {
            continue;
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let written = DragQueryFileW(hdrop, i, Some(&mut buf));
        if written > 0 {
            out.push(String::from_utf16_lossy(&buf[..written as usize]));
        }
    }
    out
}

unsafe fn set_open_clipboard_bytes(fmt: u32, bytes: &[u8]) -> bool {
    let Ok(hglobal) = GlobalAlloc(GMEM_MOVEABLE, bytes.len()) else {
        return false;
    };
    let ptr = GlobalLock(hglobal);
    if ptr.is_null() {
        return false;
    }
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr as *mut u8, bytes.len());
    let _ = GlobalUnlock(hglobal);
    SetClipboardData(fmt, HANDLE(hglobal.0)).is_ok()
}

fn fast_bytes_fingerprint(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325 ^ (bytes.len() as u64);
    let mix = |hash: &mut u64, slice: &[u8]| {
        for &b in slice {
            *hash ^= b as u64;
            *hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
    };
    let n = bytes.len();
    if n <= 6144 {
        mix(&mut h, bytes);
    } else {
        mix(&mut h, &bytes[..2048]);
        let mid = n / 2;
        mix(&mut h, &bytes[mid - 1024..mid + 1024]);
        mix(&mut h, &bytes[n - 2048..]);
    }
    h
}

fn parse_png_dimensions(png: &[u8]) -> Option<(u32, u32)> {
    if png.len() < 24 || &png[0..8] != b"\x89PNG\r\n\x1a\n" || &png[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes(png[16..20].try_into().ok()?);
    let h = u32::from_be_bytes(png[20..24].try_into().ok()?);
    if w == 0 || h == 0 {
        return None;
    }
    Some((w, h))
}

fn parse_dib_layout(dib: &[u8]) -> Option<DibLayout> {
    if dib.len() < 40 {
        return None;
    }
    let header_size = u32::from_le_bytes(dib[0..4].try_into().ok()?) as usize;
    if header_size < 40 || header_size > dib.len() {
        return None;
    }
    let w_i32 = i32::from_le_bytes(dib[4..8].try_into().ok()?);
    let h_i32 = i32::from_le_bytes(dib[8..12].try_into().ok()?);
    if w_i32 <= 0 || h_i32 == 0 {
        return None;
    }
    let width = w_i32 as u32;
    let top_down = h_i32 < 0;
    let height = h_i32.unsigned_abs();
    let bit_count = u16::from_le_bytes(dib[14..16].try_into().ok()?);
    let compression = u32::from_le_bytes(dib[16..20].try_into().ok()?);
    let clr_used = u32::from_le_bytes(dib[32..36].try_into().ok()?);

    let masks_bytes = if header_size == 40
        && compression == BI_BITFIELDS.0
        && (bit_count == 16 || bit_count == 32)
    {
        12usize
    } else {
        0usize
    };
    let palette_bytes = if bit_count <= 8 {
        let count = if clr_used > 0 {
            clr_used.min(256)
        } else {
            1u32 << bit_count
        };
        (count as usize) * 4
    } else {
        (clr_used as usize).saturating_mul(4)
    };
    let pixel_offset_in_dib = header_size
        .saturating_add(masks_bytes)
        .saturating_add(palette_bytes);
    if pixel_offset_in_dib > dib.len() {
        return None;
    }

    Some(DibLayout {
        width,
        height,
        top_down,
        bit_count,
        compression,
        pixel_offset_in_dib,
    })
}

pub(crate) fn dib_to_bmp_bytes(dib: &[u8]) -> Option<Vec<u8>> {
    let layout = parse_dib_layout(dib)?;
    let file_size = u32::try_from(14usize.checked_add(dib.len())?).ok()?;
    let off_bits = u32::try_from(14usize.checked_add(layout.pixel_offset_in_dib)?).ok()?;
    let mut out = Vec::with_capacity(14 + dib.len());
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&file_size.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&off_bits.to_le_bytes());
    out.extend_from_slice(dib);
    Some(out)
}

#[inline]
fn extract_channel(raw: u32, mask: u32) -> u8 {
    if mask == 0 {
        return 0;
    }
    let shift = mask.trailing_zeros();
    let bits = mask.count_ones().min(16);
    if bits == 0 {
        return 0;
    }
    let val = (raw & mask) >> shift;
    let max_val = (1u32 << bits) - 1;
    ((val.saturating_mul(255)) / max_val) as u8
}

pub(crate) fn dib_thumbnail_bmp_data_url(
    dib: &[u8],
    max_w: u32,
    max_h: u32,
) -> Option<(String, u32, u32)> {
    let layout = parse_dib_layout(dib)?;
    if dib.len() <= 240 * 1024 && layout.width <= max_w && layout.height <= max_h {
        let bmp = dib_to_bmp_bytes(dib)?;
        return Some((
            format!("data:image/bmp;base64,{}", BASE64.encode(bmp)),
            layout.width,
            layout.height,
        ));
    }

    let is_uncompressed_truecolor = (layout.bit_count == 24 || layout.bit_count == 32)
        && (layout.compression == BI_RGB.0 || layout.compression == BI_BITFIELDS.0);
    if is_uncompressed_truecolor {
        let scale = (max_w as f64 / layout.width as f64)
            .min(max_h as f64 / layout.height as f64)
            .min(1.0);
        let dst_w = ((layout.width as f64 * scale).round() as u32).max(1);
        let dst_h = ((layout.height as f64 * scale).round() as u32).max(1);

        let src_bpp = (layout.bit_count / 8) as usize;
        let src_stride = (layout.width as usize)
            .checked_mul(src_bpp)?
            .checked_add(3)?
            & !3;
        let needed = layout
            .pixel_offset_in_dib
            .checked_add(src_stride.checked_mul(layout.height as usize)?)?;
        if dib.len() >= needed {
            let custom_masks = if layout.bit_count == 32
                && layout.compression == BI_BITFIELDS.0
                && dib.len() >= 52
            {
                let rm = u32::from_le_bytes(dib[40..44].try_into().ok()?);
                let gm = u32::from_le_bytes(dib[44..48].try_into().ok()?);
                let bm = u32::from_le_bytes(dib[48..52].try_into().ok()?);
                if rm != 0 || gm != 0 || bm != 0 {
                    Some((rm, gm, bm))
                } else {
                    None
                }
            } else {
                None
            };

            let dst_stride = ((dst_w as usize) * 3 + 3) & !3;
            let pixel_bytes = dst_stride * (dst_h as usize);
            let total_size = 54 + pixel_bytes;
            let mut out = vec![0u8; total_size];

            out[0..2].copy_from_slice(b"BM");
            out[2..6].copy_from_slice(&(total_size as u32).to_le_bytes());
            out[10..14].copy_from_slice(&54u32.to_le_bytes());

            out[14..18].copy_from_slice(&40u32.to_le_bytes());
            out[18..22].copy_from_slice(&(dst_w as i32).to_le_bytes());
            out[22..26].copy_from_slice(&(dst_h as i32).to_le_bytes());
            out[26..28].copy_from_slice(&1u16.to_le_bytes());
            out[28..30].copy_from_slice(&24u16.to_le_bytes());
            out[34..38].copy_from_slice(&(pixel_bytes as u32).to_le_bytes());

            let src_pixels = &dib[layout.pixel_offset_in_dib..];
            let src_w_u64 = layout.width as u64;
            let src_h_u64 = layout.height as u64;
            let dst_w_u64 = dst_w as u64;
            let dst_h_u64 = dst_h as u64;

            for out_row in 0..dst_h {
                let vis_y = (dst_h - 1 - out_row) as u64;
                let src_vis_y = ((vis_y * src_h_u64) / dst_h_u64) as usize;
                let src_row = if layout.top_down {
                    src_vis_y
                } else {
                    (layout.height as usize) - 1 - src_vis_y
                };
                let src_row_off = src_row * src_stride;
                let dst_row_off = 54 + (out_row as usize) * dst_stride;

                for out_x in 0..dst_w {
                    let src_x = (((out_x as u64) * src_w_u64) / dst_w_u64) as usize;
                    let sp = src_row_off + src_x * src_bpp;
                    let dp = dst_row_off + (out_x as usize) * 3;
                    if let Some((rm, gm, bm)) = custom_masks {
                        let px = u32::from_le_bytes([
                            src_pixels[sp],
                            src_pixels[sp + 1],
                            src_pixels[sp + 2],
                            src_pixels[sp + 3],
                        ]);
                        out[dp] = extract_channel(px, bm);
                        out[dp + 1] = extract_channel(px, gm);
                        out[dp + 2] = extract_channel(px, rm);
                    } else {
                        out[dp] = src_pixels[sp];
                        out[dp + 1] = src_pixels[sp + 1];
                        out[dp + 2] = src_pixels[sp + 2];
                    }
                }
            }

            return Some((
                format!("data:image/bmp;base64,{}", BASE64.encode(out)),
                layout.width,
                layout.height,
            ));
        }
    }

    if dib.len() <= 3 * 1024 * 1024 {
        let bmp = dib_to_bmp_bytes(dib)?;
        return Some((
            format!("data:image/bmp;base64,{}", BASE64.encode(bmp)),
            layout.width,
            layout.height,
        ));
    }

    None
}

pub(crate) fn bmp_thumbnail_data_url(bmp: &[u8], max_w: u32, max_h: u32) -> Option<String> {
    if bmp.len() <= 54 || &bmp[0..2] != b"BM" {
        return None;
    }
    dib_thumbnail_bmp_data_url(&bmp[14..], max_w, max_h).map(|x| x.0)
}

fn read_clipboard_snapshot() -> Option<CapturedClipboard> {
    unsafe {
        if !try_open_clipboard(3, 3) {
            return None;
        }
        let result = (|| -> Option<CapturedClipboard> {
            if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_ok() {
                return None;
            }

            let png_fmt = png_clipboard_format();
            let has_png = png_fmt != 0 && IsClipboardFormatAvailable(png_fmt).is_ok();
            let has_dib = IsClipboardFormatAvailable(CF_DIB.0 as u32).is_ok();

            if has_png || has_dib {
                let png = if has_png {
                    read_open_clipboard_bytes(png_fmt, 8 * 1024 * 1024)
                } else {
                    None
                };
                let dib = if has_dib {
                    read_open_clipboard_bytes(CF_DIB.0 as u32, 24 * 1024 * 1024)
                } else {
                    None
                };

                if png.is_some() || dib.is_some() {
                    let dib_preview = dib
                        .as_deref()
                        .and_then(|d| dib_thumbnail_bmp_data_url(d, 180, 112));
                    let dims = dib_preview
                        .as_ref()
                        .map(|&(_, w, h)| (w, h))
                        .or_else(|| dib.as_deref().and_then(parse_dib_layout).map(|l| (l.width, l.height)))
                        .or_else(|| png.as_deref().and_then(parse_png_dimensions));

                    if let Some((width, height)) = dims {
                        let image_preview = if let Some(ref p) = png {
                            if p.len() <= 240 * 1024 {
                                Some(format!("data:image/png;base64,{}", BASE64.encode(p)))
                            } else {
                                dib_preview.map(|x| x.0).or_else(|| {
                                    if p.len() <= 1_500_000 {
                                        Some(format!("data:image/png;base64,{}", BASE64.encode(p)))
                                    } else {
                                        None
                                    }
                                })
                            }
                        } else {
                            dib_preview.map(|x| x.0)
                        };

                        let fingerprint = png
                            .as_deref()
                            .map(fast_bytes_fingerprint)
                            .or_else(|| dib.as_deref().map(fast_bytes_fingerprint))
                            .unwrap_or(0);

                        return Some(CapturedClipboard::Image {
                            png,
                            dib,
                            width,
                            height,
                            image_preview,
                            fingerprint,
                        });
                    }
                }
            }

            if IsClipboardFormatAvailable(CF_UNICODETEXT.0 as u32).is_ok() {
                if let Some(text) = read_open_clipboard_text() {
                    return Some(CapturedClipboard::Text(text));
                }
            }

            None
        })();
        let _ = CloseClipboard();
        result
    }
}

pub(crate) fn read_clipboard_paste_payload(allow_text: bool) -> Option<ClipboardPastePayload> {
    unsafe {
        if !try_open_clipboard(5, 8) {
            return None;
        }
        let result = (|| -> Option<ClipboardPastePayload> {
            if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_ok() {
                let paths = read_open_clipboard_hdrop();
                if !paths.is_empty() {
                    return Some(ClipboardPastePayload::Files(paths));
                }
            }

            let png_fmt = png_clipboard_format();
            let has_png = png_fmt != 0 && IsClipboardFormatAvailable(png_fmt).is_ok();
            let has_dib = IsClipboardFormatAvailable(CF_DIB.0 as u32).is_ok();
            if has_png || has_dib {
                let png = if has_png {
                    read_open_clipboard_bytes(png_fmt, 16 * 1024 * 1024)
                } else {
                    None
                };
                let dib = if has_dib {
                    read_open_clipboard_bytes(CF_DIB.0 as u32, 32 * 1024 * 1024)
                } else {
                    None
                };
                if png.is_some() || dib.is_some() {
                    return Some(ClipboardPastePayload::Image { png, dib });
                }
            }

            if allow_text && IsClipboardFormatAvailable(CF_UNICODETEXT.0 as u32).is_ok() {
                if let Some(text) = read_open_clipboard_text() {
                    if !text.trim().is_empty() {
                        return Some(ClipboardPastePayload::Text(text));
                    }
                }
            }

            None
        })();
        let _ = CloseClipboard();
        result
    }
}

fn emit_clipboard_updated() {
    if let Ok(guard) = APP_HANDLE.lock() {
        if let Some(app) = guard.as_ref() {
            let list = HISTORY.read().map(|g| g.clone()).unwrap_or_default();
            let _ = app.emit("clipboard-updated", list);
        }
    }
}

fn push_clipboard_text(raw: String) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return;
    }
    let text: String = raw.chars().take(4000).collect();
    let preview: String = trimmed
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(110)
        .collect();
    let now = current_epoch_ms();

    if let Ok(mut list) = HISTORY.write() {
        if let Some(pos) = list.iter().position(|e| e.kind == "text" && e.text == text) {
            let mut existing = list.remove(pos);
            existing.copied_at = now;
            list.insert(0, existing);
        } else {
            let entry = ClipboardEntry {
                id: format!("cb-{}", now),
                kind: "text".to_string(),
                text,
                preview,
                image_preview: None,
                width: None,
                height: None,
                copied_at: now,
                png_bytes: None,
                dib_bytes: None,
                fingerprint: 0,
            };
            list.insert(0, entry);
            list.truncate(14);
        }
    }

    emit_clipboard_updated();
}

fn push_clipboard_image(
    png: Option<Vec<u8>>,
    dib: Option<Vec<u8>>,
    width: u32,
    height: u32,
    image_preview: Option<String>,
    fingerprint: u64,
) {
    let now = current_epoch_ms();
    if let Ok(mut list) = HISTORY.write() {
        if let Some(pos) = list.iter().position(|e| {
            e.kind == "image"
                && e.fingerprint == fingerprint
                && e.width == Some(width)
                && e.height == Some(height)
        }) {
            let mut existing = list.remove(pos);
            existing.copied_at = now;
            list.insert(0, existing);
        } else {
            let entry = ClipboardEntry {
                id: format!("cb-img-{}", now),
                kind: "image".to_string(),
                text: String::new(),
                preview: format!("Screenshot · {}×{}", width, height),
                image_preview,
                width: Some(width),
                height: Some(height),
                copied_at: now,
                png_bytes: png,
                dib_bytes: dib,
                fingerprint,
            };
            list.insert(0, entry);

            // Keep at most 4 image payloads in memory to keep RAM small
            let mut img_count = 0usize;
            list.retain(|e| {
                if e.kind == "image" {
                    img_count += 1;
                    img_count <= 4
                } else {
                    true
                }
            });
            list.truncate(14);
        }
    }

    emit_clipboard_updated();
}

unsafe extern "system" fn clip_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_CLIPBOARDUPDATE {
        if IGNORE_NEXT.swap(false, Ordering::AcqRel) {
            return LRESULT(0);
        }
        if ENABLED.load(Ordering::Relaxed) {
            match read_clipboard_snapshot() {
                Some(CapturedClipboard::Image {
                    png,
                    dib,
                    width,
                    height,
                    image_preview,
                    fingerprint,
                }) => push_clipboard_image(png, dib, width, height, image_preview, fingerprint),
                Some(CapturedClipboard::Text(text)) => push_clipboard_text(text),
                None => {}
            }
        }
        return LRESULT(0);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

pub fn start_clipboard_watcher(app: AppHandle) {
    if let Ok(mut guard) = APP_HANDLE.lock() {
        *guard = Some(app);
    }

    std::thread::spawn(|| unsafe {
        let cls_name = w!("ObsidianIslandClipboardWatcher");
        let wc = WNDCLASSW {
            lpfnWndProc: Some(clip_wnd_proc),
            lpszClassName: cls_name,
            ..Default::default()
        };
        RegisterClassW(&wc);

        let Ok(hwnd) = CreateWindowExW(
            Default::default(),
            cls_name,
            w!("ObsidianClip"),
            Default::default(),
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            None,
            None,
            None,
        ) else {
            return;
        };

        if AddClipboardFormatListener(hwnd).is_err() {
            return;
        }

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, hwnd, 0, 0).into() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

#[tauri::command]
pub fn set_clipboard_enabled(enabled: bool) {
    ENABLED.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
pub fn get_clipboard_history() -> Vec<ClipboardEntry> {
    HISTORY.read().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
pub async fn copy_clipboard_item(id: String) -> bool {
    let item_opt = HISTORY.read().ok().and_then(|g| {
        g.iter()
            .find(|e| e.id == id)
            .map(|e| (e.kind.clone(), e.text.clone(), e.png_bytes.clone(), e.dib_bytes.clone()))
    });
    let Some((kind, text, png_bytes, dib_bytes)) = item_opt else {
        return false;
    };

    tauri::async_runtime::spawn_blocking(move || unsafe {
        if kind == "image" {
            if png_bytes.is_none() && dib_bytes.is_none() {
                return false;
            }
            if !try_open_clipboard(5, 8) {
                return false;
            }
            IGNORE_NEXT.store(true, Ordering::Release);
            let _ = EmptyClipboard();
            let mut wrote = false;
            if let Some(dib) = dib_bytes.as_deref() {
                if set_open_clipboard_bytes(CF_DIB.0 as u32, dib) {
                    wrote = true;
                }
            }
            if let Some(png) = png_bytes.as_deref() {
                let fmt = png_clipboard_format();
                if fmt != 0 && set_open_clipboard_bytes(fmt, png) {
                    wrote = true;
                }
            }
            let _ = CloseClipboard();
            return wrote;
        }

        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let bytes = std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2);
        if !try_open_clipboard(5, 8) {
            return false;
        }
        IGNORE_NEXT.store(true, Ordering::Release);
        let _ = EmptyClipboard();
        let ok = set_open_clipboard_bytes(CF_UNICODETEXT.0 as u32, bytes);
        let _ = CloseClipboard();
        ok
    })
    .await
    .unwrap_or(false)
}

#[tauri::command]
pub async fn stash_clipboard_entry(id: String) -> Option<crate::files::DroppedFileInfo> {
    let item_opt = HISTORY.read().ok().and_then(|g| {
        g.iter()
            .find(|e| e.id == id)
            .map(|e| (e.kind.clone(), e.text.clone(), e.png_bytes.clone(), e.dib_bytes.clone()))
    });
    let (kind, text, png_bytes, dib_bytes) = item_opt?;

    tauri::async_runtime::spawn_blocking(move || {
        if kind == "image" {
            if let Some(png) = png_bytes.as_deref() {
                return crate::files::save_shelf_artifact("Clipboard", "png", png).ok();
            }
            if let Some(dib) = dib_bytes.as_deref() {
                let bmp = dib_to_bmp_bytes(dib)?;
                return crate::files::save_shelf_artifact("Clipboard", "bmp", &bmp).ok();
            }
            return None;
        }

        if text.trim().is_empty() {
            return None;
        }
        crate::files::save_shelf_artifact("Snippet", "txt", text.as_bytes()).ok()
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub fn delete_clipboard_item(app: AppHandle, id: String) {
    if let Ok(mut list) = HISTORY.write() {
        list.retain(|e| e.id != id);
        let _ = app.emit("clipboard-updated", list.clone());
    }
}

#[tauri::command]
pub fn clear_clipboard_history(app: AppHandle) {
    if let Ok(mut list) = HISTORY.write() {
        list.clear();
        let _ = app.emit("clipboard-updated", list.clone());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_24bpp_bottom_up_dib(w: u32, h: u32, bgr: [u8; 3]) -> Vec<u8> {
        let stride = ((w as usize) * 3 + 3) & !3;
        let pixel_bytes = stride * (h as usize);
        let mut dib = vec![0u8; 40 + pixel_bytes];
        dib[0..4].copy_from_slice(&40u32.to_le_bytes());
        dib[4..8].copy_from_slice(&(w as i32).to_le_bytes());
        dib[8..12].copy_from_slice(&(h as i32).to_le_bytes());
        dib[12..14].copy_from_slice(&1u16.to_le_bytes());
        dib[14..16].copy_from_slice(&24u16.to_le_bytes());
        dib[20..24].copy_from_slice(&(pixel_bytes as u32).to_le_bytes());
        for y in 0..(h as usize) {
            for x in 0..(w as usize) {
                let off = 40 + y * stride + x * 3;
                dib[off..off + 3].copy_from_slice(&bgr);
            }
        }
        dib
    }

    fn make_32bpp_top_down_bitfields_dib(w: u32, h: u32) -> Vec<u8> {
        let stride = (w as usize) * 4;
        let pixel_bytes = stride * (h as usize);
        // Header (40) + 3 bitfield masks (12) + pixels
        let mut dib = vec![0u8; 52 + pixel_bytes];
        dib[0..4].copy_from_slice(&40u32.to_le_bytes());
        dib[4..8].copy_from_slice(&(w as i32).to_le_bytes());
        dib[8..12].copy_from_slice(&(-(h as i32)).to_le_bytes()); // top-down negative height
        dib[12..14].copy_from_slice(&1u16.to_le_bytes());
        dib[14..16].copy_from_slice(&32u16.to_le_bytes());
        dib[16..20].copy_from_slice(&BI_BITFIELDS.0.to_le_bytes());
        dib[20..24].copy_from_slice(&(pixel_bytes as u32).to_le_bytes());
        // Red, Green, Blue masks
        dib[40..44].copy_from_slice(&0x00FF_0000u32.to_le_bytes());
        dib[44..48].copy_from_slice(&0x0000_FF00u32.to_le_bytes());
        dib[48..52].copy_from_slice(&0x0000_00FFu32.to_le_bytes());

        // Top row (visual y=0, row 0 in top-down) = solid RED (0xFFFF0000), bottom rows = BLUE (0xFF0000FF)
        for y in 0..(h as usize) {
            let color: u32 = if y < (h as usize) / 2 {
                0xFFFF_0000
            } else {
                0xFF00_00FF
            };
            for x in 0..(w as usize) {
                let off = 52 + y * stride + x * 4;
                dib[off..off + 4].copy_from_slice(&color.to_le_bytes());
            }
        }
        dib
    }

    #[test]
    fn dib_to_bmp_prepends_valid_header_and_bitfield_offset() {
        let dib = make_32bpp_top_down_bitfields_dib(4, 4);
        let bmp = dib_to_bmp_bytes(&dib).expect("bmp");
        assert_eq!(&bmp[0..2], b"BM");
        assert_eq!(u32::from_le_bytes(bmp[2..6].try_into().unwrap()), bmp.len() as u32);
        // 14 file header + 40 info header + 12 bitfield masks = 66
        assert_eq!(u32::from_le_bytes(bmp[10..14].try_into().unwrap()), 66);
    }

    #[test]
    fn dib_thumbnail_preserves_top_down_orientation_and_scale() {
        let dib = make_32bpp_top_down_bitfields_dib(400, 200);
        let (url, w, h) = dib_thumbnail_bmp_data_url(&dib, 100, 100).expect("thumb");
        assert_eq!((w, h), (400, 200));
        assert!(url.starts_with("data:image/bmp;base64,"));
        let b64 = url.strip_prefix("data:image/bmp;base64,").unwrap();
        let out = BASE64.decode(b64).expect("base64");
        let dst_w = i32::from_le_bytes(out[18..22].try_into().unwrap());
        let dst_h = i32::from_le_bytes(out[22..26].try_into().unwrap());
        assert_eq!((dst_w, dst_h), (100, 50));
        // Output BMP is bottom-up 24bpp: row 0 = bottom visual row (BLUE BGR = [255, 0, 0])
        assert_eq!(&out[54..57], &[255, 0, 0]);
        // Top row of output (row 49) = top visual row (RED BGR = [0, 0, 255])
        let stride = (100 * 3 + 3) & !3;
        let top_off = 54 + 49 * stride;
        assert_eq!(&out[top_off..top_off + 3], &[0, 0, 255]);
    }

    #[test]
    fn small_24bpp_dib_encodes_cleanly() {
        let dib = make_24bpp_bottom_up_dib(8, 6, [10, 20, 30]);
        let (url, w, h) = dib_thumbnail_bmp_data_url(&dib, 160, 120).expect("small");
        assert_eq!((w, h), (8, 6));
        assert!(url.starts_with("data:image/bmp;base64,"));
    }

    #[test]
    fn parse_png_dimensions_extracts_ihdr() {
        let mut fake = vec![0u8; 24];
        fake[0..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");
        fake[12..16].copy_from_slice(b"IHDR");
        fake[16..20].copy_from_slice(&1920u32.to_be_bytes());
        fake[20..24].copy_from_slice(&1080u32.to_be_bytes());
        assert_eq!(parse_png_dimensions(&fake), Some((1920, 1080)));
    }
}
