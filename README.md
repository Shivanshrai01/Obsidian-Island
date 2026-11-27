# Obsidian Island 🖤

A macOS-inspired **Dynamic Island** for Windows — a sleek, always-on-top HUD that lives at the top center of your screen. Built with [Tauri 2](https://tauri.app/) + [React](https://react.dev/) + Rust.

---

## 📸 Screenshots

### Idle — Charging Pill
![Idle charging pill](screenshots/01-idle-charging.png)

### Expanded — Quick Apps, Clock & Date
![Expanded apps view](screenshots/02-expanded-apps.jpg)

### Media Player — Spotify Controls
![Media player](screenshots/03-media-player.jpg)

### Music Controls & Progress Bar
![Music controls](screenshots/04-music-controls.png)

### Settings Window
![Settings](screenshots/05-settings.png)

### Island Size & Thickness Sliders
![Size sliders](screenshots/06-size-sliders.png)

---

## ✨ Features

| Category | Highlights |
|---|---|
| **Media** | Real-time Spotify / YouTube / VLC / Apple Music controls, album art, synced lyrics, EQ bars, click to focus player |
| **System** | CPU, RAM, battery, charging pulse, Bluetooth, weather, brightness & volume |
| **Privacy** | Mic & camera in-use indicators (cross-platform safe) |
| **Quick Apps** | Customizable launcher with Lock PC, Terminal, Explorer, Task Manager, Win Settings |
| **Appearance** | Glass shader (WebGL2), Pitch Black, custom ShaderToy GLSL, 7 font families incl. Orbitron, Audiowide, Rajdhani |
| **Widgets** | Sticky note, timers, stopwatch, clipboard shelf, file drop zone, QR generator |
| **Tour** | First-launch 6-step onboarding tour, auto-open on fresh install |
| **Startup** | Spring + sheen animation on launch; 1.15 s desktop-settle delay when starting with Windows login |
| **Anti-copy** | Display-affinity screen-capture protection |

---

## 🏗️ Tech Stack

- **Frontend** — React 18, TypeScript, Vite, Tailwind CSS
- **Backend** — Rust (Tauri 2), Windows API (`windows-rs`)
- **IPC** — Tauri commands & events

---

## 🚀 Getting Started

### Prerequisites
- [Node.js 20+](https://nodejs.org/)
- [Rust & Cargo](https://rustup.rs/)
- [Tauri CLI v2](https://tauri.app/start/prerequisites/)
- Windows 10/11 (required — uses Win32 APIs)

### Development
```bash
npm install
npm run tauri dev
```

### Production Build
```bash
npm run tauri build --no-bundle
# Binary: src-tauri/target/release/obsidian-island.exe
```

---

## 📁 Project Structure

```
dinamic island/
├── src/                        # React frontend
│   ├── App.tsx                 # Root component, all state & effects
│   ├── index.css               # Animations, glass shader styles
│   ├── types.ts                # Shared TypeScript types
│   ├── components/
│   │   ├── MediaView.tsx       # Music / video player controls
│   │   ├── WidgetsView.tsx     # Quick apps, webcam, note, date
│   │   ├── SettingsWindow.tsx  # Floating settings panel
│   │   ├── OnboardingTour.tsx  # First-launch feature tour
│   │   ├── CompanionPet.tsx    # Virtual desktop companion
│   │   └── ...
│   ├── shaders/                # WebGL2 / ShaderToy GLSL runtime
│   └── utils/                  # Lyrics, weather, storage helpers
├── src-tauri/
│   ├── src/
│   │   ├── lib.rs              # Tauri setup, commands, tray, autostart
│   │   ├── media.rs            # GSMTC media session, open_media_source
│   │   ├── system.rs           # CPU/RAM/battery/privacy/OSD suppressor
│   │   ├── files.rs            # File ops, run_system_action (Lock PC)
│   │   ├── clipboard.rs        # Clipboard watcher & shelf
│   │   ├── audio.rs            # Audio peak/bands meter
│   │   └── qr.rs               # QR code generator
│   ├── icons/                  # App icons
│   ├── Cargo.toml
│   └── tauri.conf.json
├── index.html
├── package.json
├── vite.config.ts
└── tsconfig.json
```

---

## ⚙️ Settings & Customization

Right-click the island or use `Alt + Shift + Space` to toggle. Open **Settings** (gear icon) to:

- Choose screen edge dock & monitor
- Pick idle style: Floating Capsule / Notch / Hairline
- Select from 7 font families including Orbitron, Audiowide, Space Mono, Rajdhani, Rubik 80s Fade, Digital Numbers, NDot
- Apply a glass shader or write custom ShaderToy GLSL
- Enable Windows login auto-start
- Replay the onboarding tour

---

## 📄 License

Personal / private project. Source shared for educational purposes.
