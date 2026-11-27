use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{LazyLock, Mutex, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession,
    GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Media::MediaPlaybackAutoRepeatMode;
use windows::Storage::Streams::DataReader;
use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
use windows::Win32::Media::Audio::{
    eMultimedia, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
    MMDeviceEnumerator, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::SystemInformation::GetSystemTimeAsFileTime;
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub has_session: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub app_id: String,
    pub is_playing: bool,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub playback_rate: f64,
    pub is_shuffle: bool,
    pub repeat_mode: String,
    pub supports_seek: bool,
    pub thumbnail: Option<String>,
}

impl Default for MediaState {
    fn default() -> Self {
        Self {
            has_session: false,
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            app_id: String::new(),
            is_playing: false,
            position_sec: 0.0,
            duration_sec: 0.0,
            playback_rate: 1.0,
            is_shuffle: false,
            repeat_mode: "none".to_string(),
            supports_seek: true,
            thumbnail: None,
        }
    }
}

static MEDIA_CACHE: LazyLock<RwLock<MediaState>> =
    LazyLock::new(|| RwLock::new(MediaState::default()));
static THUMB_CACHE: LazyLock<Mutex<(String, Option<String>)>> =
    LazyLock::new(|| Mutex::new((String::new(), None)));
static THUMB_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static AUDIO_PEAK_BITS: AtomicU32 = AtomicU32::new(0);
static AUDIO_BANDS: LazyLock<RwLock<[f32; 4]>> = LazyLock::new(|| RwLock::new([0.0; 4]));
static UI_EXPANDED: AtomicBool = AtomicBool::new(false);

pub fn set_ui_expanded_hint(expanded: bool) {
    UI_EXPANDED.store(expanded, Ordering::Relaxed);
}

fn init_mta_winrt() {
    unsafe {
        let _ = RoInitialize(RO_INIT_MULTITHREADED);
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn session_app_id(session: &GlobalSystemMediaTransportControlsSession) -> String {
    session
        .SourceAppUserModelId()
        .map(|s| s.to_string())
        .unwrap_or_default()
}

fn session_is_playing(session: &GlobalSystemMediaTransportControlsSession) -> bool {
    session
        .GetPlaybackInfo()
        .and_then(|info| info.PlaybackStatus())
        .map(|status| status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
        .unwrap_or(false)
}

fn pick_best_session(
    manager: &GlobalSystemMediaTransportControlsSessionManager,
) -> Option<(
    GlobalSystemMediaTransportControlsSession,
    String,
    String,
    String,
    Option<windows::Storage::Streams::IRandomAccessStreamReference>,
)> {
    let mut candidates: Vec<GlobalSystemMediaTransportControlsSession> = Vec::new();
    if let Ok(sessions) = manager.GetSessions() {
        let count = sessions.Size().unwrap_or(0);
        for i in 0..count {
            if let Ok(s) = sessions.GetAt(i) {
                candidates.push(s);
            }
        }
    }
    if candidates.is_empty() {
        if let Ok(cur) = manager.GetCurrentSession() {
            candidates.push(cur);
        }
    }

    let current_id = manager
        .GetCurrentSession()
        .ok()
        .map(|s| session_app_id(&s));

    let mut best: Option<(
        i32,
        GlobalSystemMediaTransportControlsSession,
        String,
        String,
        String,
        Option<windows::Storage::Streams::IRandomAccessStreamReference>,
    )> = None;

    for session in candidates {
        let playing = session_is_playing(&session);
        let app_id = session_app_id(&session);
        let props = session
            .TryGetMediaPropertiesAsync()
            .ok()
            .and_then(|op| op.get().ok());

        let (title, artist, album, thumb) = if let Some(p) = props {
            (
                p.Title().map(|s| s.to_string()).unwrap_or_default(),
                p.Artist().map(|s| s.to_string()).unwrap_or_default(),
                p.AlbumTitle().map(|s| s.to_string()).unwrap_or_default(),
                p.Thumbnail().ok(),
            )
        } else {
            (String::new(), String::new(), String::new(), None)
        };

        let has_meta = !title.is_empty() || !artist.is_empty();
        let is_cur = current_id.as_deref() == Some(&app_id) && !app_id.is_empty();

        let score = (if playing { 100 } else { 0 })
            + (if has_meta { 30 } else { 0 })
            + (if is_cur { 10 } else { 0 })
            + (if !app_id.is_empty() { 1 } else { 0 });

        if best.as_ref().map(|b| score > b.0).unwrap_or(true) {
            best = Some((score, session, title, artist, album, thumb));
        }
    }

    best.map(|(_, s, t, a, al, th)| (s, t, a, al, th))
}

fn spawn_thumbnail_decode(track_key: String, app: AppHandle) {
    if THUMB_IN_FLIGHT.swap(true, Ordering::AcqRel) {
        return;
    }
    std::thread::spawn(move || {
        init_mta_winrt();
        let decoded = (|| -> Option<String> {
            let mgr = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
                .ok()?
                .get()
                .ok()?;
            let (session, title, artist, _, thumb_ref) = pick_best_session(&mgr)?;
            let found_key = format!("{}|{}|{}", title, artist, session_app_id(&session));
            if found_key != track_key {
                return None;
            }
            let stream = thumb_ref?.OpenReadAsync().ok()?.get().ok()?;
            let size = stream.Size().ok()? as usize;
            if size == 0 || size > 4 * 1024 * 1024 {
                return None;
            }
            let content_type = stream
                .ContentType()
                .map(|s| s.to_string())
                .unwrap_or_else(|_| "image/png".to_string());
            let mime = if content_type.starts_with("image/") {
                content_type
            } else {
                "image/png".to_string()
            };
            let reader = DataReader::CreateDataReader(&stream).ok()?;
            let loaded = reader.LoadAsync(size as u32).ok()?.get().ok()? as usize;
            if loaded == 0 {
                return None;
            }
            let mut bytes = vec![0u8; loaded];
            reader.ReadBytes(&mut bytes).ok()?;
            Some(format!("data:{};base64,{}", mime, BASE64.encode(&bytes)))
        })();

        if let Ok(mut tc) = THUMB_CACHE.lock() {
            *tc = (track_key.clone(), decoded.clone());
        }
        if let Ok(mut mc) = MEDIA_CACHE.write() {
            let cur_key = format!("{}|{}|{}", mc.title, mc.artist, mc.app_id);
            if cur_key == track_key {
                mc.thumbnail = decoded;
                let _ = app.emit("media-updated", mc.clone());
            }
        }
        THUMB_IN_FLIGHT.store(false, Ordering::Release);
    });
}

struct TimelineSnapshot {
    start_sec: f64,
    pos_sec: f64,
    duration_sec: f64,
    is_playing: bool,
    playback_rate: f64,
    is_shuffle: bool,
    repeat_mode: String,
    supports_seek: bool,
}

fn read_timeline_snapshot(session: &GlobalSystemMediaTransportControlsSession) -> TimelineSnapshot {
    let mut is_playing = false;
    let mut playback_rate = 1.0f64;
    let mut is_shuffle = false;
    let mut repeat_mode = "none".to_string();
    let mut supports_seek = true;

    if let Ok(info) = session.GetPlaybackInfo() {
        is_playing = info
            .PlaybackStatus()
            .map(|s| s == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);
        playback_rate = info
            .PlaybackRate()
            .and_then(|r| r.Value())
            .ok()
            .filter(|v| *v >= 0.25 && *v <= 4.0)
            .unwrap_or(1.0);
        is_shuffle = info
            .IsShuffleActive()
            .and_then(|r| r.Value())
            .unwrap_or(false);
        repeat_mode = match info.AutoRepeatMode().and_then(|r| r.Value()).ok() {
            Some(MediaPlaybackAutoRepeatMode::Track) => "track".to_string(),
            Some(MediaPlaybackAutoRepeatMode::List) => "list".to_string(),
            _ => "none".to_string(),
        };
        supports_seek = info
            .Controls()
            .and_then(|c| c.IsPlaybackPositionEnabled())
            .unwrap_or(true);
    }

    let (start_sec, pos_sec, duration_sec) = match session.GetTimelineProperties() {
        Ok(tl) => {
            let start = tl
                .StartTime()
                .map(|t| t.Duration as f64 / 10_000_000.0)
                .unwrap_or(0.0)
                .max(0.0);
            let end = tl
                .EndTime()
                .map(|t| t.Duration as f64 / 10_000_000.0)
                .unwrap_or(0.0)
                .max(0.0);
            let raw_pos = tl
                .Position()
                .map(|t| t.Duration as f64 / 10_000_000.0)
                .unwrap_or(0.0)
                .max(0.0);
            let dur = (end - start).max(0.0);
            let base_pos = (raw_pos - start).max(0.0);

            let ft = unsafe { GetSystemTimeAsFileTime() };
            let now_ticks = ((ft.dwHighDateTime as i64) << 32) | (ft.dwLowDateTime as i64);
            let updated_ticks = tl.LastUpdatedTime().map(|d| d.UniversalTime).unwrap_or(0);
            let elapsed = if is_playing
                && updated_ticks > 116_444_736_000_000_000
                && now_ticks > updated_ticks
            {
                ((now_ticks - updated_ticks) as f64 / 10_000_000.0).min(86_400.0)
            } else {
                0.0
            };

            let mut live_pos = (base_pos + elapsed * playback_rate).max(0.0);
            if dur > 0.0 {
                live_pos = live_pos.min(dur);
            }
            (start, live_pos, dur)
        }
        Err(_) => (0.0, 0.0, 0.0),
    };

    TimelineSnapshot {
        start_sec,
        pos_sec,
        duration_sec,
        is_playing,
        playback_rate,
        is_shuffle,
        repeat_mode,
        supports_seek,
    }
}

fn poll_media_once(
    manager: &mut Option<GlobalSystemMediaTransportControlsSessionManager>,
    last_mgr_refresh: &mut Instant,
    app: &AppHandle,
) -> MediaState {
    if manager.is_none() || last_mgr_refresh.elapsed() > Duration::from_secs(4) {
        if let Ok(mgr) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.get())
        {
            *manager = Some(mgr);
            *last_mgr_refresh = Instant::now();
        }
    }

    let Some(mgr) = manager.as_ref() else {
        return MediaState::default();
    };

    let Some((session, title, artist, album, thumb_ref)) = pick_best_session(mgr) else {
        if let Ok(mut tc) = THUMB_CACHE.lock() {
            *tc = (String::new(), None);
        }
        return MediaState::default();
    };

    let app_id = session_app_id(&session);
    let snap = read_timeline_snapshot(&session);

    let current_key = format!("{}|{}|{}", title, artist, app_id);
    let mut cached_thumb = None;
    let mut need_decode = false;
    if let Ok(mut tc) = THUMB_CACHE.lock() {
        if tc.0 == current_key {
            cached_thumb = tc.1.clone();
        } else {
            *tc = (current_key.clone(), None);
            need_decode = thumb_ref.is_some();
        }
    }

    if need_decode && thumb_ref.is_some() {
        spawn_thumbnail_decode(current_key, app.clone());
    }

    MediaState {
        has_session: !title.is_empty() || !artist.is_empty() || snap.is_playing,
        title,
        artist,
        album,
        app_id,
        is_playing: snap.is_playing,
        position_sec: snap.pos_sec,
        duration_sec: snap.duration_sec,
        playback_rate: snap.playback_rate,
        is_shuffle: snap.is_shuffle,
        repeat_mode: snap.repeat_mode,
        supports_seek: snap.supports_seek,
        thumbnail: cached_thumb,
    }
}

fn acquire_audio_meter() -> Option<IAudioMeterInformation> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia).ok()?;
        device.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None).ok()
    }
}

struct LoopbackCapture {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    channels: usize,
    sample_rate: f32,
    is_float32: bool,
}

fn acquire_loopback() -> Option<LoopbackCapture> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia).ok()?;
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None).ok()?;
        let pwfx: *mut WAVEFORMATEX = client.GetMixFormat().ok()?;
        if pwfx.is_null() {
            return None;
        }
        let channels = ((*pwfx).nChannels).max(1) as usize;
        let sample_rate = ((*pwfx).nSamplesPerSec).max(8000) as f32;
        let bits = (*pwfx).wBitsPerSample;
        let tag = (*pwfx).wFormatTag;
        let is_float32 = bits == 32 && (tag == 3 || tag == 0xFFFE);

        let init_res = client.Initialize(
            AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_LOOPBACK,
            400_000,
            0,
            pwfx,
            None,
        );
        CoTaskMemFree(Some(pwfx as *const _));
        init_res.ok()?;

        let capture: IAudioCaptureClient = client.GetService().ok()?;
        client.Start().ok()?;
        Some(LoopbackCapture {
            client,
            capture,
            channels,
            sample_rate,
            is_float32,
        })
    }
}

fn goertzel_mag(samples: &[f32], target_hz: f32, sample_rate: f32) -> f32 {
    if samples.len() < 32 {
        return 0.0;
    }
    let n = samples.len() as f32;
    let omega = 2.0 * std::f32::consts::PI * target_hz / sample_rate;
    let coeff = 2.0 * omega.cos();
    let mut s_prev = 0.0f32;
    let mut s_prev2 = 0.0f32;
    for &x in samples {
        let s = x + coeff * s_prev - s_prev2;
        s_prev2 = s_prev;
        s_prev = s;
    }
    let power = (s_prev * s_prev + s_prev2 * s_prev2 - coeff * s_prev * s_prev2).max(0.0);
    (power.sqrt() / (n * 0.32)).clamp(0.0, 1.0)
}

fn sample_loopback_bands(lb: &LoopbackCapture) -> Option<[f32; 4]> {
    if !lb.is_float32 {
        return None;
    }
    unsafe {
        let mut mono = Vec::with_capacity(512);
        loop {
            let pkt = lb.capture.GetNextPacketSize().ok()?;
            if pkt == 0 {
                break;
            }
            let mut pdata = std::ptr::null_mut();
            let mut frames = 0u32;
            let mut flags = 0u32;
            lb.capture
                .GetBuffer(&mut pdata, &mut frames, &mut flags, None, None)
                .ok()?;
            if (flags & 0x2) == 0 && !pdata.is_null() && frames > 0 {
                let floats =
                    std::slice::from_raw_parts(pdata as *const f32, frames as usize * lb.channels);
                for ch_frame in floats.chunks_exact(lb.channels) {
                    let sum: f32 = ch_frame.iter().copied().sum();
                    mono.push(sum / lb.channels as f32);
                }
            }
            let _ = lb.capture.ReleaseBuffer(frames);
            if mono.len() >= 1024 {
                break;
            }
        }
        if mono.len() < 48 {
            return None;
        }
        let start = mono.len().saturating_sub(256);
        let win = &mono[start..];
        let b0 = goertzel_mag(win, 75.0, lb.sample_rate);
        let b1 = goertzel_mag(win, 280.0, lb.sample_rate);
        let b2 = goertzel_mag(win, 1150.0, lb.sample_rate);
        let b3 = goertzel_mag(win, 4400.0, lb.sample_rate);
        Some([b0, b1, b2, b3])
    }
}

pub fn start_media_workers(app: AppHandle) {
    let app_media = app.clone();
    std::thread::spawn(move || {
        init_mta_winrt();
        let mut manager: Option<GlobalSystemMediaTransportControlsSessionManager> = None;
        let mut last_mgr_refresh = Instant::now() - Duration::from_secs(10);
        let mut prev_emitted: Option<MediaState> = None;

        loop {
            let next = poll_media_once(&mut manager, &mut last_mgr_refresh, &app_media);
            let is_playing = next.is_playing;

            let changed = match &prev_emitted {
                None => true,
                Some(prev) => {
                    prev.has_session != next.has_session
                        || prev.title != next.title
                        || prev.artist != next.artist
                        || prev.app_id != next.app_id
                        || prev.is_playing != next.is_playing
                        || prev.is_shuffle != next.is_shuffle
                        || prev.repeat_mode != next.repeat_mode
                        || (prev.playback_rate - next.playback_rate).abs() > 0.05
                        || prev.thumbnail != next.thumbnail
                        || (next.is_playing
                            && (next.position_sec - prev.position_sec).abs() >= 0.4)
                        || (!next.is_playing
                            && (next.position_sec - prev.position_sec).abs() >= 0.25)
                        || (next.duration_sec - prev.duration_sec).abs() >= 0.5
                }
            };

            if changed {
                if let Ok(mut guard) = MEDIA_CACHE.write() {
                    *guard = next.clone();
                }
                let _ = app_media.emit("media-updated", &next);
                prev_emitted = Some(next);
            }

            std::thread::sleep(Duration::from_millis(if is_playing { 400 } else { 1100 }));
        }
    });

    std::thread::spawn(move || {
        init_mta_winrt();
        let mut meter: Option<IAudioMeterInformation> = None;
        let mut loopback: Option<LoopbackCapture> = None;
        let mut ticks = 0u32;
        let mut last_sent_peak = -1.0f32;
        let mut smooth_bands = [0.0f32; 4];

        loop {
            let playing = MEDIA_CACHE.read().map(|m| m.is_playing).unwrap_or(false);
            let expanded = UI_EXPANDED.load(Ordering::Relaxed);

            if !playing && !expanded {
                if last_sent_peak > 0.005 {
                    last_sent_peak = 0.0;
                    smooth_bands = [0.0; 4];
                    AUDIO_PEAK_BITS.store(0.0f32.to_bits(), Ordering::Relaxed);
                    if let Ok(mut g) = AUDIO_BANDS.write() {
                        *g = smooth_bands;
                    }
                    let _ = app.emit("audio-peak", 0.0f32);
                    let _ = app.emit("audio-bands", smooth_bands);
                }
                if let Some(lb) = loopback.take() {
                    unsafe {
                        let _ = lb.client.Stop();
                    }
                }
                std::thread::sleep(Duration::from_millis(300));
                continue;
            }

            if meter.is_none() || ticks % 90 == 0 {
                meter = acquire_audio_meter();
            }
            if loopback.is_none() && (playing || expanded) {
                loopback = acquire_loopback();
            }
            ticks = ticks.wrapping_add(1);

            let peak = if let Some(m) = meter.as_ref() {
                match unsafe { m.GetPeakValue() } {
                    Ok(v) => v.clamp(0.0, 1.0),
                    Err(_) => {
                        meter = None;
                        0.0
                    }
                }
            } else {
                0.0
            };

            let raw_bands = loopback
                .as_ref()
                .and_then(sample_loopback_bands)
                .unwrap_or([peak * 0.95, peak * 0.85, peak * 0.65, peak * 0.45]);

            for i in 0..4 {
                smooth_bands[i] = smooth_bands[i] * 0.45 + raw_bands[i] * 0.55;
            }

            AUDIO_PEAK_BITS.store(peak.to_bits(), Ordering::Relaxed);
            if let Ok(mut g) = AUDIO_BANDS.write() {
                *g = smooth_bands;
            }
            if (peak - last_sent_peak).abs() > 0.015 || (peak == 0.0 && last_sent_peak != 0.0) {
                last_sent_peak = peak;
                let _ = app.emit("audio-peak", peak);
            }
            if peak > 0.008 || smooth_bands.iter().any(|&v| v > 0.01) {
                let _ = app.emit("audio-bands", smooth_bands);
            }

            std::thread::sleep(Duration::from_millis(45));
        }
    });
}

#[tauri::command]
pub fn get_media_state() -> MediaState {
    MEDIA_CACHE
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_audio_peak() -> f32 {
    f32::from_bits(AUDIO_PEAK_BITS.load(Ordering::Relaxed))
}

#[tauri::command]
pub fn get_audio_bands() -> [f32; 4] {
    AUDIO_BANDS.read().map(|g| *g).unwrap_or([0.0; 4])
}

#[tauri::command]
pub async fn media_control(action: String, seek_sec: Option<f64>) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        init_mta_winrt();
        let Ok(manager) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.get())
        else {
            return false;
        };
        let Some((session, _, _, _, _)) = pick_best_session(&manager) else {
            return false;
        };

        let snap = read_timeline_snapshot(&session);

        match action.as_str() {
            "toggle" => session
                .TryTogglePlayPauseAsync()
                .and_then(|op| op.get())
                .unwrap_or(false),
            "next" => session
                .TrySkipNextAsync()
                .and_then(|op| op.get())
                .unwrap_or(false),
            "prev" => session
                .TrySkipPreviousAsync()
                .and_then(|op| op.get())
                .unwrap_or(false),
            "seek" | "seek_rel" => {
                if let Some(sec) = seek_sec {
                    let target_rel = if action == "seek_rel" {
                        let raw = (snap.pos_sec + sec).max(0.0);
                        if snap.duration_sec > 0.0 {
                            raw.min(snap.duration_sec)
                        } else {
                            raw
                        }
                    } else {
                        sec.max(0.0)
                    };
                    let ticks = ((snap.start_sec + target_rel) * 10_000_000.0).round() as i64;
                    let ok = session
                        .TryChangePlaybackPositionAsync(ticks)
                        .and_then(|op| op.get())
                        .unwrap_or(false);
                    if ok {
                        if let Ok(mut mc) = MEDIA_CACHE.write() {
                            mc.position_sec = target_rel;
                        }
                    }
                    ok
                } else {
                    false
                }
            }
            "shuffle" => {
                let next_shuffle = !snap.is_shuffle;
                let ok = session
                    .TryChangeShuffleActiveAsync(next_shuffle)
                    .and_then(|op| op.get())
                    .unwrap_or(false);
                if ok {
                    if let Ok(mut mc) = MEDIA_CACHE.write() {
                        mc.is_shuffle = next_shuffle;
                    }
                }
                ok
            }
            "repeat" => {
                let (next_mode, next_label) = match snap.repeat_mode.as_str() {
                    "none" => (MediaPlaybackAutoRepeatMode::List, "list"),
                    "list" => (MediaPlaybackAutoRepeatMode::Track, "track"),
                    _ => (MediaPlaybackAutoRepeatMode::None, "none"),
                };
                let ok = session
                    .TryChangeAutoRepeatModeAsync(next_mode)
                    .and_then(|op| op.get())
                    .unwrap_or(false);
                if ok {
                    if let Ok(mut mc) = MEDIA_CACHE.write() {
                        mc.repeat_mode = next_label.to_string();
                    }
                }
                ok
            }
            "rate" => {
                let target_rate = seek_sec.unwrap_or(1.0).clamp(0.25, 4.0);
                let ok = session
                    .TryChangePlaybackRateAsync(target_rate)
                    .and_then(|op| op.get())
                    .unwrap_or(false);
                if ok {
                    if let Ok(mut mc) = MEDIA_CACHE.write() {
                        mc.playback_rate = target_rate;
                    }
                }
                ok
            }
            _ => false,
        }
    })
    .await
    .unwrap_or(false)
}

fn media_source_search_terms(app_id: &str) -> Vec<String> {
    let low = app_id.trim().to_ascii_lowercase();
    if low.is_empty() {
        return Vec::new();
    }
    let before_bang = low.split('!').next().unwrap_or(&low);
    let base = before_bang
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(before_bang)
        .split('_')
        .next()
        .unwrap_or(before_bang);
    let stem = base.strip_suffix(".exe").unwrap_or(base);

    let mut terms = Vec::new();
    let push_uniq = |list: &mut Vec<String>, s: &str| {
        if !s.is_empty() && !list.iter().any(|x| x == s) {
            list.push(s.to_string());
        }
    };

    if stem.contains("spotify") || low.contains("spotify") {
        push_uniq(&mut terms, "spotify");
    } else if stem.contains("msedge") || stem == "edge" || low.contains("msedge") {
        push_uniq(&mut terms, "msedge");
        push_uniq(&mut terms, "edge");
    } else if stem.contains("chrome") {
        push_uniq(&mut terms, "chrome");
    } else if stem.contains("firefox") {
        push_uniq(&mut terms, "firefox");
    } else if stem.contains("brave") {
        push_uniq(&mut terms, "brave");
    } else if stem.contains("opera") {
        push_uniq(&mut terms, "opera");
    } else if stem.contains("applemusic") || low.contains("applemusic") {
        push_uniq(&mut terms, "applemusic");
        push_uniq(&mut terms, "apple music");
    } else if stem.contains("zunemusic") || stem.contains("mediaplayer") {
        push_uniq(&mut terms, "microsoft.media.player");
        push_uniq(&mut terms, "music.ui");
        push_uniq(&mut terms, "video.ui");
        push_uniq(&mut terms, "media player");
    }
    push_uniq(&mut terms, stem);
    terms
}

fn score_media_window(
    app_id: &str,
    media_title: &str,
    media_artist: &str,
    proc_stem_low: &str,
    cls: &str,
    win_title: &str,
) -> i32 {
    if matches!(
        cls,
        "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "IME" | "MSCTFIME UI"
    ) {
        return -1;
    }

    let terms = media_source_search_terms(app_id);
    let wt_low = win_title.to_ascii_lowercase();
    let title_low = media_title.trim().to_ascii_lowercase();
    let artist_low = media_artist.trim().to_ascii_lowercase();

    let is_uwp_frame = cls == "ApplicationFrameWindow";
    let proc_match = !proc_stem_low.is_empty()
        && terms
            .iter()
            .any(|t| proc_stem_low == t || proc_stem_low.contains(t));
    let uwp_title_match = is_uwp_frame && terms.iter().any(|t| wt_low.contains(t));

    if wt_low.is_empty() && !proc_match {
        return -1;
    }

    let mut score = 0i32;
    if proc_match {
        score += 100;
    } else if uwp_title_match {
        score += 110;
    }

    if !title_low.is_empty() && !wt_low.is_empty() {
        if wt_low.contains(&title_low) {
            score += 260;
        } else {
            let prefix: String = title_low.chars().take(16).collect();
            if prefix.chars().count() >= 6 && wt_low.contains(&prefix) {
                score += 180;
            }
        }
    }

    if !artist_low.is_empty() && wt_low.contains(&artist_low) {
        score += 80;
    }

    if proc_match
        && (wt_low.contains("youtube")
            || wt_low.contains("spotify")
            || wt_low.contains("soundcloud")
            || wt_low.contains("music"))
    {
        score += 45;
    }

    if !wt_low.is_empty() {
        score += 30;
    } else {
        score -= 80;
    }

    score
}

unsafe fn proc_info_for_pid(pid: u32) -> (String, String) {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    if pid == 0 {
        return (String::new(), String::new());
    }
    let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
        return (String::new(), String::new());
    };
    let mut buf = [0u16; 520];
    let mut len = buf.len() as u32;
    let ok =
        QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
            .is_ok();
    let _ = CloseHandle(handle);
    if !ok || len == 0 {
        return (String::new(), String::new());
    }
    let full = String::from_utf16_lossy(&buf[..len as usize]);
    let stem = std::path::Path::new(&full)
        .file_stem()
        .map(|s| s.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    (stem, full)
}

unsafe fn bring_hwnd_to_foreground(hwnd: windows::Win32::Foundation::HWND) -> bool {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        AllowSetForegroundWindow, BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId,
        IsIconic, SetForegroundWindow, ShowWindow, ASFW_ANY, SW_RESTORE, SW_SHOW,
    };

    let _ = AllowSetForegroundWindow(ASFW_ANY);
    let fg = GetForegroundWindow();
    let fg_tid = if !fg.0.is_null() {
        GetWindowThreadProcessId(fg, None)
    } else {
        0
    };
    let cur_tid = GetCurrentThreadId();
    let attached = fg_tid != 0 && fg_tid != cur_tid && AttachThreadInput(cur_tid, fg_tid, true).as_bool();

    if IsIconic(hwnd).as_bool() {
        let _ = ShowWindow(hwnd, SW_RESTORE);
    } else {
        let _ = ShowWindow(hwnd, SW_SHOW);
    }
    let _ = BringWindowToTop(hwnd);
    let ok = SetForegroundWindow(hwnd).as_bool();

    if attached {
        let _ = AttachThreadInput(cur_tid, fg_tid, false);
    }
    ok || !IsIconic(hwnd).as_bool()
}

#[tauri::command]
pub async fn open_media_source() -> bool {
    let snapshot = MEDIA_CACHE.read().map(|g| g.clone()).unwrap_or_default();
    if !snapshot.has_session {
        return false;
    }

    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::core::{w, HSTRING, PCWSTR};
        use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
        use windows::Win32::UI::Shell::{
            ApplicationActivationManager, IApplicationActivationManager, ShellExecuteW, AO_NONE,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetClassNameW, GetWindowLongW, GetWindowTextW, GetWindowThreadProcessId,
            IsWindowVisible, GWL_EXSTYLE, SW_SHOWNORMAL, WS_EX_TOOLWINDOW,
        };

        init_mta_winrt();

        struct SearchCtx {
            app_id: String,
            title: String,
            artist: String,
            self_pid: u32,
            best_score: i32,
            best_hwnd: isize,
        }

        unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut SearchCtx);
            if !IsWindowVisible(hwnd).as_bool() {
                return true.into();
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == ctx.self_pid {
                return true.into();
            }
            let mut title_buf = [0u16; 260];
            let tlen = GetWindowTextW(hwnd, &mut title_buf);
            let win_title = if tlen > 0 {
                String::from_utf16_lossy(&title_buf[..tlen as usize])
            } else {
                String::new()
            };

            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            if (ex & WS_EX_TOOLWINDOW.0) != 0
                && (ctx.title.is_empty()
                    || !win_title
                        .to_ascii_lowercase()
                        .contains(&ctx.title.trim().to_ascii_lowercase()))
            {
                return true.into();
            }

            let mut cls_buf = [0u16; 128];
            let clen = GetClassNameW(hwnd, &mut cls_buf);
            let cls = if clen > 0 {
                String::from_utf16_lossy(&cls_buf[..clen as usize])
            } else {
                String::new()
            };

            let (proc_stem, _) = proc_info_for_pid(pid);
            let score = score_media_window(
                &ctx.app_id,
                &ctx.title,
                &ctx.artist,
                &proc_stem,
                &cls,
                &win_title,
            );
            if score > ctx.best_score {
                ctx.best_score = score;
                ctx.best_hwnd = hwnd.0 as isize;
            }
            true.into()
        }

        let mut ctx = SearchCtx {
            app_id: snapshot.app_id.clone(),
            title: snapshot.title.clone(),
            artist: snapshot.artist.clone(),
            self_pid: std::process::id(),
            best_score: 49,
            best_hwnd: 0,
        };
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut ctx as *mut SearchCtx as isize));

        if ctx.best_hwnd != 0 {
            let hwnd = HWND(ctx.best_hwnd as *mut std::ffi::c_void);
            if bring_hwnd_to_foreground(hwnd) {
                return true;
            }
        }

        if snapshot.app_id.contains('!') {
            if let Ok(mgr) = CoCreateInstance::<_, IApplicationActivationManager>(
                &ApplicationActivationManager,
                None,
                CLSCTX_ALL,
            ) {
                let aumid = HSTRING::from(snapshot.app_id.as_str());
                if mgr.ActivateApplication(&aumid, PCWSTR::null(), AO_NONE).is_ok() {
                    return true;
                }
            }
        }

        if snapshot.app_id.to_ascii_lowercase().contains("spotify") {
            let res = ShellExecuteW(
                HWND::default(),
                w!("open"),
                w!("spotify:"),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            );
            if (res.0 as isize) > 32 {
                return true;
            }
        }

        false
    })
    .await
    .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gsmtc_and_audio_meter_work_off_main_thread() {
        init_mta_winrt();
        let mgr = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.get());
        assert!(mgr.is_ok(), "GSMTC RequestAsync should succeed in MTA WinRT");
        if let Ok(m) = mgr {
            let _ = pick_best_session(&m);
        }
        let _ = acquire_audio_meter();
    }

    #[test]
    fn media_window_scoring_prefers_matching_browser_title() {
        let s_drive = score_media_window(
            "chrome.exe",
            "Lo-fi Beats Mix",
            "ChilledCow",
            "chrome",
            "Chrome_WidgetWin_1",
            "My Drive - Google Chrome",
        );
        let s_yt = score_media_window(
            "chrome.exe",
            "Lo-fi Beats Mix",
            "ChilledCow",
            "chrome",
            "Chrome_WidgetWin_1",
            "Lo-fi Beats Mix - YouTube - Google Chrome",
        );
        assert!(s_yt > s_drive && s_yt >= 300);

        let s_spotify = score_media_window(
            "Spotify.exe",
            "Fas Jayib Dosara Se",
            "Shivani Singh",
            "spotify",
            "Chrome_WidgetWin_1",
            "Shivani Singh - Fas Jayib Dosara Se",
        );
        assert!(s_spotify >= 400);
    }
}
