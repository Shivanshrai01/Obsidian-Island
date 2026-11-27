use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{LazyLock, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use windows::core::{interface, w, BSTR, GUID, HRESULT, IUnknown, IUnknown_Vtbl, Interface, PCWSTR, PWSTR, VARIANT};
use windows::UI::Notifications::Management::{
    UserNotificationListener, UserNotificationListenerAccessStatus,
};
use windows::UI::Notifications::{KnownNotificationBindings, NotificationKinds};
use windows::Win32::Devices::DeviceAndDriverInstallation::{
    SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW,
    SetupDiGetDevicePropertyW, DIGCF_ALLCLASSES, DIGCF_PRESENT, SP_DEVINFO_DATA,
};
use windows::Win32::Devices::Display::{
    DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR,
    GetPhysicalMonitorsFromHMONITOR, SetMonitorBrightness, PHYSICAL_MONITOR,
};
use windows::Win32::Devices::HumanInterfaceDevice::{
    HidP_GetUsagesEx, HidP_Input, HIDP_STATUS_SUCCESS, PHIDP_PREPARSED_DATA, USAGE_AND_PAGE,
};
use windows::Win32::Devices::Properties::{
    DEVPKEY_Device_ContainerId, DEVPKEY_Device_FriendlyName, DEVPKEY_NAME, DEVPROPKEY,
    DEVPROPTYPE, DEVPROP_TYPE_BYTE, DEVPROP_TYPE_GUID, DEVPROP_TYPE_STRING,
};
use windows::Win32::Foundation::{
    CloseHandle, GetLastError, SetLastError, ERROR_ACCESS_DENIED, ERROR_SUCCESS, FILETIME, HWND,
    LPARAM, LRESULT, NO_ERROR, RECT, WPARAM,
};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_CLOAK, DWMWA_CLOAKED,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    MONITOR_DEFAULTTOPRIMARY,
};
use windows::Win32::Media::Audio::Endpoints::{
    IAudioEndpointVolume, IAudioEndpointVolumeCallback, IAudioEndpointVolumeCallback_Impl,
};
use windows::Win32::Media::Audio::{
    eCommunications, eConsole, eMultimedia, eRender, AudioSessionStateActive, ERole,
    IAudioSessionControl2, IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator,
    ISimpleAudioVolume, MMDeviceEnumerator, AUDIO_VOLUME_NOTIFICATION_DATA, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoSetProxyBlanket, CoTaskMemFree, CLSCTX_ALL,
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL,
    RPC_C_IMP_LEVEL_IMPERSONATE, STGM_READ,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
use windows::Win32::UI::Shell::PropertiesSystem::PROPERTYKEY;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::Registry::{
    RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
};
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::{
    GetSystemTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
use windows::Win32::System::Wmi::{
    IWbemClassObject, IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY,
    WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_INFINITE,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyState, VK_CAPITAL, VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP,
};
use windows::Win32::UI::Input::{
    GetRawInputData, GetRawInputDeviceInfoW, RegisterRawInputDevices, HRAWINPUT, RAWINPUT,
    RAWINPUTDEVICE, RAWINPUTHEADER, RIDEV_INPUTSINK, RIDI_PREPARSEDDATA, RID_INPUT, RIM_TYPEHID,
    RIM_TYPEKEYBOARD,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, CreateWindowExW, DefWindowProcW, DispatchMessageW, EnumWindows, FindWindowExW,
    GetClassNameW, GetMessageW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsWindowVisible, RegisterClassW, SetWindowPos, SetWindowsHookExW,
    ShowWindow, TranslateMessage, EVENT_OBJECT_CREATE, EVENT_OBJECT_LOCATIONCHANGE,
    EVENT_OBJECT_SHOW, EVENT_OBJECT_UNCLOAKED, HWND_MESSAGE, KBDLLHOOKSTRUCT, MSG, OBJID_WINDOW,
    SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER,
    SW_HIDE, WH_KEYBOARD_LL, WINDOW_EX_STYLE, WINDOW_STYLE, WM_INPUT, WM_KEYDOWN, WM_KEYUP,
    WM_SYSKEYDOWN, WM_SYSKEYUP, WNDCLASSW,
};

enum SysCmd {
    SetVolume(f32),
    ToggleMute,
    SetBrightness(u32),
    SetAppVolume { pid: u32, level: f32 },
    ToggleAppMute { pid: u32 },
    BoundaryKey { is_up: bool },
    BrightnessKey { is_up: bool },
    ExternalBrightness { level: u32 },
    ExternalVolume,
    HardwareVolumeKey { vk: u16 },
    OsdAtBrightnessBoundary,
}

struct CachedWmiBrightness {
    services: IWbemServices,
    instance_path: BSTR,
    in_params_def: IWbemClassObject,
}

static PREV_CPU_TIMES: Mutex<(u64, u64)> = Mutex::new((0, 0));
static CMD_TX: LazyLock<Mutex<Option<Sender<SysCmd>>>> = LazyLock::new(|| Mutex::new(None));
static UI_ACTIVE: AtomicBool = AtomicBool::new(false);
static HIDE_SYSTEM_OSD: AtomicBool = AtomicBool::new(true);
static OSD_HIDE_BLOCKED: AtomicBool = AtomicBool::new(false);
static LAST_SELF_VOL_MS: AtomicU64 = AtomicU64::new(0);
static LAST_SELF_BRIGHT_MS: AtomicU64 = AtomicU64::new(0);
static LAST_LL_VOL_MS: AtomicU64 = AtomicU64::new(0);
static OSD_BURST_UNTIL_MS: AtomicU64 = AtomicU64::new(0);
static KNOWN_OSD_HWNDS: LazyLock<Mutex<Vec<isize>>> = LazyLock::new(|| Mutex::new(Vec::new()));

static SYSTEM_CACHE: LazyLock<RwLock<SystemState>> = LazyLock::new(|| {
    RwLock::new(SystemState {
        volume: 50.0,
        muted: false,
        brightness: None,
        cpu_percent: 0.0,
        ram_percent: 0.0,
        ram_used_gb: 0.0,
        ram_total_gb: 16.0,
        battery_percent: None,
        is_charging: false,
    })
});

static PRIVACY_CACHE: LazyLock<RwLock<PrivacyState>> =
    LazyLock::new(|| RwLock::new(PrivacyState::default()));
static AUDIO_SESSIONS_CACHE: LazyLock<RwLock<Vec<AudioAppSession>>> =
    LazyLock::new(|| RwLock::new(Vec::new()));
static AUDIO_OUTPUTS_CACHE: LazyLock<RwLock<Vec<AudioOutputDevice>>> =
    LazyLock::new(|| RwLock::new(Vec::new()));
static NOTIF_AVAILABLE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutputDevice {
    pub id: String,
    pub name: String,
    pub full_name: String,
    pub kind: String,
    pub is_default: bool,
    pub battery_percent: Option<u8>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SystemState {
    pub volume: f32,
    pub muted: bool,
    pub brightness: Option<u32>,
    pub cpu_percent: f32,
    pub ram_percent: f32,
    pub ram_used_gb: f32,
    pub ram_total_gb: f32,
    pub battery_percent: Option<u8>,
    pub is_charging: bool,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyState {
    pub mic_active: bool,
    pub cam_active: bool,
    pub mic_app: String,
    pub cam_app: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioAppSession {
    pub pid: u32,
    pub name: String,
    pub volume: f32,
    pub muted: bool,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HudEvent {
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub level: Option<f32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastNotification {
    pub id: u32,
    pub app_name: String,
    pub title: String,
    pub body: String,
}

pub fn set_system_ui_active(active: bool) {
    UI_ACTIVE.store(active, Ordering::Relaxed);
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn filetime_to_u64(ft: FILETIME) -> u64 {
    ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
}

fn get_cpu_usage() -> f32 {
    unsafe {
        let mut idle = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        if GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).is_err() {
            return 0.0;
        }
        let idle_t = filetime_to_u64(idle);
        let total_t = filetime_to_u64(kernel) + filetime_to_u64(user);

        let mut prev = PREV_CPU_TIMES.lock().unwrap();
        let (prev_idle, prev_total) = *prev;
        *prev = (idle_t, total_t);

        if prev_total == 0 || total_t <= prev_total {
            return 0.0;
        }
        let idle_diff = idle_t.saturating_sub(prev_idle) as f64;
        let total_diff = total_t.saturating_sub(prev_total) as f64;
        if total_diff <= 0.0 {
            return 0.0;
        }
        (((total_diff - idle_diff) / total_diff) * 100.0).clamp(0.0, 100.0) as f32
    }
}

fn pwstr_to_string_and_free(ptr: PWSTR) -> Option<String> {
    unsafe {
        if ptr.0.is_null() {
            return None;
        }
        let s = ptr.to_string().ok();
        CoTaskMemFree(Some(ptr.0 as *const core::ffi::c_void));
        s
    }
}

fn default_audio_endpoint() -> Option<(String, IAudioEndpointVolume)> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia).ok()?;
        let id = device
            .GetId()
            .ok()
            .and_then(pwstr_to_string_and_free)
            .unwrap_or_default();
        let ep = device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok()?;
        Some((id, ep))
    }
}

#[windows::core::implement(IAudioEndpointVolumeCallback)]
struct EndpointVolumeCallback;

impl IAudioEndpointVolumeCallback_Impl for EndpointVolumeCallback_Impl {
    fn OnNotify(
        &self,
        _pnotify: *mut AUDIO_VOLUME_NOTIFICATION_DATA,
    ) -> windows::core::Result<()> {
        let now = now_ms();
        if now.saturating_sub(LAST_SELF_VOL_MS.load(Ordering::Relaxed)) > 200 {
            if HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
                trigger_osd_suppression_burst(750);
            }
            if let Ok(guard) = CMD_TX.lock() {
                if let Some(tx) = guard.as_ref() {
                    let _ = tx.send(SysCmd::ExternalVolume);
                }
            }
        }
        Ok(())
    }
}

thread_local! {
    static VOL_CB_LOCAL: std::cell::RefCell<Option<(IAudioEndpointVolume, IAudioEndpointVolumeCallback)>> =
        const { std::cell::RefCell::new(None) };
}

fn ensure_current_endpoint(
    ep_cache: &mut Option<IAudioEndpointVolume>,
    ep_id_cache: &mut Option<String>,
    sess_mgr_cache: &mut Option<IAudioSessionManager2>,
) {
    if let Some((cur_id, cur_ep)) = default_audio_endpoint() {
        if ep_cache.is_none() || ep_id_cache.as_deref() != Some(&cur_id) {
            VOL_CB_LOCAL.with(|cell| {
                let mut slot = cell.borrow_mut();
                if let Some((old_ep, old_cb)) = slot.take() {
                    unsafe {
                        let _ = old_ep.UnregisterControlChangeNotify(&old_cb);
                    }
                }
                let cb: IAudioEndpointVolumeCallback = EndpointVolumeCallback.into();
                if unsafe { cur_ep.RegisterControlChangeNotify(&cb) }.is_ok() {
                    *slot = Some((cur_ep.clone(), cb));
                }
            });
            *ep_cache = Some(cur_ep);
            *ep_id_cache = Some(cur_id);
            *sess_mgr_cache = None;
        }
    }
}

fn get_session_manager() -> Option<IAudioSessionManager2> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia).ok()?;
        device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None).ok()
    }
}

#[interface("f8679f50-850a-41cf-9c72-430f290290c8")]
unsafe trait IPolicyConfig: IUnknown {
    fn get_mix_format(&self) -> HRESULT;
    fn get_device_format(&self) -> HRESULT;
    fn reset_device_format(&self) -> HRESULT;
    fn set_device_format(&self) -> HRESULT;
    fn get_processing_period(&self) -> HRESULT;
    fn set_processing_period(&self) -> HRESULT;
    fn get_share_mode(&self) -> HRESULT;
    fn set_share_mode(&self) -> HRESULT;
    fn get_property_value(&self) -> HRESULT;
    fn set_property_value(&self) -> HRESULT;
    fn set_default_endpoint(&self, device_id: PCWSTR, role: ERole) -> HRESULT;
}

const PKEY_DEVICE_FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
    pid: 14,
};
const PKEY_DEVICE_CONTAINER_ID: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x8c7ed206_3f8a_4827_b3ab_ae9e1faefc6c),
    pid: 2,
};
const DEVPKEY_BLUETOOTH_BATTERY: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5),
    pid: 2,
};

fn normalize_bt_stem(raw: &str) -> String {
    let mut s = raw.trim().to_lowercase();
    for suffix in [
        " hands-free ag audio",
        " hands-free ag",
        " hands-free",
        " avrcp transport",
        " stereo",
        " audio",
    ] {
        if let Some(stripped) = s.strip_suffix(suffix) {
            s = stripped.trim().to_string();
        }
    }
    s
}

fn format_guid_bytes_lower(b: &[u8]) -> Option<String> {
    if b.len() < 16 {
        return None;
    }
    let d1 = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
    let d2 = u16::from_le_bytes([b[4], b[5]]);
    let d3 = u16::from_le_bytes([b[6], b[7]]);
    Some(format!(
        "{{{:08x}-{:04x}-{:04x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}}}",
        d1, d2, d3, b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    ))
}

fn read_devnode_string_prop(
    dev_info: windows::Win32::Devices::DeviceAndDriverInstallation::HDEVINFO,
    dev_data: &SP_DEVINFO_DATA,
    key: &DEVPROPKEY,
) -> Option<String> {
    unsafe {
        let mut ptype = DEVPROPTYPE(0);
        let mut buf = [0u8; 512];
        let mut needed = 0u32;
        if SetupDiGetDevicePropertyW(
            dev_info,
            dev_data,
            key,
            &mut ptype,
            Some(&mut buf),
            Some(&mut needed),
            0,
        )
        .is_ok()
            && ptype == DEVPROP_TYPE_STRING
            && needed >= 2
        {
            let byte_len = (needed as usize).min(buf.len());
            let mut u16s = Vec::with_capacity(byte_len / 2);
            for ch in buf[..byte_len].chunks_exact(2) {
                let v = u16::from_le_bytes([ch[0], ch[1]]);
                if v == 0 {
                    break;
                }
                u16s.push(v);
            }
            let s = String::from_utf16_lossy(&u16s).trim().to_string();
            if !s.is_empty() {
                return Some(s);
            }
        }
        None
    }
}

fn collect_bluetooth_batteries() -> (HashMap<String, u8>, HashMap<String, u8>) {
    let mut by_container: HashMap<String, u8> = HashMap::new();
    let mut by_name: HashMap<String, u8> = HashMap::new();

    for enumerator in [w!("BTHENUM"), w!("BTHLE")] {
        unsafe {
            let Ok(dev_info) = SetupDiGetClassDevsW(
                None,
                enumerator,
                HWND::default(),
                DIGCF_ALLCLASSES | DIGCF_PRESENT,
            ) else {
                continue;
            };

            let mut idx = 0u32;
            loop {
                let mut dev_data = SP_DEVINFO_DATA {
                    cbSize: std::mem::size_of::<SP_DEVINFO_DATA>() as u32,
                    ..Default::default()
                };
                if SetupDiEnumDeviceInfo(dev_info, idx, &mut dev_data).is_err() {
                    break;
                }
                idx += 1;

                let mut ptype = DEVPROPTYPE(0);
                let mut bat_buf = [0u8; 8];
                let mut needed = 0u32;
                if SetupDiGetDevicePropertyW(
                    dev_info,
                    &dev_data,
                    &DEVPKEY_BLUETOOTH_BATTERY,
                    &mut ptype,
                    Some(&mut bat_buf),
                    Some(&mut needed),
                    0,
                )
                .is_ok()
                    && ptype == DEVPROP_TYPE_BYTE
                    && needed >= 1
                    && bat_buf[0] <= 100
                {
                    let pct = bat_buf[0];

                    let mut cid_type = DEVPROPTYPE(0);
                    let mut cid_buf = [0u8; 32];
                    let mut cid_needed = 0u32;
                    if SetupDiGetDevicePropertyW(
                        dev_info,
                        &dev_data,
                        &DEVPKEY_Device_ContainerId,
                        &mut cid_type,
                        Some(&mut cid_buf),
                        Some(&mut cid_needed),
                        0,
                    )
                    .is_ok()
                        && cid_type == DEVPROP_TYPE_GUID
                        && cid_needed >= 16
                    {
                        if let Some(cid_str) = format_guid_bytes_lower(&cid_buf[..16]) {
                            by_container.entry(cid_str).or_insert(pct);
                        }
                    }

                    if let Some(name) =
                        read_devnode_string_prop(dev_info, &dev_data, &DEVPKEY_Device_FriendlyName)
                            .or_else(|| read_devnode_string_prop(dev_info, &dev_data, &DEVPKEY_NAME))
                    {
                        let stem = normalize_bt_stem(&name);
                        if !stem.is_empty() {
                            by_name.entry(stem).or_insert(pct);
                        }
                    }
                }
            }
            let _ = SetupDiDestroyDeviceInfoList(dev_info);
        }
    }

    (by_container, by_name)
}

fn short_output_name(full: &str) -> String {
    if let (Some(l), Some(r)) = (full.find('('), full.rfind(')')) {
        if r > l + 1 {
            let inner = full[l + 1..r].trim();
            let low = inner.to_lowercase();
            if low.contains("realtek") {
                return "Realtek Audio".to_string();
            }
            if low.contains("high definition audio") {
                return full[..l].trim().to_string();
            }
            return inner.to_string();
        }
    }
    full.to_string()
}

fn read_device_prop_str(dev: &IMMDevice, key: &PROPERTYKEY) -> Option<String> {
    unsafe {
        let store = dev.OpenPropertyStore(STGM_READ).ok()?;
        let pv = store.GetValue(key).ok()?;
        let bstr = BSTR::try_from(&pv).ok()?;
        let s = bstr.to_string().trim().to_string();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    }
}

pub fn enumerate_audio_outputs() -> Vec<AudioOutputDevice> {
    unsafe {
        let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return Vec::new();
        };

        let default_id = enumerator
            .GetDefaultAudioEndpoint(eRender, eMultimedia)
            .ok()
            .and_then(|d| d.GetId().ok().and_then(pwstr_to_string_and_free))
            .unwrap_or_default();

        let Ok(col) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else {
            return Vec::new();
        };
        let count = col.GetCount().unwrap_or(0);
        let (bt_containers, bt_names) = collect_bluetooth_batteries();

        let mut list = Vec::new();
        for i in 0..count {
            let Ok(dev) = col.Item(i) else {
                continue;
            };
            let Some(id) = dev.GetId().ok().and_then(pwstr_to_string_and_free) else {
                continue;
            };
            let full_name = read_device_prop_str(&dev, &PKEY_DEVICE_FRIENDLY_NAME)
                .unwrap_or_else(|| "Audio Output".to_string());
            let name = short_output_name(&full_name);
            let container_id = read_device_prop_str(&dev, &PKEY_DEVICE_CONTAINER_ID)
                .map(|s| s.to_lowercase());

            let battery_percent = container_id
                .as_ref()
                .and_then(|cid| bt_containers.get(cid).copied())
                .or_else(|| {
                    let norm_short = normalize_bt_stem(&name);
                    bt_names.get(&norm_short).copied().or_else(|| {
                        bt_names
                            .iter()
                            .find(|(k, _)| norm_short.contains(k.as_str()) || k.contains(&norm_short))
                            .map(|(_, &v)| v)
                    })
                });

            let low = full_name.to_lowercase();
            let is_bt = battery_percent.is_some()
                || container_id
                    .as_ref()
                    .map(|cid| bt_containers.contains_key(cid))
                    .unwrap_or(false)
                || low.contains("bluetooth")
                || low.contains("hands-free");

            let kind = if is_bt {
                "bluetooth"
            } else if low.contains("headphone")
                || low.contains("headset")
                || low.contains("earphone")
                || low.contains("buds")
                || low.contains("airpod")
            {
                "headphones"
            } else if low.contains("hdmi")
                || low.contains("displayport")
                || low.contains("nvidia")
                || low.contains("amd high definition")
            {
                "hdmi"
            } else {
                "speaker"
            }
            .to_string();

            list.push(AudioOutputDevice {
                is_default: id == default_id,
                id,
                name,
                full_name,
                kind,
                battery_percent,
            });
        }

        list.sort_by(|a, b| {
            b.is_default
                .cmp(&a.is_default)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        list
    }
}

fn process_name_for_pid(pid: u32) -> String {
    if pid == 0 {
        return "System Sounds".to_string();
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return format!("App {}", pid);
        };
        let mut buf = vec![0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if !ok || len == 0 {
            return format!("App {}", pid);
        }
        let path_str = String::from_utf16_lossy(&buf[..len as usize]);
        Path::new(&path_str)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| format!("App {}", pid))
    }
}

fn enumerate_audio_sessions(mgr: &IAudioSessionManager2) -> Vec<AudioAppSession> {
    unsafe {
        let Ok(enumerator) = mgr.GetSessionEnumerator() else {
            return Vec::new();
        };
        let count = enumerator.GetCount().unwrap_or(0);
        let mut map: HashMap<u32, AudioAppSession> = HashMap::new();

        for i in 0..count {
            let Ok(ctrl) = enumerator.GetSession(i) else {
                continue;
            };
            let active = ctrl.GetState().map(|s| s == AudioSessionStateActive).unwrap_or(false);
            let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                continue;
            };
            let pid = ctrl2.GetProcessId().unwrap_or(0);
            let Ok(vol_ctl) = ctrl.cast::<ISimpleAudioVolume>() else {
                continue;
            };
            let volume = vol_ctl
                .GetMasterVolume()
                .map(|v| (v * 100.0).round().clamp(0.0, 100.0))
                .unwrap_or(100.0);
            let muted = vol_ctl.GetMute().map(|m| m.as_bool()).unwrap_or(false);

            map.entry(pid)
                .and_modify(|existing| {
                    existing.active |= active;
                    if active {
                        existing.volume = volume;
                        existing.muted = muted;
                    }
                })
                .or_insert_with(|| AudioAppSession {
                    pid,
                    name: process_name_for_pid(pid),
                    volume,
                    muted,
                    active,
                });
        }

        let mut list: Vec<AudioAppSession> = map
            .into_values()
            .filter(|s| s.active || s.pid != 0)
            .collect();
        list.sort_by(|a, b| {
            b.active
                .cmp(&a.active)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        list
    }
}

fn update_app_session_volume(mgr: &IAudioSessionManager2, target_pid: u32, set_vol: Option<f32>, toggle_mute: bool) {
    unsafe {
        let Ok(enumerator) = mgr.GetSessionEnumerator() else {
            return;
        };
        let count = enumerator.GetCount().unwrap_or(0);
        for i in 0..count {
            let Ok(ctrl) = enumerator.GetSession(i) else {
                continue;
            };
            let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                continue;
            };
            if ctrl2.GetProcessId().unwrap_or(u32::MAX) != target_pid {
                continue;
            }
            if let Ok(vol_ctl) = ctrl.cast::<ISimpleAudioVolume>() {
                if let Some(level) = set_vol {
                    let _ = vol_ctl.SetMute(false, std::ptr::null());
                    let _ = vol_ctl.SetMasterVolume((level / 100.0).clamp(0.0, 1.0), std::ptr::null());
                }
                if toggle_mute {
                    let cur = vol_ctl.GetMute().map(|m| m.as_bool()).unwrap_or(false);
                    let _ = vol_ctl.SetMute(!cur, std::ptr::null());
                }
            }
        }
    }
}

fn read_reg_u64(hkey: HKEY, name: windows::core::PCWSTR) -> Option<u64> {
    unsafe {
        let mut val = 0u64;
        let mut size = std::mem::size_of::<u64>() as u32;
        let err = RegQueryValueExW(
            hkey,
            name,
            None,
            None,
            Some(&mut val as *mut u64 as *mut u8),
            Some(&mut size),
        );
        if err == ERROR_SUCCESS && size == 8 {
            Some(val)
        } else {
            None
        }
    }
}

fn clean_capability_app_name(subkey_name: &str) -> String {
    let base = subkey_name.rsplit('#').next().unwrap_or(subkey_name);
    let clean = if base.len() >= 4 && base.as_bytes()[base.len() - 4..].eq_ignore_ascii_case(b".exe") {
        &base[..base.len() - 4]
    } else {
        base.split('_').next().unwrap_or(base)
    };
    clean.to_string()
}

#[derive(Default, Clone)]
struct LiveSensorCamState {
    started: bool,
    received_report: bool,
    active: bool,
    app: String,
}

fn live_sensor_cam() -> &'static std::sync::Mutex<LiveSensorCamState> {
    static STATE: std::sync::OnceLock<std::sync::Mutex<LiveSensorCamState>> =
        std::sync::OnceLock::new();
    STATE.get_or_init(|| std::sync::Mutex::new(LiveSensorCamState::default()))
}

fn collect_process_snapshot() -> (HashMap<u32, String>, std::collections::HashSet<String>) {
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    let mut by_pid = HashMap::new();
    let mut stems_lower = std::collections::HashSet::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return (by_pid, stems_lower);
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let nul = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let exe = String::from_utf16_lossy(&entry.szExeFile[..nul]);
                let stem = Path::new(&exe)
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| exe.clone());
                if !stem.is_empty() {
                    stems_lower.insert(stem.to_lowercase());
                    if entry.th32ProcessID != 0 {
                        by_pid.entry(entry.th32ProcessID).or_insert(stem);
                    }
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    (by_pid, stems_lower)
}

#[windows::core::implement(
    windows::Win32::Media::MediaFoundation::IMFSensorActivitiesReportCallback
)]
struct SensorActivityCallback;

impl windows::Win32::Media::MediaFoundation::IMFSensorActivitiesReportCallback_Impl
    for SensorActivityCallback_Impl
{
    fn OnActivitiesReport(
        &self,
        sensoractivitiesreport: Option<
            &windows::Win32::Media::MediaFoundation::IMFSensorActivitiesReport,
        >,
    ) -> windows::core::Result<()> {
        let Some(report) = sensoractivitiesreport else {
            return Ok(());
        };
        let mut active = false;
        let mut best_app = String::new();
        let mut pid_cache: Option<HashMap<u32, String>> = None;

        unsafe {
            let count = report.GetCount().unwrap_or(0);
            for i in 0..count {
                let Ok(act) = report.GetActivityReport(i) else {
                    continue;
                };
                let mut name_buf = [0u16; 260];
                let mut written = 0u32;
                let dev_name = if act.GetFriendlyName(&mut name_buf, &mut written).is_ok() {
                    let end = name_buf
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(name_buf.len());
                    String::from_utf16_lossy(&name_buf[..end])
                        .trim()
                        .to_string()
                } else {
                    String::new()
                };

                let proc_count = act.GetProcessCount().unwrap_or(0);
                for j in 0..proc_count {
                    let Ok(proc_act) = act.GetProcessActivity(j) else {
                        continue;
                    };
                    let streaming = proc_act
                        .GetStreamingState()
                        .map(|b| b.as_bool())
                        .unwrap_or(false);
                    if !streaming {
                        continue;
                    }
                    active = true;
                    let pid = proc_act.GetProcessId().unwrap_or(0);
                    let candidate = if pid != 0 {
                        let direct = process_name_for_pid(pid);
                        if !direct.starts_with("App ") {
                            direct
                        } else {
                            let map = pid_cache.get_or_insert_with(|| collect_process_snapshot().0);
                            map.get(&pid).cloned().unwrap_or_else(|| {
                                if !dev_name.is_empty() {
                                    dev_name.clone()
                                } else {
                                    direct
                                }
                            })
                        }
                    } else if !dev_name.is_empty() {
                        dev_name.clone()
                    } else {
                        "Camera".to_string()
                    };

                    if best_app.is_empty()
                        || (best_app.starts_with("App ") && !candidate.starts_with("App "))
                    {
                        best_app = candidate;
                    }
                }
            }
        }

        if let Ok(mut guard) = live_sensor_cam().lock() {
            guard.received_report = true;
            guard.active = active;
            guard.app = if active {
                if best_app.is_empty() {
                    "Camera".to_string()
                } else {
                    best_app
                }
            } else {
                String::new()
            };
        }
        Ok(())
    }
}

fn ensure_sensor_monitor_started() {
    static MONITOR_ONCE: std::sync::Once = std::sync::Once::new();
    MONITOR_ONCE.call_once(|| {
        let _ = std::thread::Builder::new()
            .name("privacy-sensor-monitor".to_string())
            .spawn(|| unsafe {
                use windows::core::{w, Interface, PCSTR};
                use windows::Win32::Media::MediaFoundation::{
                    IMFSensorActivitiesReportCallback, IMFSensorActivityMonitor,
                    MFSTARTUP_NOSOCKET, MF_VERSION,
                };
                use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
                use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

                // Dynamically load Media Foundation DLLs so Windows N SKUs without
                // the Media Feature Pack do not fail EXE startup.
                let Ok(mfplat) = LoadLibraryW(w!("mfplat.dll")) else {
                    return;
                };
                let Ok(mfsg) = LoadLibraryW(w!("mfsensorgroup.dll")) else {
                    return;
                };
                let Some(mf_startup_fn) =
                    GetProcAddress(mfplat, PCSTR(b"MFStartup\0".as_ptr()))
                else {
                    return;
                };
                let Some(mf_create_mon_fn) =
                    GetProcAddress(mfsg, PCSTR(b"MFCreateSensorActivityMonitor\0".as_ptr()))
                else {
                    return;
                };

                type FnMfStartup = unsafe extern "system" fn(u32, u32) -> windows::core::HRESULT;
                type FnMfCreateSensorActivityMonitor = unsafe extern "system" fn(
                    *mut core::ffi::c_void,
                    *mut *mut core::ffi::c_void,
                ) -> windows::core::HRESULT;

                let mf_startup: FnMfStartup = std::mem::transmute(mf_startup_fn);
                let mf_create_mon: FnMfCreateSensorActivityMonitor =
                    std::mem::transmute(mf_create_mon_fn);

                if mf_startup(MF_VERSION, MFSTARTUP_NOSOCKET).is_err() {
                    return;
                }

                let cb: IMFSensorActivitiesReportCallback = SensorActivityCallback.into();
                let mut raw_mon: *mut core::ffi::c_void = std::ptr::null_mut();
                if mf_create_mon(cb.as_raw(), &mut raw_mon).is_err() || raw_mon.is_null() {
                    return;
                }
                let monitor = IMFSensorActivityMonitor::from_raw(raw_mon);
                if monitor.Start().is_err() {
                    return;
                }
                if let Ok(mut guard) = live_sensor_cam().lock() {
                    guard.started = true;
                }

                let _keep_alive = (monitor, cb, mfplat, mfsg);
                loop {
                    std::thread::park();
                }
            });
    });
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum LiveProbe {
    Active(String),
    Idle,
    Unavailable,
}

fn poll_live_sensor_camera_status() -> LiveProbe {
    static FIRST_WAIT: std::sync::Once = std::sync::Once::new();
    ensure_sensor_monitor_started();
    FIRST_WAIT.call_once(|| {
        for _ in 0..6 {
            let ready = live_sensor_cam()
                .lock()
                .map(|g| g.started && g.received_report)
                .unwrap_or(false);
            if ready {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    });
    let Ok(guard) = live_sensor_cam().lock() else {
        return LiveProbe::Unavailable;
    };
    if !guard.started || !guard.received_report {
        return LiveProbe::Unavailable;
    }
    if guard.active {
        LiveProbe::Active(if guard.app.is_empty() {
            "Camera".to_string()
        } else {
            guard.app.clone()
        })
    } else {
        LiveProbe::Idle
    }
}

fn poll_live_capture_mic_status() -> LiveProbe {
    use windows::Win32::Media::Audio::eCapture;
    unsafe {
        let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return LiveProbe::Unavailable;
        };
        let Ok(col) = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) else {
            return LiveProbe::Unavailable;
        };
        let count = col.GetCount().unwrap_or(0);
        let mut pid_cache: Option<HashMap<u32, String>> = None;
        let mut fallback: Option<String> = None;

        for i in 0..count {
            let Ok(dev) = col.Item(i) else {
                continue;
            };
            let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(sess_enum) = mgr.GetSessionEnumerator() else {
                continue;
            };
            let scount = sess_enum.GetCount().unwrap_or(0);
            for j in 0..scount {
                let Ok(ctrl) = sess_enum.GetSession(j) else {
                    continue;
                };
                if !ctrl
                    .GetState()
                    .map(|s| s == AudioSessionStateActive)
                    .unwrap_or(false)
                {
                    continue;
                }
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let pid = ctrl2.GetProcessId().unwrap_or(0);
                if pid == 0 {
                    continue;
                }
                let direct = process_name_for_pid(pid);
                let name = if !direct.starts_with("App ") {
                    direct
                } else {
                    let map = pid_cache.get_or_insert_with(|| collect_process_snapshot().0);
                    map.get(&pid).cloned().unwrap_or(direct)
                };
                if !name.starts_with("App ") {
                    return LiveProbe::Active(name);
                }
                if fallback.is_none() {
                    fallback = Some(name);
                }
            }
        }
        match fallback {
            Some(app) => LiveProbe::Active(app),
            None => LiveProbe::Idle,
        }
    }
}

fn scan_consent_hive(
    hive: HKEY,
    subkey_path: &str,
    is_non_packaged: bool,
    running_stems: &mut Option<std::collections::HashSet<String>>,
) -> Option<String> {
    unsafe {
        let wide: Vec<u16> = subkey_path.encode_utf16().chain(std::iter::once(0)).collect();
        let mut root = HKEY::default();
        if RegOpenKeyExW(
            hive,
            windows::core::PCWSTR(wide.as_ptr()),
            0,
            KEY_READ,
            &mut root,
        ) != ERROR_SUCCESS
        {
            return None;
        }

        let mut found: Option<String> = None;
        let mut idx = 0u32;
        loop {
            let mut name_buf = vec![0u16; 256];
            let mut name_len = name_buf.len() as u32;
            let err = RegEnumKeyExW(
                root,
                idx,
                PWSTR(name_buf.as_mut_ptr()),
                &mut name_len,
                None,
                PWSTR::null(),
                None,
                None,
            );
            if err != ERROR_SUCCESS {
                break;
            }
            idx += 1;
            let sub_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
            if sub_name == "NonPackaged" {
                let nested = format!("{}\\NonPackaged", subkey_path);
                if let Some(app) = scan_consent_hive(hive, &nested, true, running_stems) {
                    found = Some(app);
                    break;
                }
                continue;
            }
            let child_wide: Vec<u16> = sub_name.encode_utf16().chain(std::iter::once(0)).collect();
            let mut child = HKEY::default();
            if RegOpenKeyExW(
                root,
                windows::core::PCWSTR(child_wide.as_ptr()),
                0,
                KEY_READ,
                &mut child,
            ) == ERROR_SUCCESS
            {
                let start = read_reg_u64(child, w!("LastUsedTimeStart")).unwrap_or(0);
                let stop = read_reg_u64(child, w!("LastUsedTimeStop")).unwrap_or(1);
                let _ = RegCloseKey(child);
                if start > 0 && stop == 0 {
                    let app = clean_capability_app_name(&sub_name);
                    if is_non_packaged {
                        let stems =
                            running_stems.get_or_insert_with(|| collect_process_snapshot().1);
                        if !stems.contains(&app.to_lowercase()) {
                            continue;
                        }
                    }
                    found = Some(app);
                    break;
                }
            }
        }
        let _ = RegCloseKey(root);
        found
    }
}

fn scan_consent_hives(subkey_path: &str) -> Option<String> {
    let mut running_stems: Option<std::collections::HashSet<String>> = None;
    scan_consent_hive(HKEY_CURRENT_USER, subkey_path, false, &mut running_stems).or_else(|| {
        scan_consent_hive(
            windows::Win32::System::Registry::HKEY_LOCAL_MACHINE,
            subkey_path,
            false,
            &mut running_stems,
        )
    })
}

fn scan_consent_subkey(subkey_path: &str) -> Option<String> {
    scan_consent_hives(subkey_path)
}

fn poll_privacy_once() -> PrivacyState {
    let mic_app = match poll_live_capture_mic_status() {
        LiveProbe::Active(app) => Some(app),
        LiveProbe::Idle => None,
        LiveProbe::Unavailable => scan_consent_subkey(
            "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone",
        ),
    };
    let cam_app = match poll_live_sensor_camera_status() {
        LiveProbe::Active(app) => Some(app),
        LiveProbe::Idle => None,
        LiveProbe::Unavailable => scan_consent_subkey(
            "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam",
        ),
    };
    PrivacyState {
        mic_active: mic_app.is_some(),
        cam_active: cam_app.is_some(),
        mic_app: mic_app.unwrap_or_default(),
        cam_app: cam_app.unwrap_or_default(),
    }
}

fn connect_wmi_root() -> Option<IWbemServices> {
    unsafe {
        let locator: IWbemLocator =
            CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER).ok()?;
        let services = locator
            .ConnectServer(
                &BSTR::from("ROOT\\WMI"),
                &BSTR::new(),
                &BSTR::new(),
                &BSTR::new(),
                0,
                &BSTR::new(),
                None,
            )
            .ok()?;
        let _ = CoSetProxyBlanket(
            &services,
            10,
            0,
            None,
            RPC_C_AUTHN_LEVEL_CALL,
            RPC_C_IMP_LEVEL_IMPERSONATE,
            None,
            EOAC_NONE,
        );
        Some(services)
    }
}

fn prepare_wmi_brightness(services: &IWbemServices) -> Option<CachedWmiBrightness> {
    unsafe {
        let enumerator = services
            .ExecQuery(
                &BSTR::from("WQL"),
                &BSTR::from("SELECT __PATH FROM WmiMonitorBrightnessMethods"),
                WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                None,
            )
            .ok()?;

        let mut objs: [Option<IWbemClassObject>; 1] = [None];
        let mut returned = 0u32;
        if enumerator
            .Next(WBEM_INFINITE, &mut objs, &mut returned)
            .is_err()
            || returned == 0
        {
            return None;
        }
        let instance = objs[0].as_ref()?;
        let mut path_var = VARIANT::default();
        if instance
            .Get(w!("__PATH"), 0, &mut path_var, None, None)
            .is_err()
        {
            return None;
        }
        let instance_path = BSTR::try_from(&path_var).ok()?;

        let mut class_obj: Option<IWbemClassObject> = None;
        services
            .GetObject(
                &BSTR::from("WmiMonitorBrightnessMethods"),
                Default::default(),
                None,
                Some(&mut class_obj),
                None,
            )
            .ok()?;
        let class_obj = class_obj?;

        let mut in_params_def: Option<IWbemClassObject> = None;
        class_obj
            .GetMethod(
                w!("WmiSetBrightness"),
                0,
                &mut in_params_def,
                std::ptr::null_mut(),
            )
            .ok()?;
        let in_params_def = in_params_def?;

        Some(CachedWmiBrightness {
            services: services.clone(),
            instance_path,
            in_params_def,
        })
    }
}

fn get_wmi_brightness(services: &IWbemServices) -> Option<u32> {
    unsafe {
        let enumerator = services
            .ExecQuery(
                &BSTR::from("WQL"),
                &BSTR::from("SELECT CurrentBrightness FROM WmiMonitorBrightness"),
                WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                None,
            )
            .ok()?;

        let mut objs: [Option<IWbemClassObject>; 1] = [None];
        let mut returned = 0u32;
        if enumerator
            .Next(WBEM_INFINITE, &mut objs, &mut returned)
            .is_ok()
            && returned > 0
        {
            if let Some(obj) = &objs[0] {
                let mut val = VARIANT::default();
                if obj
                    .Get(w!("CurrentBrightness"), 0, &mut val, None, None)
                    .is_ok()
                {
                    if let Ok(b) = i32::try_from(&val) {
                        return Some(b.clamp(0, 100) as u32);
                    }
                }
            }
        }
        None
    }
}

fn exec_cached_wmi_brightness(cached: &CachedWmiBrightness, level: u32) -> bool {
    unsafe {
        let Ok(in_params) = cached.in_params_def.SpawnInstance(0) else {
            return false;
        };
        let timeout_var = VARIANT::from(0i32);
        let brightness_var = VARIANT::from(level.min(100) as u8);
        if in_params.Put(w!("Timeout"), 0, &timeout_var, 0).is_err() {
            return false;
        }
        if in_params
            .Put(w!("Brightness"), 0, &brightness_var, 0)
            .is_err()
        {
            return false;
        }
        cached
            .services
            .ExecMethod(
                &cached.instance_path,
                &BSTR::from("WmiSetBrightness"),
                Default::default(),
                None,
                &in_params,
                None,
                None,
            )
            .is_ok()
    }
}

fn get_ddcci_brightness() -> Option<u32> {
    unsafe {
        let hmon = MonitorFromWindow(HWND::default(), MONITOR_DEFAULTTOPRIMARY);
        let mut count = 0u32;
        if GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count).is_err() || count == 0 {
            return None;
        }
        let mut monitors = vec![PHYSICAL_MONITOR::default(); count as usize];
        if GetPhysicalMonitorsFromHMONITOR(hmon, &mut monitors).is_err() {
            return None;
        }
        let mut min_b = 0u32;
        let mut cur_b = 0u32;
        let mut max_b = 100u32;
        let ok = GetMonitorBrightness(
            monitors[0].hPhysicalMonitor,
            &mut min_b,
            &mut cur_b,
            &mut max_b,
        ) != 0;
        let _ = DestroyPhysicalMonitors(&monitors);
        if ok && max_b > min_b {
            Some(((cur_b - min_b) * 100) / (max_b - min_b))
        } else {
            None
        }
    }
}

fn set_ddcci_brightness(level: u32) -> bool {
    unsafe {
        let hmon = MonitorFromWindow(HWND::default(), MONITOR_DEFAULTTOPRIMARY);
        let mut count = 0u32;
        if GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count).is_err() || count == 0 {
            return false;
        }
        let mut monitors = vec![PHYSICAL_MONITOR::default(); count as usize];
        if GetPhysicalMonitorsFromHMONITOR(hmon, &mut monitors).is_err() {
            return false;
        }
        let mut min_b = 0u32;
        let mut cur_b = 0u32;
        let mut max_b = 100u32;
        let mut success = false;
        if GetMonitorBrightness(
            monitors[0].hPhysicalMonitor,
            &mut min_b,
            &mut cur_b,
            &mut max_b,
        ) != 0
            && max_b > min_b
        {
            let target = min_b + ((level.min(100) * (max_b - min_b)) / 100);
            success = SetMonitorBrightness(monitors[0].hPhysicalMonitor, target) != 0;
        }
        let _ = DestroyPhysicalMonitors(&monitors);
        success
    }
}

fn poll_system_once(
    ep_cache: &mut Option<IAudioEndpointVolume>,
    ep_id_cache: &mut Option<String>,
    sess_mgr_cache: &mut Option<IAudioSessionManager2>,
    wmi_cache: &mut Option<IWbemServices>,
    check_ddcci: bool,
    refresh_ep: bool,
    prev_brightness: Option<u32>,
) -> SystemState {
    if refresh_ep || ep_cache.is_none() {
        ensure_current_endpoint(ep_cache, ep_id_cache, sess_mgr_cache);
    }

    let (fallback_vol, fallback_muted) = SYSTEM_CACHE
        .read()
        .map(|g| (g.volume, g.muted))
        .unwrap_or((50.0, false));

    let (volume, muted) = if let Some(ep) = ep_cache.as_ref() {
        unsafe {
            match (ep.GetMasterVolumeLevelScalar(), ep.GetMute()) {
                (Ok(v), Ok(m)) => ((v * 100.0).round().clamp(0.0, 100.0), m.as_bool()),
                _ => {
                    *ep_cache = None;
                    (fallback_vol, fallback_muted)
                }
            }
        }
    } else {
        (fallback_vol, fallback_muted)
    };

    if wmi_cache.is_none() {
        *wmi_cache = connect_wmi_root();
    }
    let brightness = wmi_cache
        .as_ref()
        .and_then(get_wmi_brightness)
        .or_else(|| {
            if check_ddcci {
                get_ddcci_brightness()
            } else {
                prev_brightness
            }
        });

    let cpu_percent = get_cpu_usage();

    let mut mem = MEMORYSTATUSEX::default();
    mem.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
    let (ram_percent, ram_used_gb, ram_total_gb) = unsafe {
        if GlobalMemoryStatusEx(&mut mem).is_ok() {
            let total = mem.ullTotalPhys as f32 / (1024.0 * 1024.0 * 1024.0);
            let avail = mem.ullAvailPhys as f32 / (1024.0 * 1024.0 * 1024.0);
            let used = (total - avail).max(0.0);
            (mem.dwMemoryLoad as f32, used, total)
        } else {
            (0.0, 0.0, 0.0)
        }
    };

    let mut power = SYSTEM_POWER_STATUS::default();
    let (battery_percent, is_charging) = unsafe {
        if GetSystemPowerStatus(&mut power).is_ok()
            && (power.BatteryFlag & 128) == 0
            && power.BatteryFlag != 255
            && power.BatteryLifePercent <= 100
        {
            (
                Some(power.BatteryLifePercent),
                power.ACLineStatus == 1 || (power.BatteryFlag & 8) != 0,
            )
        } else {
            (None, false)
        }
    };

    SystemState {
        volume,
        muted,
        brightness,
        cpu_percent,
        ram_percent,
        ram_used_gb,
        ram_total_gb,
        battery_percent,
        is_charging,
    }
}

fn spawn_notification_listener(app: AppHandle) {
    std::thread::spawn(move || {
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let Ok(listener) = UserNotificationListener::Current() else {
            NOTIF_AVAILABLE.store(false, Ordering::Relaxed);
            return;
        };
        let Ok(access) = listener.RequestAccessAsync().and_then(|op| op.get()) else {
            NOTIF_AVAILABLE.store(false, Ordering::Relaxed);
            return;
        };
        if access != UserNotificationListenerAccessStatus::Allowed {
            NOTIF_AVAILABLE.store(false, Ordering::Relaxed);
            return;
        }
        NOTIF_AVAILABLE.store(true, Ordering::Relaxed);

        let mut seen: HashSet<u32> = HashSet::new();
        if let Ok(initial) = listener
            .GetNotificationsAsync(NotificationKinds::Toast)
            .and_then(|op| op.get())
        {
            let count = initial.Size().unwrap_or(0);
            for i in 0..count {
                if let Ok(n) = initial.GetAt(i) {
                    if let Ok(id) = n.Id() {
                        seen.insert(id);
                    }
                }
            }
        }

        loop {
            std::thread::sleep(Duration::from_millis(1600));
            let Ok(list) = listener
                .GetNotificationsAsync(NotificationKinds::Toast)
                .and_then(|op| op.get())
            else {
                continue;
            };
            let count = list.Size().unwrap_or(0);
            for i in 0..count {
                let Ok(n) = list.GetAt(i) else {
                    continue;
                };
                let Ok(id) = n.Id() else {
                    continue;
                };
                if seen.contains(&id) {
                    continue;
                }
                seen.insert(id);

                let app_name = n
                    .AppInfo()
                    .and_then(|ai| ai.DisplayInfo())
                    .and_then(|di| di.DisplayName())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|_| "Notification".to_string());

                let mut title = String::new();
                let mut body = String::new();
                if let Ok(toast_binding_name) = KnownNotificationBindings::ToastGeneric() {
                    if let Ok(notif) = n.Notification() {
                        if let Ok(visual) = notif.Visual() {
                            if let Ok(binding) = visual.GetBinding(&toast_binding_name) {
                                if let Ok(texts) = binding.GetTextElements() {
                                    let t_cnt = texts.Size().unwrap_or(0);
                                    if t_cnt > 0 {
                                        if let Ok(t0) = texts.GetAt(0).and_then(|e| e.Text()) {
                                            title = t0.to_string();
                                        }
                                    }
                                    if t_cnt > 1 {
                                        if let Ok(t1) = texts.GetAt(1).and_then(|e| e.Text()) {
                                            body = t1.to_string();
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                let _ = app.emit(
                    "toast-notification",
                    ToastNotification {
                        id,
                        app_name,
                        title,
                        body,
                    },
                );
            }
            if seen.len() > 250 {
                seen.clear();
            }
        }
    });
}

thread_local! {
    static HOOK_CMD_TX: std::cell::RefCell<Option<Sender<SysCmd>>> = const { std::cell::RefCell::new(None) };
}

fn process_basename_lower(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return None;
        };
        let mut buf = [0u16; 520];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(handle);
        if !ok || len == 0 {
            return None;
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        Path::new(&full)
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
    }
}

fn osd_burst_signal() -> &'static (Mutex<()>, std::sync::Condvar) {
    static SIG: std::sync::OnceLock<(Mutex<()>, std::sync::Condvar)> =
        std::sync::OnceLock::new();
    SIG.get_or_init(|| (Mutex::new(()), std::sync::Condvar::new()))
}

unsafe fn is_hwnd_cloaked(hwnd: HWND) -> bool {
    let mut cloaked = 0i32;
    DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        &mut cloaked as *mut i32 as *mut _,
        std::mem::size_of::<i32>() as u32,
    )
    .is_ok()
        && cloaked != 0
}

unsafe fn is_native_osd_window(hwnd: HWND) -> bool {
    if !IsWindowVisible(hwnd).as_bool() || is_hwnd_cloaked(hwnd) {
        return false;
    }

    let mut cls_buf = [0u16; 128];
    let cls_len = GetClassNameW(hwnd, &mut cls_buf);
    if cls_len <= 0 {
        return false;
    }
    let cls = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
    if matches!(
        cls.as_str(),
        "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Progman"
            | "WorkerW"
            | "ControlCenterWindow"
            | "NotificationCenter"
            | "TopLevelWindowForOverflowXamlIsland"
            | "TaskSwitchingWnd"
            | "MultitaskingViewFrame"
            | "ApplicationFrameWindow"
            | "CabinetWClass"
            | "ExploreWClass"
            | "tooltips_class32"
            | "#32768"
            | "IME"
            | "MSCTFIME UI"
    ) {
        return false;
    }

    let mut rect = RECT::default();
    if GetWindowRect(hwnd, &mut rect).is_err() {
        return false;
    }
    let w = rect.right - rect.left;
    let h = rect.bottom - rect.top;
    if !(80..=940).contains(&w) || !(24..=360).contains(&h) {
        return false;
    }

    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    let pname = process_basename_lower(pid);
    let known_proc = pname
        .as_deref()
        .is_some_and(|p| p == "explorer.exe" || p == "shellhost.exe" || p == "shellexperiencehost.exe");
    let explicit_osd_cls = cls == "NativeHWNDHost"
        || cls == "XamlExplorerHostIslandWindow"
        || cls == "DesktopWindowXamlSource"
        || cls.starts_with("ShellHost");
    if !known_proc && !(pname.is_none() && explicit_osd_cls) {
        return false;
    }

    let mut title_buf = [0u16; 128];
    let title_len = GetWindowTextW(hwnd, &mut title_buf);
    if title_len > 0 {
        let title_low =
            String::from_utf16_lossy(&title_buf[..title_len as usize]).to_ascii_lowercase();
        if matches!(
            title_low.as_str(),
            "start"
                | "search"
                | "quick settings"
                | "control center"
                | "notification center"
                | "widgets"
                | "task view"
                | "task switcher"
                | "action center"
                | "emoji"
        ) {
            return false;
        }
    }

    let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
    let mut mi = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
        return false;
    }
    let mon = mi.rcMonitor;
    let mon_w = mon.right - mon.left;
    let mon_h = mon.bottom - mon.top;
    let win_cx = (rect.left + rect.right) / 2;
    let mon_cx = (mon.left + mon.right) / 2;
    let mon_mid_y = (mon.top + mon.bottom) / 2;

    if cls == "NativeHWNDHost" {
        let has_direct_ui = FindWindowExW(hwnd, None, w!("DirectUIHWND"), None)
            .map(|h| !h.0.is_null())
            .unwrap_or(false);
        return has_direct_ui
            && GetWindowTextLengthW(hwnd) <= 32
            && w <= 580
            && h <= 440
            && rect.left <= mon.left + (mon_w / 2) + 80
            && rect.top <= mon.top + (mon_h / 2) + 80;
    }

    let known_flyout_cls = cls == "XamlExplorerHostIslandWindow"
        || cls == "Windows.UI.Core.CoreWindow"
        || cls == "PopupHost"
        || cls == "DesktopWindowXamlSource"
        || cls.starts_with("ShellHost")
        || cls.contains("Xaml");
    if !known_flyout_cls && pname.as_deref() != Some("shellhost.exe") {
        return false;
    }

    let compact_box = (80..=920).contains(&w) && (24..=340).contains(&h);
    let bottom_centered = (win_cx - mon_cx).abs() <= 440 && rect.top >= mon_mid_y - 60;
    let top_centered_or_left = rect.top <= mon.top + 320
        && ((win_cx - mon_cx).abs() <= 440 || rect.left <= mon.left + 580);

    compact_box && (bottom_centered || top_centered_or_left)
}

unsafe fn force_hide_osd_hwnd(hwnd: HWND) {
    SetLastError(NO_ERROR);
    let cloak_val: i32 = 1;
    let cloak_hr = DwmSetWindowAttribute(
        hwnd,
        DWMWA_CLOAK,
        &cloak_val as *const i32 as *const _,
        std::mem::size_of::<i32>() as u32,
    );
    let _ = ShowWindow(hwnd, SW_HIDE);
    let mut show_err = GetLastError();
    if IsWindowVisible(hwnd).as_bool() {
        let _ = SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_HIDEWINDOW
                | SWP_NOACTIVATE
                | SWP_NOMOVE
                | SWP_NOSIZE
                | SWP_NOZORDER
                | SWP_NOOWNERZORDER,
        );
        if show_err == NO_ERROR {
            show_err = GetLastError();
        }
    }

    let is_cloaked = is_hwnd_cloaked(hwnd);
    if IsWindowVisible(hwnd).as_bool()
        && !is_cloaked
        && (show_err == ERROR_ACCESS_DENIED || cloak_hr.is_err())
    {
        OSD_HIDE_BLOCKED.store(true, Ordering::Relaxed);
    } else if !IsWindowVisible(hwnd).as_bool() || is_cloaked {
        OSD_HIDE_BLOCKED.store(false, Ordering::Relaxed);
    }

    let raw = hwnd.0 as isize;
    if let Ok(mut list) = KNOWN_OSD_HWNDS.try_lock() {
        if !list.contains(&raw) {
            if list.len() >= 24 {
                list.remove(0);
            }
            list.push(raw);
        }
    }
}

fn try_hide_osd_hwnd(hwnd: HWND) -> bool {
    unsafe {
        if !is_native_osd_window(hwnd) {
            return false;
        }
        if !HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
            return true;
        }
        force_hide_osd_hwnd(hwnd);
        true
    }
}

unsafe extern "system" fn enum_hide_osd_proc(hwnd: HWND, _lparam: LPARAM) -> windows::Win32::Foundation::BOOL {
    let _ = try_hide_osd_hwnd(hwnd);
    true.into()
}

fn sweep_native_osd_windows() {
    if !HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
        return;
    }
    unsafe {
        let _ = EnumWindows(Some(enum_hide_osd_proc), LPARAM(0));
    }
}

fn ensure_osd_suppressor_thread() {
    static SUPPRESSOR_ONCE: std::sync::Once = std::sync::Once::new();
    SUPPRESSOR_ONCE.call_once(|| {
        let _ = std::thread::Builder::new()
            .name("osd-suppressor".to_string())
            .spawn(|| {
                let (lock, cvar) = osd_burst_signal();
                loop {
                    let now = now_ms();
                    let until = OSD_BURST_UNTIL_MS.load(Ordering::Acquire);
                    if now >= until || !HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
                        if let Ok(guard) = lock.lock() {
                            if now_ms() >= OSD_BURST_UNTIL_MS.load(Ordering::Acquire)
                                || !HIDE_SYSTEM_OSD.load(Ordering::Relaxed)
                            {
                                drop(cvar.wait(guard));
                            }
                        }
                        continue;
                    }
                    sweep_native_osd_windows();
                    std::thread::sleep(Duration::from_millis(14));
                }
            });
    });
}

fn trigger_osd_suppression_burst(duration_ms: u64) {
    if !HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
        return;
    }
    ensure_osd_suppressor_thread();
    sweep_native_osd_windows();
    let target = now_ms().saturating_add(duration_ms.clamp(120, 2000));
    let _ = OSD_BURST_UNTIL_MS.fetch_max(target, Ordering::AcqRel);
    let (lock, cvar) = osd_burst_signal();
    if let Ok(_guard) = lock.lock() {
        cvar.notify_all();
    }
}

fn spawn_delayed_osd_sweep() {
    trigger_osd_suppression_burst(700);
}

fn notify_brightness_limit_if_osd() {
    let now = now_ms();
    if now.saturating_sub(LAST_LL_VOL_MS.load(Ordering::Relaxed)) < 450
        || now.saturating_sub(LAST_SELF_VOL_MS.load(Ordering::Relaxed)) < 450
    {
        return;
    }
    let at_bright_limit = SYSTEM_CACHE
        .read()
        .ok()
        .and_then(|g| g.brightness)
        .is_some_and(|b| b == 0 || b >= 100);
    if at_bright_limit {
        if let Ok(guard) = CMD_TX.lock() {
            if let Some(tx) = guard.as_ref() {
                let _ = tx.send(SysCmd::OsdAtBrightnessBoundary);
            }
        }
    }
}

unsafe extern "system" fn win_event_osd_proc(
    _hook: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    id_object: i32,
    id_child: i32,
    _thread: u32,
    _time: u32,
) {
    if id_object != OBJID_WINDOW.0 || id_child != 0 || hwnd.0.is_null() {
        return;
    }
    if !HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
        return;
    }

    if event == EVENT_OBJECT_LOCATIONCHANGE {
        let raw = hwnd.0 as isize;
        let is_known = KNOWN_OSD_HWNDS
            .try_lock()
            .map(|l| l.contains(&raw))
            .unwrap_or(false);
        if is_known && IsWindowVisible(hwnd).as_bool() && !is_hwnd_cloaked(hwnd) {
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_ok()
                && (rect.right - rect.left) <= 940
                && (rect.bottom - rect.top) <= 360
            {
                force_hide_osd_hwnd(hwnd);
                trigger_osd_suppression_burst(550);
            }
        }
        return;
    }

    if matches!(
        event,
        EVENT_OBJECT_CREATE | EVENT_OBJECT_SHOW | EVENT_OBJECT_UNCLOAKED
    ) && try_hide_osd_hwnd(hwnd)
    {
        trigger_osd_suppression_burst(700);
        notify_brightness_limit_if_osd();
    }
}

unsafe extern "system" fn keyboard_ll_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let vk = kb.vkCode as u16;
        if kb.dwExtraInfo != 0x4F425349
            && (vk == VK_VOLUME_UP.0 || vk == VK_VOLUME_DOWN.0 || vk == VK_VOLUME_MUTE.0)
        {
            let msg_id = wparam.0 as u32;
            if msg_id == WM_KEYDOWN || msg_id == WM_SYSKEYDOWN {
                LAST_LL_VOL_MS.store(now_ms(), Ordering::Relaxed);
                HOOK_CMD_TX.with(|cell| {
                    if let Some(tx) = cell.borrow().as_ref() {
                        let _ = tx.send(SysCmd::HardwareVolumeKey { vk });
                    }
                });
                return LRESULT(1);
            } else if msg_id == WM_KEYUP || msg_id == WM_SYSKEYUP {
                return LRESULT(1);
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

fn spawn_osd_and_hotkey_hook(tx: Sender<SysCmd>) {
    ensure_osd_suppressor_thread();
    std::thread::spawn(move || unsafe {
        HOOK_CMD_TX.with(|cell| {
            *cell.borrow_mut() = Some(tx);
        });
        let hmod = GetModuleHandleW(None).unwrap_or_default();
        let _kb_hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_ll_proc), hmod, 0);
        // WINEVENT_OUTOFCONTEXT (0x0) | WINEVENT_SKIPOWNPROCESS (0x2)
        let _win_hook_create = SetWinEventHook(
            EVENT_OBJECT_CREATE,
            EVENT_OBJECT_CREATE,
            None,
            Some(win_event_osd_proc),
            0,
            0,
            2,
        );
        let _win_hook_show = SetWinEventHook(
            EVENT_OBJECT_SHOW,
            EVENT_OBJECT_SHOW,
            None,
            Some(win_event_osd_proc),
            0,
            0,
            2,
        );
        let _win_hook_loc = SetWinEventHook(
            EVENT_OBJECT_LOCATIONCHANGE,
            EVENT_OBJECT_LOCATIONCHANGE,
            None,
            Some(win_event_osd_proc),
            0,
            0,
            2,
        );
        let _win_hook_uncloak = SetWinEventHook(
            EVENT_OBJECT_UNCLOAKED,
            EVENT_OBJECT_UNCLOAKED,
            None,
            Some(win_event_osd_proc),
            0,
            0,
            2,
        );
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, HWND::default(), 0, 0).into() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

fn spawn_brightness_event_listener(tx: Sender<SysCmd>) {
    std::thread::spawn(move || unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        loop {
            let Some(svc) = connect_wmi_root() else {
                std::thread::sleep(Duration::from_secs(4));
                continue;
            };
            let Ok(enumerator) = svc.ExecNotificationQuery(
                &BSTR::from("WQL"),
                &BSTR::from("SELECT * FROM WmiMonitorBrightnessEvent"),
                WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                None,
            ) else {
                std::thread::sleep(Duration::from_secs(4));
                continue;
            };
            loop {
                let mut objs: [Option<IWbemClassObject>; 1] = [None];
                let mut returned = 0u32;
                let hr = enumerator.Next(2000, &mut objs, &mut returned);
                if hr.is_err() && returned == 0 {
                    // WBEM_S_TIMEDOUT returns S_FALSE (0x40004) / error or 0 returned
                    if hr.0 != 0x40004_u32 as i32 {
                        break;
                    }
                    continue;
                }
                if returned > 0 {
                    if let Some(obj) = &objs[0] {
                        let mut val = VARIANT::default();
                        if obj.Get(w!("Brightness"), 0, &mut val, None, None).is_ok() {
                            if let Ok(b) = i32::try_from(&val) {
                                let level = b.clamp(0, 100) as u32;
                                if HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
                                    trigger_osd_suppression_burst(800);
                                }
                                let _ = tx.send(SysCmd::ExternalBrightness { level });
                            }
                        }
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(800));
        }
    });
}

unsafe extern "system" fn raw_input_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_INPUT {
        let hraw = HRAWINPUT(lparam.0 as *mut std::ffi::c_void);
        let mut req_size = 0u32;
        if GetRawInputData(
            hraw,
            RID_INPUT,
            None,
            &mut req_size,
            std::mem::size_of::<RAWINPUTHEADER>() as u32,
        ) == 0
            && req_size > 0
            && req_size <= 4096
        {
            let mut buf = vec![0u8; req_size as usize];
            let copied = GetRawInputData(
                hraw,
                RID_INPUT,
                Some(buf.as_mut_ptr() as *mut std::ffi::c_void),
                &mut req_size,
                std::mem::size_of::<RAWINPUTHEADER>() as u32,
            );
            if copied != u32::MAX && (copied as usize) >= std::mem::size_of::<RAWINPUTHEADER>() {
                let raw = &*(buf.as_ptr() as *const RAWINPUT);
                if raw.header.dwType == RIM_TYPEKEYBOARD.0 {
                    let kb = raw.data.keyboard;
                    if (kb.Flags & 1) == 0
                        && (kb.VKey == VK_VOLUME_UP.0
                            || kb.VKey == VK_VOLUME_DOWN.0
                            || kb.VKey == VK_VOLUME_MUTE.0)
                    {
                        let ll_stale =
                            now_ms().saturating_sub(LAST_LL_VOL_MS.load(Ordering::Relaxed)) > 120;
                        if HIDE_SYSTEM_OSD.load(Ordering::Relaxed) && ll_stale {
                            trigger_osd_suppression_burst(700);
                        }
                        if kb.VKey != VK_VOLUME_MUTE.0
                            && (!HIDE_SYSTEM_OSD.load(Ordering::Relaxed) || ll_stale)
                        {
                            if let Ok(guard) = CMD_TX.lock() {
                                if let Some(tx) = guard.as_ref() {
                                    let _ = tx.send(SysCmd::BoundaryKey {
                                        is_up: kb.VKey == VK_VOLUME_UP.0,
                                    });
                                }
                            }
                        }
                    }
                } else if raw.header.dwType == RIM_TYPEHID.0 {
                    let mut pp_size = 0u32;
                    if GetRawInputDeviceInfoW(
                        raw.header.hDevice,
                        RIDI_PREPARSEDDATA,
                        None,
                        &mut pp_size,
                    ) != u32::MAX
                        && pp_size > 0
                        && pp_size <= 16384
                    {
                        let mut preparsed = vec![0u8; pp_size as usize];
                        if GetRawInputDeviceInfoW(
                            raw.header.hDevice,
                            RIDI_PREPARSEDDATA,
                            Some(preparsed.as_mut_ptr() as *mut std::ffi::c_void),
                            &mut pp_size,
                        ) != u32::MAX
                        {
                            let hid_off = std::mem::size_of::<RAWINPUTHEADER>();
                            if (copied as usize) >= hid_off + 8 {
                                let dw_size = u32::from_ne_bytes(
                                    buf[hid_off..hid_off + 4].try_into().unwrap_or([0; 4]),
                                ) as usize;
                                let dw_count = u32::from_ne_bytes(
                                    buf[hid_off + 4..hid_off + 8].try_into().unwrap_or([0; 4]),
                                ) as usize;
                                let data_start = hid_off + 8;
                                for idx in 0..dw_count.min(8) {
                                    let start = data_start + idx * dw_size;
                                    let end = start + dw_size;
                                    if dw_size == 0 || end > copied as usize {
                                        break;
                                    }
                                    let mut usages = [USAGE_AND_PAGE::default(); 16];
                                    let mut usage_len = usages.len() as u32;
                                    let st = HidP_GetUsagesEx(
                                        HidP_Input,
                                        0,
                                        usages.as_mut_ptr(),
                                        &mut usage_len,
                                        PHIDP_PREPARSED_DATA(preparsed.as_mut_ptr() as isize),
                                        &buf[start..end],
                                    );
                                    if st == HIDP_STATUS_SUCCESS {
                                        for u in &usages[..(usage_len as usize).min(usages.len())] {
                                            if u.UsagePage == 0x0C {
                                                match u.Usage {
                                                    0x006F | 0x0070 => {
                                                        if HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
                                                            trigger_osd_suppression_burst(800);
                                                        }
                                                        if let Ok(guard) = CMD_TX.lock() {
                                                            if let Some(tx) = guard.as_ref() {
                                                                let _ = tx.send(SysCmd::BrightnessKey {
                                                                    is_up: u.Usage == 0x006F,
                                                                });
                                                            }
                                                        }
                                                    }
                                                    0x00E9 | 0x00EA | 0x00E2 => {
                                                        let ll_stale = now_ms().saturating_sub(
                                                            LAST_LL_VOL_MS.load(Ordering::Relaxed),
                                                        ) > 120;
                                                        if HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
                                                            trigger_osd_suppression_burst(700);
                                                        }
                                                        if (u.Usage == 0x00E9 || u.Usage == 0x00EA)
                                                            && (!HIDE_SYSTEM_OSD.load(Ordering::Relaxed)
                                                                || ll_stale)
                                                        {
                                                            if let Ok(guard) = CMD_TX.lock() {
                                                                if let Some(tx) = guard.as_ref() {
                                                                    let _ = tx.send(SysCmd::BoundaryKey {
                                                                        is_up: u.Usage == 0x00E9,
                                                                    });
                                                                }
                                                            }
                                                        }
                                                    }
                                                    _ => {}
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        return LRESULT(0);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn spawn_raw_input_listener() {
    std::thread::spawn(|| unsafe {
        let class_name = w!("ObsidianIslandRawInputCls");
        let wc = WNDCLASSW {
            lpfnWndProc: Some(raw_input_wndproc),
            lpszClassName: class_name,
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);
        let Ok(hwnd) = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class_name,
            w!("ObsidianRawInput"),
            WINDOW_STYLE(0),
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
        let devs = [
            RAWINPUTDEVICE {
                usUsagePage: 0x01,
                usUsage: 0x06,
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: hwnd,
            },
            RAWINPUTDEVICE {
                usUsagePage: 0x0C,
                usUsage: 0x01,
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: hwnd,
            },
        ];
        if RegisterRawInputDevices(&devs, std::mem::size_of::<RAWINPUTDEVICE>() as u32).is_ok() {
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, hwnd, 0, 0).into() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    });
}

pub fn start_system_worker(app: AppHandle) {
    let (tx, rx) = mpsc::channel::<SysCmd>();
    if let Ok(mut guard) = CMD_TX.lock() {
        *guard = Some(tx.clone());
    }

    spawn_notification_listener(app.clone());
    spawn_raw_input_listener();
    spawn_osd_and_hotkey_hook(tx.clone());
    spawn_brightness_event_listener(tx);

    std::thread::spawn(move || {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let mut ep_cache: Option<IAudioEndpointVolume> = None;
        let mut ep_id_cache: Option<String> = None;
        let mut sess_mgr_cache: Option<IAudioSessionManager2> = None;
        let mut wmi_cache: Option<IWbemServices> = None;
        let mut wmi_bright_cache: Option<CachedWmiBrightness> = None;
        let mut tick = 0u32;

        let initial = poll_system_once(
            &mut ep_cache,
            &mut ep_id_cache,
            &mut sess_mgr_cache,
            &mut wmi_cache,
            true,
            true,
            None,
        );
        if let Some(svc) = wmi_cache.as_ref() {
            wmi_bright_cache = prepare_wmi_brightness(svc);
        }
        let mut prev_caps = unsafe { (GetKeyState(VK_CAPITAL.0 as i32) & 1) != 0 };
        let mut prev_state = initial.clone();
        let mut last_bright_shake_ms = 0u64;

        if let Ok(mut guard) = SYSTEM_CACHE.write() {
            *guard = initial.clone();
        }
        let _ = app.emit("system-updated", &initial);

        let initial_outputs = enumerate_audio_outputs();
        if let Ok(mut guard) = AUDIO_OUTPUTS_CACHE.write() {
            *guard = initial_outputs.clone();
        }
        let _ = app.emit("audio-outputs-updated", &initial_outputs);

        let initial_priv = poll_privacy_once();
        if let Ok(mut guard) = PRIVACY_CACHE.write() {
            *guard = initial_priv.clone();
        }
        let _ = app.emit("privacy-updated", &initial_priv);
        let mut prev_privacy = initial_priv;

        loop {
            let timeout = if UI_ACTIVE.load(Ordering::Relaxed) {
                Duration::from_millis(300)
            } else {
                Duration::from_millis(450)
            };

            let first_cmd = rx.recv_timeout(timeout).ok();
            if let Some(cmd) = first_cmd {
                let mut latest_vol: Option<f32> = None;
                let mut toggle_mute = false;
                let mut latest_bright: Option<u32> = None;
                let mut app_cmds: Vec<(u32, Option<f32>, bool)> = Vec::new();
                let mut boundary_vol_key: Option<bool> = None;
                let mut boundary_bright_key: Option<bool> = None;
                let mut external_bright: Option<u32> = None;
                let mut external_vol = false;
                let mut hw_vol_keys: Vec<u16> = Vec::new();
                let mut osd_bright_limit = false;

                let mut apply_collect = |c: SysCmd| match c {
                    SysCmd::SetVolume(v) => latest_vol = Some(v),
                    SysCmd::ToggleMute => toggle_mute = !toggle_mute,
                    SysCmd::SetBrightness(b) => latest_bright = Some(b),
                    SysCmd::SetAppVolume { pid, level } => app_cmds.push((pid, Some(level), false)),
                    SysCmd::ToggleAppMute { pid } => app_cmds.push((pid, None, true)),
                    SysCmd::BoundaryKey { is_up } => boundary_vol_key = Some(is_up),
                    SysCmd::BrightnessKey { is_up } => boundary_bright_key = Some(is_up),
                    SysCmd::ExternalBrightness { level } => external_bright = Some(level),
                    SysCmd::ExternalVolume => external_vol = true,
                    SysCmd::HardwareVolumeKey { vk } => hw_vol_keys.push(vk),
                    SysCmd::OsdAtBrightnessBoundary => osd_bright_limit = true,
                };
                apply_collect(cmd);
                while let Ok(more) = rx.try_recv() {
                    apply_collect(more);
                }

                if latest_vol.is_some() || toggle_mute {
                    LAST_SELF_VOL_MS.store(now_ms(), Ordering::Relaxed);
                    ensure_current_endpoint(&mut ep_cache, &mut ep_id_cache, &mut sess_mgr_cache);
                    let mut reset_ep = false;
                    if let Some(ep) = ep_cache.as_ref() {
                        unsafe {
                            if let Some(v) = latest_vol {
                                let _ = ep.SetMute(false, std::ptr::null());
                                if ep
                                    .SetMasterVolumeLevelScalar(
                                        (v / 100.0).clamp(0.0, 1.0),
                                        std::ptr::null(),
                                    )
                                    .is_err()
                                {
                                    reset_ep = true;
                                } else {
                                    prev_state.volume = v;
                                    prev_state.muted = false;
                                    if let Ok(mut guard) = SYSTEM_CACHE.write() {
                                        guard.volume = v;
                                        guard.muted = false;
                                    }
                                }
                            }
                            if toggle_mute {
                                let cur = ep.GetMute().map(|b| b.as_bool()).unwrap_or(false);
                                if ep.SetMute(!cur, std::ptr::null()).is_ok() {
                                    prev_state.muted = !cur;
                                    if let Ok(mut guard) = SYSTEM_CACHE.write() {
                                        guard.muted = !cur;
                                    }
                                    if let Ok(guard) = SYSTEM_CACHE.read() {
                                        let _ = app.emit("system-updated", &*guard);
                                    }
                                }
                            }
                        }
                    }
                    if reset_ep {
                        ep_cache = None;
                        ep_id_cache = None;
                    }
                }

                if let Some(b) = latest_bright {
                    LAST_SELF_BRIGHT_MS.store(now_ms(), Ordering::Relaxed);
                    prev_state.brightness = Some(b);
                    if wmi_cache.is_none() {
                        wmi_cache = connect_wmi_root();
                    }
                    if wmi_bright_cache.is_none() {
                        if let Some(svc) = wmi_cache.as_ref() {
                            wmi_bright_cache = prepare_wmi_brightness(svc);
                        }
                    }
                    let mut ok = if let Some(cached) = wmi_bright_cache.as_ref() {
                        exec_cached_wmi_brightness(cached, b)
                    } else {
                        false
                    };
                    if !ok {
                        wmi_bright_cache = None;
                        if set_ddcci_brightness(b) {
                            ok = true;
                        } else {
                            wmi_cache = connect_wmi_root();
                            if let Some(svc) = wmi_cache.as_ref() {
                                wmi_bright_cache = prepare_wmi_brightness(svc);
                                if let Some(cached) = wmi_bright_cache.as_ref() {
                                    ok = exec_cached_wmi_brightness(cached, b);
                                }
                            }
                        }
                    }
                    if ok {
                        if let Ok(mut guard) = SYSTEM_CACHE.write() {
                            guard.brightness = Some(b);
                        }
                    }
                }

                if !app_cmds.is_empty() {
                    if sess_mgr_cache.is_none() {
                        sess_mgr_cache = get_session_manager();
                    }
                    if let Some(mgr) = sess_mgr_cache.as_ref() {
                        for (pid, vol, mute) in app_cmds {
                            update_app_session_volume(mgr, pid, vol, mute);
                        }
                        let next_sessions = enumerate_audio_sessions(mgr);
                        if let Ok(mut g) = AUDIO_SESSIONS_CACHE.write() {
                            *g = next_sessions.clone();
                        }
                        let _ = app.emit("audio-sessions-updated", next_sessions);
                    }
                }

                if !hw_vol_keys.is_empty() && latest_vol.is_none() && !toggle_mute {
                    LAST_SELF_VOL_MS.store(now_ms(), Ordering::Relaxed);
                    ensure_current_endpoint(&mut ep_cache, &mut ep_id_cache, &mut sess_mgr_cache);
                    if let Some(ep) = ep_cache.as_ref() {
                        let mut hit_limit_dir: Option<&'static str> = None;
                        unsafe {
                            for &vk in &hw_vol_keys {
                                let cur_vol = ep
                                    .GetMasterVolumeLevelScalar()
                                    .map(|v| (v * 100.0).round().clamp(0.0, 100.0))
                                    .unwrap_or(prev_state.volume);
                                let cur_muted = ep.GetMute().map(|b| b.as_bool()).unwrap_or(prev_state.muted);
                                if vk == VK_VOLUME_UP.0 {
                                    if cur_muted {
                                        let _ = ep.SetMute(false, std::ptr::null());
                                    }
                                    let _ = ep.VolumeStepUp(std::ptr::null());
                                    if cur_vol >= 99.0 {
                                        hit_limit_dir = Some("right");
                                    }
                                } else if vk == VK_VOLUME_DOWN.0 {
                                    let _ = ep.VolumeStepDown(std::ptr::null());
                                    if cur_vol <= 1.0 {
                                        hit_limit_dir = Some("left");
                                    }
                                } else if vk == VK_VOLUME_MUTE.0 {
                                    let _ = ep.SetMute(!cur_muted, std::ptr::null());
                                }
                            }
                            if let (Ok(v), Ok(m)) = (ep.GetMasterVolumeLevelScalar(), ep.GetMute()) {
                                let vol = (v * 100.0).round().clamp(0.0, 100.0);
                                let muted = m.as_bool();
                                LAST_SELF_VOL_MS.store(now_ms(), Ordering::Relaxed);
                                prev_state.volume = vol;
                                prev_state.muted = muted;
                                if let Ok(mut guard) = SYSTEM_CACHE.write() {
                                    guard.volume = vol;
                                    guard.muted = muted;
                                }
                                if let Ok(guard) = SYSTEM_CACHE.read() {
                                    let _ = app.emit("system-updated", &*guard);
                                }
                                let _ = app.emit(
                                    "hud-event",
                                    HudEvent {
                                        kind: "volume".into(),
                                        title: if muted {
                                            "Muted".into()
                                        } else {
                                            format!("Volume {}%", MathRound::round_pct(vol))
                                        },
                                        detail: if hit_limit_dir.is_some() {
                                            "Limit".into()
                                        } else {
                                            "Master Output".into()
                                        },
                                        level: Some(if muted { 0.0 } else { vol }),
                                    },
                                );
                                if let Some(dir) = hit_limit_dir {
                                    let _ = app.emit("boundary-shake", dir);
                                } else if hw_vol_keys.contains(&VK_VOLUME_UP.0)
                                    && vol >= 99.5
                                    && !muted
                                {
                                    let _ = app.emit("boundary-shake", "right");
                                } else if hw_vol_keys.contains(&VK_VOLUME_DOWN.0) && vol <= 0.5 {
                                    let _ = app.emit("boundary-shake", "left");
                                }
                            }
                        }
                    }
                } else if latest_vol.is_none() && !toggle_mute {
                    if let Some(is_up) = boundary_vol_key {
                        if HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
                            trigger_osd_suppression_burst(700);
                        }
                        std::thread::sleep(Duration::from_millis(22));
                        ensure_current_endpoint(&mut ep_cache, &mut ep_id_cache, &mut sess_mgr_cache);
                        if let Some(ep) = ep_cache.as_ref() {
                            if let (Ok(v), Ok(m)) = unsafe {
                                (ep.GetMasterVolumeLevelScalar(), ep.GetMute())
                            } {
                                let vol = (v * 100.0).round().clamp(0.0, 100.0);
                                let muted = m.as_bool();
                                LAST_SELF_VOL_MS.store(now_ms(), Ordering::Relaxed);
                                if (vol - prev_state.volume).abs() >= 1.0 || muted != prev_state.muted {
                                    prev_state.volume = vol;
                                    prev_state.muted = muted;
                                    if let Ok(mut guard) = SYSTEM_CACHE.write() {
                                        guard.volume = vol;
                                        guard.muted = muted;
                                    }
                                    if let Ok(guard) = SYSTEM_CACHE.read() {
                                        let _ = app.emit("system-updated", &*guard);
                                    }
                                    let _ = app.emit(
                                        "hud-event",
                                        HudEvent {
                                            kind: "volume".into(),
                                            title: if muted {
                                                "Muted".into()
                                            } else {
                                                format!("Volume {}%", MathRound::round_pct(vol))
                                            },
                                            detail: "Master Output".into(),
                                            level: Some(if muted { 0.0 } else { vol }),
                                        },
                                    );
                                }
                                if (is_up && vol >= 99.5 && !muted)
                                    || (!is_up && (vol <= 0.5 || muted))
                                {
                                    let _ = app.emit(
                                        "hud-event",
                                        HudEvent {
                                            kind: "volume".into(),
                                            title: if is_up {
                                                "Volume 100%".into()
                                            } else if muted {
                                                "Muted".into()
                                            } else {
                                                "Volume 0%".into()
                                            },
                                            detail: "Limit".into(),
                                            level: Some(if is_up { 100.0 } else { 0.0 }),
                                        },
                                    );
                                    let _ = app.emit(
                                        "boundary-shake",
                                        if is_up { "right" } else { "left" },
                                    );
                                }
                            }
                        }
                    } else if external_vol {
                        ensure_current_endpoint(&mut ep_cache, &mut ep_id_cache, &mut sess_mgr_cache);
                        if let Some(ep) = ep_cache.as_ref() {
                            if let (Ok(v), Ok(m)) = unsafe {
                                (ep.GetMasterVolumeLevelScalar(), ep.GetMute())
                            } {
                                let vol = (v * 100.0).round().clamp(0.0, 100.0);
                                let muted = m.as_bool();
                                if (vol - prev_state.volume).abs() >= 1.0 || muted != prev_state.muted {
                                    prev_state.volume = vol;
                                    prev_state.muted = muted;
                                    if let Ok(mut guard) = SYSTEM_CACHE.write() {
                                        guard.volume = vol;
                                        guard.muted = muted;
                                    }
                                    if let Ok(guard) = SYSTEM_CACHE.read() {
                                        let _ = app.emit("system-updated", &*guard);
                                    }
                                    let _ = app.emit(
                                        "hud-event",
                                        HudEvent {
                                            kind: "volume".into(),
                                            title: if muted {
                                                "Muted".into()
                                            } else {
                                                format!("Volume {}%", MathRound::round_pct(vol))
                                            },
                                            detail: "Master Output".into(),
                                            level: Some(if muted { 0.0 } else { vol }),
                                        },
                                    );
                                    if !muted && vol >= 99.5 {
                                        let _ = app.emit("boundary-shake", "right");
                                    } else if vol <= 0.5 && !muted {
                                        let _ = app.emit("boundary-shake", "left");
                                    }
                                }
                            }
                        }
                    }
                }

                if latest_bright.is_none() {
                    if let Some(level) = external_bright {
                        let now = now_ms();
                        let changed = prev_state.brightness != Some(level);
                        prev_state.brightness = Some(level);
                        if let Ok(mut guard) = SYSTEM_CACHE.write() {
                            guard.brightness = Some(level);
                        }
                        if changed {
                            if let Ok(guard) = SYSTEM_CACHE.read() {
                                let _ = app.emit("system-updated", &*guard);
                            }
                        }
                        if now.saturating_sub(LAST_SELF_BRIGHT_MS.load(Ordering::Relaxed)) > 450
                            && (changed || level == 0 || level >= 100)
                        {
                            let _ = app.emit(
                                "hud-event",
                                HudEvent {
                                    kind: "brightness".into(),
                                    title: format!("Brightness {}%", level),
                                    detail: if level == 0 || level >= 100 {
                                        "Limit".into()
                                    } else {
                                        "Display".into()
                                    },
                                    level: Some(level as f32),
                                },
                            );
                            if level == 0 && now.saturating_sub(last_bright_shake_ms) > 150 {
                                last_bright_shake_ms = now;
                                let _ = app.emit("boundary-shake", "left");
                            } else if level >= 100 && now.saturating_sub(last_bright_shake_ms) > 150
                            {
                                last_bright_shake_ms = now;
                                let _ = app.emit("boundary-shake", "right");
                            }
                        }
                        if HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
                            spawn_delayed_osd_sweep();
                        }
                    }
                    if osd_bright_limit && external_bright.is_none() && boundary_bright_key.is_none() {
                        let live = wmi_cache
                            .as_ref()
                            .and_then(get_wmi_brightness)
                            .or_else(get_ddcci_brightness)
                            .or(prev_state.brightness);
                        if let Some(b) = live {
                            let now = now_ms();
                            if (b == 0 || b >= 100)
                                && now.saturating_sub(LAST_SELF_BRIGHT_MS.load(Ordering::Relaxed)) > 450
                                && now.saturating_sub(last_bright_shake_ms) > 220
                            {
                                last_bright_shake_ms = now;
                                let _ = app.emit(
                                    "hud-event",
                                    HudEvent {
                                        kind: "brightness".into(),
                                        title: format!("Brightness {}%", b),
                                        detail: "Limit".into(),
                                        level: Some(b as f32),
                                    },
                                );
                                let _ = app.emit(
                                    "boundary-shake",
                                    if b >= 100 { "right" } else { "left" },
                                );
                            }
                        }
                    }
                    if let Some(is_up) = boundary_bright_key {
                        std::thread::sleep(Duration::from_millis(18));
                        let live = wmi_cache
                            .as_ref()
                            .and_then(get_wmi_brightness)
                            .or_else(get_ddcci_brightness)
                            .or(prev_state.brightness);
                        if let Some(b) = live {
                            let now = now_ms();
                            LAST_SELF_BRIGHT_MS.store(now, Ordering::Relaxed);
                            let changed = prev_state.brightness != Some(b);
                            prev_state.brightness = Some(b);
                            if let Ok(mut guard) = SYSTEM_CACHE.write() {
                                guard.brightness = Some(b);
                            }
                            if changed {
                                if let Ok(guard) = SYSTEM_CACHE.read() {
                                    let _ = app.emit("system-updated", &*guard);
                                }
                            }
                            let at_limit = (!is_up && b <= 1) || (is_up && b >= 99);
                            if changed || at_limit {
                                let _ = app.emit(
                                    "hud-event",
                                    HudEvent {
                                        kind: "brightness".into(),
                                        title: format!("Brightness {}%", b),
                                        detail: if at_limit {
                                            "Limit".into()
                                        } else {
                                            "Display".into()
                                        },
                                        level: Some(b as f32),
                                    },
                                );
                            }
                            if at_limit && now.saturating_sub(last_bright_shake_ms) > 150 {
                                last_bright_shake_ms = now;
                                let _ = app.emit(
                                    "boundary-shake",
                                    if is_up { "right" } else { "left" },
                                );
                            }
                        }
                        if HIDE_SYSTEM_OSD.load(Ordering::Relaxed) {
                            trigger_osd_suppression_burst(750);
                        }
                    }
                }
                continue;
            }

            // Detect Caps Lock toggle
            let caps = unsafe { (GetKeyState(VK_CAPITAL.0 as i32) & 1) != 0 };
            if caps != prev_caps {
                prev_caps = caps;
                let _ = app.emit(
                    "hud-event",
                    HudEvent {
                        kind: "capslock".into(),
                        title: if caps { "Caps Lock ON".into() } else { "Caps Lock OFF".into() },
                        detail: "Keyboard".into(),
                        level: Some(if caps { 100.0 } else { 0.0 }),
                    },
                );
            }

            // Check camera / microphone active consent store
            let priv_next = poll_privacy_once();
            if priv_next != prev_privacy {
                if let Ok(mut guard) = PRIVACY_CACHE.write() {
                    *guard = priv_next.clone();
                }
                let _ = app.emit("privacy-updated", &priv_next);
                prev_privacy = priv_next;
            }

            let next = poll_system_once(
                &mut ep_cache,
                &mut ep_id_cache,
                &mut sess_mgr_cache,
                &mut wmi_cache,
                tick % 12 == 0,
                tick % 4 == 0,
                prev_state.brightness,
            );
            let now = now_ms();

            // Emit HUD alerts on external Volume/Mute/Brightness/Power changes
            if (next.volume - prev_state.volume).abs() >= 1.0 || next.muted != prev_state.muted {
                if now.saturating_sub(LAST_SELF_VOL_MS.load(Ordering::Relaxed)) > 600 {
                    let _ = app.emit(
                        "hud-event",
                        HudEvent {
                            kind: "volume".into(),
                            title: if next.muted {
                                "Muted".into()
                            } else {
                                format!("Volume {}%", MathRound::round_pct(next.volume))
                            },
                            detail: "Master Output".into(),
                            level: Some(if next.muted { 0.0 } else { next.volume }),
                        },
                    );
                    if !next.muted && next.volume >= 99.5 {
                        let _ = app.emit("boundary-shake", "right");
                    } else if next.volume <= 0.5 && prev_state.volume > 0.5 {
                        let _ = app.emit("boundary-shake", "left");
                    }
                    spawn_delayed_osd_sweep();
                }
            }
            if next.brightness != prev_state.brightness {
                if let Some(b) = next.brightness {
                    if now.saturating_sub(LAST_SELF_BRIGHT_MS.load(Ordering::Relaxed)) > 550 {
                        let _ = app.emit(
                            "hud-event",
                            HudEvent {
                                kind: "brightness".into(),
                                title: format!("Brightness {}%", b),
                                detail: "Display".into(),
                                level: Some(b as f32),
                            },
                        );
                        if b == 0 {
                            let _ = app.emit("boundary-shake", "left");
                        } else if b >= 100 {
                            let _ = app.emit("boundary-shake", "right");
                        }
                        spawn_delayed_osd_sweep();
                    }
                }
            }
            if next.is_charging != prev_state.is_charging {
                let _ = app.emit(
                    "hud-event",
                    HudEvent {
                        kind: "power".into(),
                        title: if next.is_charging {
                            "Charging".into()
                        } else {
                            "On Battery".into()
                        },
                        detail: next
                            .battery_percent
                            .map(|b| format!("{}%", b))
                            .unwrap_or_else(|| "AC".into()),
                        level: next.battery_percent.map(|b| b as f32),
                    },
                );
            }

            if prev_state != next {
                if let Ok(mut guard) = SYSTEM_CACHE.write() {
                    *guard = next.clone();
                }
                let _ = app.emit("system-updated", &next);
                prev_state = next;
            }

            if UI_ACTIVE.load(Ordering::Relaxed) || tick % 4 == 0 {
                if sess_mgr_cache.is_none() {
                    sess_mgr_cache = get_session_manager();
                }
                if let Some(mgr) = sess_mgr_cache.as_ref() {
                    let next_sessions = enumerate_audio_sessions(mgr);
                    if let Ok(mut g) = AUDIO_SESSIONS_CACHE.write() {
                        if *g != next_sessions {
                            *g = next_sessions.clone();
                            let _ = app.emit("audio-sessions-updated", next_sessions);
                        }
                    }
                }
            }

            if (UI_ACTIVE.load(Ordering::Relaxed) && tick % 3 == 0) || tick % 8 == 0 {
                let next_outputs = enumerate_audio_outputs();
                if let Ok(mut g) = AUDIO_OUTPUTS_CACHE.write() {
                    if *g != next_outputs {
                        *g = next_outputs.clone();
                        let _ = app.emit("audio-outputs-updated", next_outputs);
                    }
                }
            }

            tick = tick.wrapping_add(1);
        }
    });
}

struct MathRound;
impl MathRound {
    fn round_pct(v: f32) -> i32 {
        v.round().clamp(0.0, 100.0) as i32
    }
}

#[tauri::command]
pub fn get_system_state() -> SystemState {
    SYSTEM_CACHE
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| SystemState {
            volume: 50.0,
            muted: false,
            brightness: None,
            cpu_percent: 0.0,
            ram_percent: 0.0,
            ram_used_gb: 0.0,
            ram_total_gb: 16.0,
            battery_percent: None,
            is_charging: false,
        })
}

#[tauri::command]
pub fn get_privacy_state() -> PrivacyState {
    PRIVACY_CACHE
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_audio_sessions() -> Vec<AudioAppSession> {
    AUDIO_SESSIONS_CACHE
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_audio_outputs() -> Vec<AudioOutputDevice> {
    AUDIO_OUTPUTS_CACHE
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn set_default_audio_device(app: AppHandle, id: String) -> bool {
    const POLICY_CONFIG_CLSID: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    let ok = unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        if let Ok(policy) =
            CoCreateInstance::<_, IPolicyConfig>(&POLICY_CONFIG_CLSID, None, CLSCTX_ALL)
        {
            let wide: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
            let ptr = PCWSTR(wide.as_ptr());
            let r1 = policy.set_default_endpoint(ptr, eConsole).is_ok();
            let r2 = policy.set_default_endpoint(ptr, eMultimedia).is_ok();
            let _ = policy.set_default_endpoint(ptr, eCommunications);
            r1 || r2
        } else {
            false
        }
    };
    if ok {
        let next_outputs = enumerate_audio_outputs();
        if let Ok(mut g) = AUDIO_OUTPUTS_CACHE.write() {
            *g = next_outputs.clone();
        }
        let _ = app.emit("audio-outputs-updated", next_outputs);
    }
    ok
}

#[tauri::command]
pub fn get_notifications_available() -> bool {
    NOTIF_AVAILABLE.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn set_volume(level: f32) -> bool {
    let clamped = level.clamp(0.0, 100.0);
    LAST_SELF_VOL_MS.store(now_ms(), Ordering::Relaxed);
    if let Ok(mut guard) = SYSTEM_CACHE.write() {
        guard.volume = clamped;
        guard.muted = false;
    }
    if let Ok(guard) = CMD_TX.lock() {
        if let Some(tx) = guard.as_ref() {
            return tx.send(SysCmd::SetVolume(clamped)).is_ok();
        }
    }
    false
}

#[tauri::command]
pub fn toggle_mute() -> bool {
    LAST_SELF_VOL_MS.store(now_ms(), Ordering::Relaxed);
    if let Ok(guard) = CMD_TX.lock() {
        if let Some(tx) = guard.as_ref() {
            return tx.send(SysCmd::ToggleMute).is_ok();
        }
    }
    false
}

#[tauri::command]
pub fn set_brightness(level: u32) -> bool {
    let clamped = level.min(100);
    LAST_SELF_BRIGHT_MS.store(now_ms(), Ordering::Relaxed);
    if let Ok(mut guard) = SYSTEM_CACHE.write() {
        guard.brightness = Some(clamped);
    }
    if let Ok(guard) = CMD_TX.lock() {
        if let Some(tx) = guard.as_ref() {
            return tx.send(SysCmd::SetBrightness(clamped)).is_ok();
        }
    }
    false
}

#[tauri::command]
pub fn set_app_volume(pid: u32, level: f32) -> bool {
    let clamped = level.clamp(0.0, 100.0);
    if let Ok(guard) = CMD_TX.lock() {
        if let Some(tx) = guard.as_ref() {
            return tx.send(SysCmd::SetAppVolume { pid, level: clamped }).is_ok();
        }
    }
    false
}

#[tauri::command]
pub fn set_hide_system_osd(enabled: bool) {
    HIDE_SYSTEM_OSD.store(enabled, Ordering::Release);
    if enabled {
        OSD_HIDE_BLOCKED.store(false, Ordering::Release);
        trigger_osd_suppression_burst(450);
    } else {
        OSD_BURST_UNTIL_MS.store(0, Ordering::Release);
        if let Ok(mut list) = KNOWN_OSD_HWNDS.lock() {
            list.clear();
        }
    }
}

#[tauri::command]
pub fn get_osd_hide_blocked() -> bool {
    OSD_HIDE_BLOCKED.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn toggle_app_mute(pid: u32) -> bool {
    if let Ok(guard) = CMD_TX.lock() {
        if let Some(tx) = guard.as_ref() {
            return tx.send(SysCmd::ToggleAppMute { pid }).is_ok();
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probe_audio_and_brightness_hw() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let mut ep_cache = None;
        let mut ep_id_cache = None;
        let mut sess_mgr_cache = None;
        ensure_current_endpoint(&mut ep_cache, &mut ep_id_cache, &mut sess_mgr_cache);
        assert!(ep_cache.is_some());
        let outputs = enumerate_audio_outputs();
        println!("audio_outputs={:?}", outputs);
        assert!(!outputs.is_empty());
        if let Some(svc) = connect_wmi_root() {
            let cur = get_wmi_brightness(&svc);
            let cached = prepare_wmi_brightness(&svc);
            if cur.is_some() {
                assert!(cached.is_some());
            }
            unsafe {
                let q = svc.ExecNotificationQuery(
                    &BSTR::from("WQL"),
                    &BSTR::from("SELECT * FROM WmiMonitorBrightnessEvent"),
                    WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                    None,
                );
                assert!(q.is_ok(), "WmiMonitorBrightnessEvent query failed: {:?}", q.err());
            }
        }
    }

    #[test]
    fn clean_capability_app_name_handles_packaged_and_underscore_exes() {
        assert_eq!(
            clean_capability_app_name("Microsoft.WindowsCamera_8wekyb3d8bbwe"),
            "Microsoft.WindowsCamera"
        );
        assert_eq!(
            clean_capability_app_name("C:#Program Files#OBS#obs_studio.exe"),
            "obs_studio"
        );
        assert_eq!(
            clean_capability_app_name("C:#Tools#My_Cam.EXE"),
            "My_Cam"
        );
    }

    #[test]
    fn probe_privacy_monitors() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        ensure_sensor_monitor_started();
        for _ in 0..20 {
            let done = live_sensor_cam()
                .lock()
                .map(|g| g.started && g.received_report)
                .unwrap_or(false);
            if done {
                break;
            }
            std::thread::sleep(Duration::from_millis(40));
        }

        let cam_state = live_sensor_cam().lock().unwrap().clone();
        println!(
            "sensor_cam: started={}, received_report={}, active={}, app={:?}",
            cam_state.started, cam_state.received_report, cam_state.active, cam_state.app
        );
        assert!(cam_state.started, "MFCreateSensorActivityMonitor should start on Windows 10/11");

        let (by_pid, stems) = collect_process_snapshot();
        println!("process_snapshot: pids={}, unique_stems={}", by_pid.len(), stems.len());
        assert!(!by_pid.is_empty());

        let mic_live = poll_live_capture_mic_status();
        let priv_state = poll_privacy_once();
        println!("mic_live={:?}, privacy={:?}", mic_live, priv_state);
    }

    #[test]
    fn osd_suppressor_burst_runs_cleanly() {
        HIDE_SYSTEM_OSD.store(true, Ordering::Release);
        trigger_osd_suppression_burst(150);
        std::thread::sleep(Duration::from_millis(60));
        assert!(OSD_BURST_UNTIL_MS.load(Ordering::Acquire) > 0);
    }
}
