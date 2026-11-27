use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::ffi::OsStr;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, UdpSocket};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use windows::core::{implement, w, HSTRING, PCWSTR};
use windows::Win32::Foundation::{
    BOOL, DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, E_NOTIMPL, HWND, POINT,
    S_OK,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, IDataObject, IDataObject_Impl,
    IEnumFORMATETC, CLSCTX_ALL, COINIT_APARTMENTTHREADED, DVASPECT_CONTENT, FORMATETC, STGMEDIUM,
    TYMED_HGLOBAL,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
};
use windows::Win32::System::Ole::{
    DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, ReleaseStgMedium, CF_HDROP,
    DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_MOVE,
};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::System::SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS};
use windows::Win32::UI::Shell::{
    FileOpenDialog, IFileOpenDialog, ShellExecuteW, DROPFILES, FOS_ALLOWMULTISELECT,
    FOS_FILEMUSTEXIST, FOS_NOCHANGEDIR, SIGDN_FILESYSPATH,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedFileInfo {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub size: u64,
    pub is_dir: bool,
    pub preview: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanShareInfo {
    pub url: String,
    pub qr_svg: String,
    pub file_count: usize,
    pub running: bool,
}

static LAN_STOP_FLAG: LazyLock<Mutex<Option<Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(None));

pub(crate) fn shelf_dir_path() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("ObsidianIsland")
        .join("Shelf")
}

fn to_wide_null(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

fn build_hdrop_bytes(paths: &[String]) -> Vec<u8> {
    let header_size = std::mem::size_of::<DROPFILES>();
    let mut wide_chars: Vec<u16> = Vec::new();
    for p in paths {
        wide_chars.extend(OsStr::new(p).encode_wide());
        wide_chars.push(0);
    }
    wide_chars.push(0);

    let total_bytes = header_size + wide_chars.len() * 2;
    let mut buf = vec![0u8; total_bytes];
    let dropfiles = DROPFILES {
        pFiles: header_size as u32,
        pt: POINT { x: 0, y: 0 },
        fNC: BOOL(0),
        fWide: BOOL(1),
    };
    unsafe {
        std::ptr::copy_nonoverlapping(
            &dropfiles as *const DROPFILES as *const u8,
            buf.as_mut_ptr(),
            header_size,
        );
        std::ptr::copy_nonoverlapping(
            wide_chars.as_ptr() as *const u8,
            buf.as_mut_ptr().add(header_size),
            wide_chars.len() * 2,
        );
    }
    buf
}

fn alloc_hdrop(paths: &[String]) -> Option<windows::Win32::Foundation::HGLOBAL> {
    let bytes = build_hdrop_bytes(paths);
    unsafe {
        let hglobal = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, bytes.len()).ok()?;
        let ptr = GlobalLock(hglobal);
        if ptr.is_null() {
            return None;
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr as *mut u8, bytes.len());
        let _ = GlobalUnlock(hglobal);
        Some(hglobal)
    }
}

#[implement(IDataObject)]
struct FileDropDataObject {
    paths: Vec<String>,
}

impl IDataObject_Impl for FileDropDataObject_Impl {
    fn GetData(&self, pformatetcin: *const FORMATETC) -> windows::core::Result<STGMEDIUM> {
        unsafe {
            if pformatetcin.is_null() {
                return Err(windows::core::Error::from(E_NOTIMPL));
            }
            let fmt = &*pformatetcin;
            if fmt.cfFormat == CF_HDROP.0 as u16 && (fmt.tymed & TYMED_HGLOBAL.0 as u32) != 0 {
                if let Some(hglobal) = alloc_hdrop(&self.paths) {
                    return Ok(STGMEDIUM {
                        tymed: TYMED_HGLOBAL.0 as u32,
                        u: windows::Win32::System::Com::STGMEDIUM_0 { hGlobal: hglobal },
                        pUnkForRelease: std::mem::ManuallyDrop::new(None),
                    });
                }
            }
            Err(windows::core::Error::from(windows::Win32::Foundation::DV_E_FORMATETC))
        }
    }

    fn GetDataHere(
        &self,
        _pformatetc: *const FORMATETC,
        _pmedium: *mut STGMEDIUM,
    ) -> windows::core::Result<()> {
        Err(windows::core::Error::from(E_NOTIMPL))
    }

    fn QueryGetData(&self, pformatetc: *const FORMATETC) -> windows::core::HRESULT {
        unsafe {
            if pformatetc.is_null() {
                return windows::Win32::Foundation::DV_E_FORMATETC;
            }
            let fmt = &*pformatetc;
            if fmt.cfFormat == CF_HDROP.0 as u16
                && fmt.dwAspect == DVASPECT_CONTENT.0
                && (fmt.tymed & TYMED_HGLOBAL.0 as u32) != 0
            {
                S_OK
            } else {
                windows::Win32::Foundation::DV_E_FORMATETC
            }
        }
    }

    fn GetCanonicalFormatEtc(
        &self,
        _pformatectin: *const FORMATETC,
        pformatetcout: *mut FORMATETC,
    ) -> windows::core::HRESULT {
        unsafe {
            if !pformatetcout.is_null() {
                (*pformatetcout).ptd = std::ptr::null_mut();
            }
        }
        windows::Win32::Foundation::DATA_S_SAMEFORMATETC
    }

    fn SetData(
        &self,
        _pformatetc: *const FORMATETC,
        pmedium: *const STGMEDIUM,
        frelease: BOOL,
    ) -> windows::core::Result<()> {
        if frelease.as_bool() && !pmedium.is_null() {
            unsafe {
                let mut m = std::ptr::read(pmedium);
                ReleaseStgMedium(&mut m);
            }
        }
        Ok(())
    }

    fn EnumFormatEtc(&self, _dwdirection: u32) -> windows::core::Result<IEnumFORMATETC> {
        Err(windows::core::Error::from(E_NOTIMPL))
    }

    fn DAdvise(
        &self,
        _pformatetc: *const FORMATETC,
        _advf: u32,
        _padvsink: Option<&windows::Win32::System::Com::IAdviseSink>,
    ) -> windows::core::Result<u32> {
        Err(windows::core::Error::from(E_NOTIMPL))
    }

    fn DUnadvise(&self, _dwconnection: u32) -> windows::core::Result<()> {
        Err(windows::core::Error::from(E_NOTIMPL))
    }

    fn EnumDAdvise(&self) -> windows::core::Result<windows::Win32::System::Com::IEnumSTATDATA> {
        Err(windows::core::Error::from(E_NOTIMPL))
    }
}

#[implement(IDropSource)]
struct SimpleDropSource;

impl IDropSource_Impl for SimpleDropSource_Impl {
    fn QueryContinueDrag(
        &self,
        fescapepressed: BOOL,
        grfkeystate: MODIFIERKEYS_FLAGS,
    ) -> windows::core::HRESULT {
        if fescapepressed.as_bool() {
            return DRAGDROP_S_CANCEL;
        }
        if (grfkeystate & MK_LBUTTON) == MODIFIERKEYS_FLAGS(0) {
            return DRAGDROP_S_DROP;
        }
        S_OK
    }

    fn GiveFeedback(&self, _dweffect: DROPEFFECT) -> windows::core::HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

#[tauri::command]
pub async fn inspect_files(paths: Vec<String>) -> Vec<DroppedFileInfo> {
    tauri::async_runtime::spawn_blocking(move || inspect_files_sync(paths))
        .await
        .unwrap_or_default()
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(b) = u8::from_str_radix(hex_str, 16) {
                    out.push(b);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[tauri::command]
pub async fn stash_dropped_file(request: tauri::ipc::Request<'_>) -> Result<DroppedFileInfo, String> {
    let raw_name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .unwrap_or_else(|| "dropped_file".to_string());

    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        tauri::ipc::InvokeBody::Json(_) => return Err("Expected raw binary body".into()),
    };

    tauri::async_runtime::spawn_blocking(move || {
        let base_dir = shelf_dir_path();
        fs::create_dir_all(&base_dir).map_err(|e| e.to_string())?;

        let clean_name: String = Path::new(&raw_name)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "dropped_file".to_string())
            .chars()
            .map(|c| match c {
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
                _ => c,
            })
            .collect();

        let target = base_dir.join(&clean_name);
        let final_path = if target.exists() {
            let existing_len = fs::metadata(&target).map(|m| m.len()).unwrap_or(u64::MAX);
            if existing_len == bytes.len() as u64 {
                target
            } else {
                let stem = Path::new(&clean_name)
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| "file".to_string());
                let ext = Path::new(&clean_name)
                    .extension()
                    .map(|e| format!(".{}", e.to_string_lossy()))
                    .unwrap_or_default();
                let mut idx = 1u32;
                loop {
                    let cand = base_dir.join(format!("{}-{}{}", stem, idx, ext));
                    if !cand.exists() {
                        break cand;
                    }
                    idx += 1;
                }
            }
        } else {
            target
        };

        fs::write(&final_path, &bytes).map_err(|e| e.to_string())?;
        let path_str = final_path.to_string_lossy().to_string();
        inspect_files_sync(vec![path_str])
            .into_iter()
            .next()
            .ok_or_else(|| "Unable to inspect stashed file".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn save_shelf_artifact(
    prefix: &str,
    ext: &str,
    bytes: &[u8],
) -> Result<DroppedFileInfo, String> {
    let base_dir = shelf_dir_path();
    fs::create_dir_all(&base_dir).map_err(|e| e.to_string())?;
    let epoch = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut candidate = base_dir.join(format!("{}_{}.{}", prefix, epoch, ext));
    let mut seq = 1u32;
    while candidate.exists() {
        candidate = base_dir.join(format!("{}_{}-{}.{}", prefix, epoch, seq, ext));
        seq += 1;
    }
    fs::write(&candidate, bytes).map_err(|e| e.to_string())?;
    let path_str = candidate.to_string_lossy().to_string();
    inspect_files_sync(vec![path_str])
        .into_iter()
        .next()
        .ok_or_else(|| "Unable to inspect saved shelf file".to_string())
}

#[tauri::command]
pub async fn paste_clipboard_to_shelf(
    allow_text: Option<bool>,
) -> Result<Vec<DroppedFileInfo>, String> {
    let allow_text = allow_text.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(payload) = crate::clipboard::read_clipboard_paste_payload(allow_text) else {
            return Ok(Vec::new());
        };
        match payload {
            crate::clipboard::ClipboardPastePayload::Files(paths) => Ok(inspect_files_sync(paths)),
            crate::clipboard::ClipboardPastePayload::Image { png, dib } => {
                if let Some(png_bytes) = png.as_deref() {
                    return save_shelf_artifact("Screenshot", "png", png_bytes).map(|f| vec![f]);
                }
                if let Some(dib_bytes) = dib.as_deref() {
                    let bmp = crate::clipboard::dib_to_bmp_bytes(dib_bytes)
                        .ok_or_else(|| "Unsupported clipboard image format".to_string())?;
                    return save_shelf_artifact("Screenshot", "bmp", &bmp).map(|f| vec![f]);
                }
                Ok(Vec::new())
            }
            crate::clipboard::ClipboardPastePayload::Text(text) => {
                save_shelf_artifact("Pasted", "txt", text.as_bytes()).map(|f| vec![f])
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn inspect_files_sync(paths: Vec<String>) -> Vec<DroppedFileInfo> {
    paths
        .into_iter()
        .filter_map(|p| {
            let path = Path::new(&p);
            let meta = fs::metadata(path).ok()?;
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| p.clone());
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let is_dir = meta.is_dir();
            let size = if is_dir { 0 } else { meta.len() };

            let preview = if !is_dir && size > 0 {
                if size <= 3 * 1024 * 1024 {
                    let mime = match ext.as_str() {
                        "png" => Some("image/png"),
                        "jpg" | "jpeg" => Some("image/jpeg"),
                        "webp" => Some("image/webp"),
                        "gif" => Some("image/gif"),
                        "bmp" => Some("image/bmp"),
                        "svg" => Some("image/svg+xml"),
                        _ => None,
                    };
                    mime.and_then(|m| {
                        fs::read(path)
                            .ok()
                            .map(|bytes| format!("data:{};base64,{}", m, BASE64.encode(bytes)))
                    })
                } else if ext == "bmp" && size <= 32 * 1024 * 1024 {
                    fs::read(path).ok().and_then(|bytes| {
                        crate::clipboard::bmp_thumbnail_data_url(&bytes, 180, 120)
                    })
                } else {
                    None
                }
            } else {
                None
            };

            Some(DroppedFileInfo {
                path: p,
                name,
                ext,
                size,
                is_dir,
                preview,
            })
        })
        .collect()
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

#[tauri::command]
pub async fn zip_shelf_files(paths: Vec<String>) -> Result<DroppedFileInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base_dir = shelf_dir_path();
        fs::create_dir_all(&base_dir).map_err(|e| e.to_string())?;
        let epoch = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let zip_path = base_dir.join(format!("ObsidianDrop_{}.zip", epoch));

        let mut file_entries: Vec<(String, Vec<u8>)> = Vec::new();
        for p_str in paths {
            let p = Path::new(&p_str);
            if p.is_file() {
                if let Ok(data) = fs::read(p) {
                    let name = p
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| "file".to_string());
                    file_entries.push((name, data));
                }
            }
        }
        if file_entries.is_empty() {
            return Err("No valid files to bundle".into());
        }

        let mut out: Vec<u8> = Vec::new();
        let mut central: Vec<u8> = Vec::new();
        let mut count = 0u16;

        for (name, data) in &file_entries {
            let name_bytes = name.as_bytes();
            let crc = crc32(data);
            let len = data.len() as u32;
            let offset = out.len() as u32;

            // Local File Header
            out.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8
            out.extend_from_slice(&0u16.to_le_bytes()); // Stored
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&crc.to_le_bytes());
            out.extend_from_slice(&len.to_le_bytes());
            out.extend_from_slice(&len.to_le_bytes());
            out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name_bytes);
            out.extend_from_slice(data);

            // Central Directory Header
            central.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&0x0800u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&crc.to_le_bytes());
            central.extend_from_slice(&len.to_le_bytes());
            central.extend_from_slice(&len.to_le_bytes());
            central.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u32.to_le_bytes());
            central.extend_from_slice(&offset.to_le_bytes());
            central.extend_from_slice(name_bytes);
            count = count.saturating_add(1);
        }

        let cd_offset = out.len() as u32;
        let cd_size = central.len() as u32;
        out.extend_from_slice(&central);

        // End of Central Directory
        out.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());

        fs::write(&zip_path, &out).map_err(|e| e.to_string())?;
        let zip_str = zip_path.to_string_lossy().to_string();
        inspect_files_sync(vec![zip_str])
            .into_iter()
            .next()
            .ok_or_else(|| "Unable to inspect zip file".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn detect_lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                return addr.ip().to_string();
            }
        }
    }
    "127.0.0.1".to_string()
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[tauri::command]
pub async fn start_lan_share(paths: Vec<String>) -> Result<LanShareInfo, String> {
    let valid_files: Vec<PathBuf> = paths
        .into_iter()
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .collect();
    if valid_files.is_empty() {
        return Err("Drop at least one file first to share over Wi-Fi".into());
    }

    if let Ok(mut guard) = LAN_STOP_FLAG.lock() {
        if let Some(prev) = guard.take() {
            prev.store(true, Ordering::Release);
        }
    }

    let listener = TcpListener::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let _ = listener.set_nonblocking(true);

    let stop = Arc::new(AtomicBool::new(false));
    if let Ok(mut guard) = LAN_STOP_FLAG.lock() {
        *guard = Some(stop.clone());
    }

    let file_count = valid_files.len();
    let lan_ip = detect_lan_ip();
    let url = format!("http://{}:{}/", lan_ip, port);
    let qr_svg = crate::qr::render_qr_svg(&url);

    std::thread::spawn(move || {
        while !stop.load(Ordering::Acquire) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let files_clone = valid_files.clone();
                    std::thread::spawn(move || {
                        let mut buf = [0u8; 2048];
                        let n = stream.read(&mut buf).unwrap_or(0);
                        let req = String::from_utf8_lossy(&buf[..n]);
                        let path = req
                            .lines()
                            .next()
                            .and_then(|l| l.split_whitespace().nth(1))
                            .unwrap_or("/");

                        if let Some(idx_str) = path.strip_prefix("/dl/") {
                            if let Ok(idx) = idx_str.parse::<usize>() {
                                if let Some(fp) = files_clone.get(idx) {
                                    if let Ok(data) = fs::read(fp) {
                                        let name = fp
                                            .file_name()
                                            .map(|n| n.to_string_lossy().to_string())
                                            .unwrap_or_else(|| "file.bin".to_string());
                                        let header = format!(
                                            "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=\"{}\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                            name.replace('"', ""),
                                            data.len()
                                        );
                                        let _ = stream.write_all(header.as_bytes());
                                        let _ = stream.write_all(&data);
                                        return;
                                    }
                                }
                            }
                            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
                            return;
                        }

                        let mut items_html = String::new();
                        for (i, fp) in files_clone.iter().enumerate() {
                            let name = fp
                                .file_name()
                                .map(|n| html_escape(&n.to_string_lossy()))
                                .unwrap_or_else(|| "File".into());
                            let kb = fs::metadata(fp)
                                .map(|m| (m.len() as f64 / 1024.0).max(0.1))
                                .unwrap_or(0.0);
                            items_html.push_str(&format!(
                                r#"<a class="card" href="/dl/{}"><div><div class="name">{}</div><div class="meta">{:.1} KB</div></div><span>Download</span></a>"#,
                                i, name, kb
                            ));
                        }
                        let body = format!(
                            r#"<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Obsidian Drop Share</title><style>body{{margin:0;padding:24px;font-family:-apple-system,Segoe UI,sans-serif;background:#090a0f;color:#f5f7fc}}h1{{font-size:18px;margin:0 0 6px}}p{{font-size:13px;color:#94a3b8;margin:0 0 18px}}.card{{display:flex;justify-content:space-between;align-items:center;padding:14px 16px;margin-bottom:10px;border-radius:14px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#fff;text-decoration:none}}.name{{font-weight:600;font-size:14px}}.meta{{font-size:12px;color:#94a3b8;margin-top:2px}}span{{padding:7px 12px;border-radius:99px;background:#60a5fa;color:#020617;font-size:12px;font-weight:600}}</style></head><body><h1>Obsidian Island Drop</h1><p>Local Wi-Fi transfer ({} file(s))</p>{}</body></html>"#,
                            files_clone.len(),
                            items_html
                        );
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = stream.write_all(resp.as_bytes());
                    });
                }
                Err(_) => std::thread::sleep(Duration::from_millis(80)),
            }
        }
    });

    Ok(LanShareInfo {
        url,
        qr_svg,
        file_count,
        running: true,
    })
}

#[tauri::command]
pub fn stop_lan_share() -> bool {
    if let Ok(mut guard) = LAN_STOP_FLAG.lock() {
        if let Some(prev) = guard.take() {
            prev.store(true, Ordering::Release);
        }
    }
    true
}

#[tauri::command]
pub async fn copy_files_to_clipboard(paths: Vec<String>) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        if paths.is_empty() {
            return false;
        }
        let Some(hglobal) = alloc_hdrop(&paths) else {
            return false;
        };
        unsafe {
            if OpenClipboard(HWND::default()).is_err() {
                return false;
            }
            let _ = EmptyClipboard();
            let res = SetClipboardData(
                CF_HDROP.0 as u32,
                windows::Win32::Foundation::HANDLE(hglobal.0),
            );
            let _ = CloseClipboard();
            res.is_ok()
        }
    })
    .await
    .unwrap_or(false)
}

#[tauri::command]
pub fn start_file_drag(app: tauri::AppHandle, paths: Vec<String>) -> bool {
    let existing: Vec<String> = paths
        .into_iter()
        .filter(|p| Path::new(p).exists())
        .collect();
    if existing.is_empty() {
        return false;
    }
    let _ = app.run_on_main_thread(move || unsafe {
        let _ = OleInitialize(None);
        let data_obj: IDataObject = FileDropDataObject { paths: existing }.into();
        let drop_src: IDropSource = SimpleDropSource.into();
        let mut effect = DROPEFFECT::default();
        let _ = DoDragDrop(
            &data_obj,
            &drop_src,
            DROPEFFECT_COPY | DROPEFFECT_MOVE,
            &mut effect,
        );
    });
    true
}

#[tauri::command]
pub async fn cleanup_shelf_files(paths: Vec<String>) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        let shelf_dir = shelf_dir_path();
        let Ok(canon_shelf) = fs::canonicalize(&shelf_dir) else {
            return true;
        };
        for p in paths {
            if let Ok(canon_file) = fs::canonicalize(&p) {
                if canon_file.starts_with(&canon_shelf) && canon_file != canon_shelf {
                    let _ = fs::remove_file(canon_file);
                }
            }
        }
        true
    })
    .await
    .unwrap_or(false)
}

#[tauri::command]
pub async fn pick_files_dialog() -> Vec<DroppedFileInfo> {
    tauri::async_runtime::spawn_blocking(|| {
        let paths: Vec<String> = unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let Ok(dialog): windows::core::Result<IFileOpenDialog> =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)
            else {
                return Vec::new();
            };

            if let Ok(opts) = dialog.GetOptions() {
                let _ = dialog.SetOptions(
                    opts | FOS_ALLOWMULTISELECT | FOS_FILEMUSTEXIST | FOS_NOCHANGEDIR,
                );
            }
            let _ = dialog.SetTitle(w!("Add files to Obsidian Island shelf"));

            if dialog.Show(HWND::default()).is_err() {
                return Vec::new();
            }

            let Ok(items) = dialog.GetResults() else {
                return Vec::new();
            };
            let count = items.GetCount().unwrap_or(0);
            let mut out = Vec::new();
            for i in 0..count {
                if let Ok(item) = items.GetItemAt(i) {
                    if let Ok(pwstr) = item.GetDisplayName(SIGDN_FILESYSPATH) {
                        let s = pwstr.to_string().unwrap_or_default();
                        CoTaskMemFree(Some(pwstr.0 as *const _));
                        if !s.is_empty() {
                            out.push(s);
                        }
                    }
                }
            }
            out
        };

        inspect_files_sync(paths)
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn open_target(target: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = target.trim();
        if trimmed.is_empty() {
            return false;
        }
        let w_target = HSTRING::from(trimmed);
        unsafe {
            let res = ShellExecuteW(
                HWND::default(),
                w!("open"),
                PCWSTR(w_target.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            );
            (res.0 as isize) > 32
        }
    })
    .await
    .unwrap_or(false)
}

#[tauri::command]
pub async fn reveal_in_explorer(path: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        let arg = format!("/select,\"{}\"", path);
        let w_arg = to_wide_null(&arg);
        unsafe {
            let res = ShellExecuteW(
                HWND::default(),
                w!("open"),
                w!("explorer.exe"),
                PCWSTR(w_arg.as_ptr()),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            );
            (res.0 as isize) > 32
        }
    })
    .await
    .unwrap_or(false)
}

unsafe fn is_lock_workstation_disabled() -> bool {
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER,
        HKEY_LOCAL_MACHINE, KEY_READ,
    };

    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            hive,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System"),
            0,
            KEY_READ,
            &mut hkey,
        ) == ERROR_SUCCESS
        {
            let mut val = 0u32;
            let mut size = std::mem::size_of::<u32>() as u32;
            let err = RegQueryValueExW(
                hkey,
                w!("DisableLockWorkstation"),
                None,
                None,
                Some(&mut val as *mut u32 as *mut u8),
                Some(&mut size),
            );
            let _ = RegCloseKey(hkey);
            if err == ERROR_SUCCESS && val != 0 {
                return true;
            }
        }
    }
    false
}

#[tauri::command]
pub async fn run_system_action(action: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || unsafe {
        let act = action.trim().to_ascii_lowercase();
        match act.as_str() {
            "lock" | "lockpc" => {
                if is_lock_workstation_disabled() {
                    return false;
                }
                let _ = windows::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture();
                if LockWorkStation().is_ok() {
                    return true;
                }
                use std::os::windows::process::CommandExt;
                if std::process::Command::new("rundll32.exe")
                    .args(["user32.dll,LockWorkStation"])
                    .creation_flags(0x08000000)
                    .spawn()
                    .is_ok()
                {
                    return true;
                }
                let res = ShellExecuteW(
                    HWND::default(),
                    w!("open"),
                    w!("rundll32.exe"),
                    w!("user32.dll,LockWorkStation"),
                    PCWSTR::null(),
                    SW_SHOWNORMAL,
                );
                (res.0 as isize) > 32
            }
            "snip" => {
                let res = ShellExecuteW(
                    HWND::default(),
                    w!("open"),
                    w!("ms-screenclip:"),
                    PCWSTR::null(),
                    PCWSTR::null(),
                    SW_SHOWNORMAL,
                );
                (res.0 as isize) > 32
            }
            "taskmgr" => {
                let res = ShellExecuteW(
                    HWND::default(),
                    w!("open"),
                    w!("taskmgr.exe"),
                    PCWSTR::null(),
                    PCWSTR::null(),
                    SW_SHOWNORMAL,
                );
                (res.0 as isize) > 32
            }
            "terminal" => {
                let res = ShellExecuteW(
                    HWND::default(),
                    w!("open"),
                    w!("wt.exe"),
                    PCWSTR::null(),
                    PCWSTR::null(),
                    SW_SHOWNORMAL,
                );
                if (res.0 as isize) > 32 {
                    true
                } else {
                    let res2 = ShellExecuteW(
                        HWND::default(),
                        w!("open"),
                        w!("powershell.exe"),
                        PCWSTR::null(),
                        PCWSTR::null(),
                        SW_SHOWNORMAL,
                    );
                    (res2.0 as isize) > 32
                }
            }
            "settings" => {
                let res = ShellExecuteW(
                    HWND::default(),
                    w!("open"),
                    w!("ms-settings:"),
                    PCWSTR::null(),
                    PCWSTR::null(),
                    SW_SHOWNORMAL,
                );
                (res.0 as isize) > 32
            }
            "explorer" => {
                let res = ShellExecuteW(
                    HWND::default(),
                    w!("open"),
                    w!("explorer.exe"),
                    PCWSTR::null(),
                    PCWSTR::null(),
                    SW_SHOWNORMAL,
                );
                (res.0 as isize) > 32
            }
            _ => false,
        }
    })
    .await
    .unwrap_or(false)
}
