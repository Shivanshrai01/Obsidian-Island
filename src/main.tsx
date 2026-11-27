import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { SettingsWindow } from "./components/SettingsWindow";
import "@fontsource/rubik-80s-fade/400.css";
import "@fontsource/audiowide/400.css";
import "@fontsource/orbitron/400.css";
import "@fontsource/orbitron/600.css";
import "@fontsource/orbitron/700.css";
import "@fontsource/space-mono/400.css";
import "@fontsource/space-mono/700.css";
import "@fontsource/space-grotesk/400.css";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/rajdhani/500.css";
import "@fontsource/rajdhani/600.css";
import "@fontsource/rajdhani/700.css";
import "./index.css";

declare global {
  interface Window {
    __OBSIDIAN_WINDOW__?: string;
    __OBSIDIAN_SECTION__?: string;
  }
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="w-screen h-screen bg-[#0b0d13] text-rose-300 p-6 font-mono text-xs overflow-auto">
          <div className="text-sm font-bold text-white mb-2">Obsidian UI Error</div>
          <div>{this.state.error.message}</div>
        </div>
      );
    }
    return this.props.children;
  }
}

let isSettingsWindow =
  window.__OBSIDIAN_WINDOW__ === "settings" ||
  new URLSearchParams(window.location.search).get("window") === "settings";

try {
  if (getCurrentWindow().label === "settings") {
    isSettingsWindow = true;
  }
} catch {
  // ignore outside Tauri runtime
}

if (isSettingsWindow) {
  document.documentElement.dataset.window = "settings";
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RootErrorBoundary>
      {isSettingsWindow ? <SettingsWindow /> : <App />}
    </RootErrorBoundary>
  </React.StrictMode>
);
