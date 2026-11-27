import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  ClipboardList,
  ClipboardPaste,
  Copy,
  ExternalLink,
  File,
  FileArchive,
  Folder,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Inbox,
  Plus,
  QrCode,
  Trash2,
  X,
} from "lucide-react";
import type { ClipboardEntry, DroppedFileInfo, LanShareInfo } from "../types";

interface FileDropViewProps {
  files: DroppedFileInfo[];
  clipboard: ClipboardEntry[];
  clipboardEnabled: boolean;
  isDraggingOver: boolean;
  accentHex: string;
  pasteSignal?: { id: number; status: string } | null;
  onAddFiles: (items: DroppedFileInfo[]) => void;
  onRemoveFile: (path: string) => void;
  onClearAll: () => void;
}

function formatBytes(bytes: number, isDir: boolean): string {
  if (isDir) return "Folder";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const FileDropView: React.FC<FileDropViewProps> = ({
  files,
  clipboard,
  clipboardEnabled,
  isDraggingOver,
  accentHex,
  pasteSignal,
  onAddFiles,
  onRemoveFile,
  onClearAll,
}) => {
  const [subTab, setSubTab] = useState<"shelf" | "clip">("shelf");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pasteStatus, setPasteStatus] = useState<string | null>(null);
  const [shareInfo, setShareInfo] = useState<LanShareInfo | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; path: string } | null>(
    null
  );

  useEffect(() => {
    if (!pasteSignal) return;
    if (pasteSignal.status.startsWith("Pasted")) {
      setSubTab("shelf");
    }
    setPasteStatus(pasteSignal.status);
    const t = setTimeout(() => setPasteStatus(null), 1500);
    return () => clearTimeout(t);
  }, [pasteSignal]);

  const handleQuickPaste = async () => {
    try {
      const items = await invoke<DroppedFileInfo[]>("paste_clipboard_to_shelf", {
        allowText: true,
      });
      if (items.length > 0) {
        onAddFiles(items);
        setSubTab("shelf");
        setPasteStatus(`Pasted ${items.length}`);
      } else {
        setPasteStatus("Empty");
      }
    } catch {
      setPasteStatus("Failed");
    }
    setTimeout(() => setPasteStatus(null), 1500);
  };

  const handleBrowseFiles = async () => {
    const picked = await invoke<DroppedFileInfo[]>("pick_files_dialog");
    if (picked.length > 0) {
      onAddFiles(picked);
    }
  };

  const copyPaths = async (paths: string[], key: string) => {
    const ok = await invoke<boolean>("copy_files_to_clipboard", { paths });
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1400);
    }
  };

  const handleZip = async () => {
    if (files.length === 0 || zipBusy) return;
    setZipBusy(true);
    try {
      const zipped = await invoke<DroppedFileInfo>("zip_shelf_files", {
        paths: files.map((f) => f.path),
      });
      onAddFiles([zipped]);
    } catch {
      // ignore
    } finally {
      setZipBusy(false);
    }
  };

  const handleToggleLanShare = async () => {
    if (shareInfo?.running) {
      await invoke("stop_lan_share");
      setShareInfo(null);
      return;
    }
    if (files.length === 0 || shareBusy) return;
    setShareBusy(true);
    try {
      const info = await invoke<LanShareInfo>("start_lan_share", {
        paths: files.map((f) => f.path),
      });
      setShareInfo(info);
    } catch {
      // ignore
    } finally {
      setShareBusy(false);
    }
  };

  const handleCardMouseDown = (e: React.MouseEvent, path: string) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY, path };
  };

  const handleCardMouseMove = (e: React.MouseEvent) => {
    const start = dragStartRef.current;
    if (!start || !(e.buttons & 1)) {
      dragStartRef.current = null;
      return;
    }
    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    if (dist > 6) {
      const pathToDrag = start.path;
      dragStartRef.current = null;
      void invoke("start_file_drag", { paths: [pathToDrag] });
    }
  };

  return (
    <div className="flex flex-col gap-1.5 h-full">
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-0.5 p-0.5 rounded-full bg-white/6 border border-white/8">
          <button
            onClick={() => setSubTab("shelf")}
            className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition cursor-pointer flex items-center gap-1 ${
              subTab === "shelf"
                ? "bg-white/16 text-white"
                : "text-white/55 hover:text-white"
            }`}
          >
            <Inbox className="w-2.5 h-2.5" />
            Shelf {files.length > 0 ? `(${files.length})` : ""}
          </button>
          <button
            onClick={() => setSubTab("clip")}
            className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition cursor-pointer flex items-center gap-1 ${
              subTab === "clip"
                ? "bg-white/16 text-white"
                : "text-white/55 hover:text-white"
            }`}
          >
            <ClipboardList className="w-2.5 h-2.5" />
            Clipboard {clipboard.length > 0 ? `(${clipboard.length})` : ""}
          </button>
        </div>

        {subTab === "shelf" ? (
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => void handleQuickPaste()}
              className="px-2 py-0.5 rounded-lg text-[10px] font-medium glass-card glass-card-hover text-white/85 flex items-center gap-1 cursor-pointer transition"
              data-tip="Paste files, screenshot, or text (Ctrl+V)"
              aria-label="Paste from clipboard"
            >
              <ClipboardPaste className="w-3 h-3" />
              {pasteStatus ?? "Paste"}
            </button>
            <button
              onClick={() => void handleBrowseFiles()}
              className="px-2 py-0.5 rounded-lg text-[10px] font-medium glass-card glass-card-hover text-white/85 flex items-center gap-1 cursor-pointer transition"
              data-tip="Pick files from Explorer"
              aria-label="Pick files from Explorer"
            >
              <FolderPlus className="w-3 h-3" />
              Browse
            </button>

            {files.length > 0 && (
              <>
                <button
                  onClick={() => void handleZip()}
                  disabled={zipBusy}
                  className="px-1.5 py-0.5 rounded-lg text-[10px] font-medium glass-card glass-card-hover text-white/85 flex items-center gap-1 cursor-pointer transition"
                  data-tip="Bundle dropped files into a ZIP"
                  aria-label="Bundle dropped files into a ZIP"
                >
                  <FileArchive className="w-3 h-3" />
                  {zipBusy ? "..." : "ZIP"}
                </button>
                <button
                  onClick={() => void handleToggleLanShare()}
                  className={`px-1.5 py-0.5 rounded-lg text-[10px] font-medium flex items-center gap-1 cursor-pointer transition border ${
                    shareInfo?.running
                      ? "text-slate-950 font-semibold border-transparent"
                      : "glass-card glass-card-hover text-white/85"
                  }`}
                  style={
                    shareInfo?.running ? { backgroundColor: accentHex } : undefined
                  }
                  data-tip="Send to Phone over local Wi-Fi QR"
                  aria-label="Send to Phone over local Wi-Fi QR"
                >
                  <QrCode className="w-3 h-3" />
                  QR
                </button>
                <button
                  onClick={() =>
                    void copyPaths(
                      files.map((f) => f.path),
                      "all"
                    )
                  }
                  className="px-1.5 py-0.5 rounded-lg text-[10px] font-medium glass-card glass-card-hover text-white/85 flex items-center gap-1 cursor-pointer transition"
                  data-tip="Copy all file paths"
                  aria-label="Copy all file paths"
                >
                  {copiedKey === "all" ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
                <button
                  onClick={() => {
                    if (shareInfo?.running) {
                      void invoke("stop_lan_share");
                      setShareInfo(null);
                    }
                    onClearAll();
                  }}
                  className="px-1.5 py-0.5 rounded-lg text-[10px] glass-card hover:bg-rose-500/20 text-white/65 hover:text-rose-300 flex items-center cursor-pointer transition"
                  data-tip="Clear all"
                  aria-label="Clear all"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1">
            {clipboard.length > 0 && (
              <button
                onClick={() => void invoke("clear_clipboard_history")}
                className="px-2 py-0.5 rounded-lg text-[10px] glass-card hover:bg-rose-500/20 text-white/65 hover:text-rose-300 flex items-center gap-1 cursor-pointer transition"
              >
                <Trash2 className="w-3 h-3" />
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {/* Main Panel */}
      {subTab === "clip" ? (
        <div
          onWheel={(e) => e.stopPropagation()}
          className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1 pr-0.5"
        >
          {!clipboardEnabled ? (
            <div className="flex-1 glass-card rounded-xl flex items-center justify-center text-[11px] text-white/45">
              Clipboard history paused in Settings
            </div>
          ) : clipboard.length === 0 ? (
            <div className="flex-1 glass-card rounded-xl flex items-center justify-center text-[11px] text-white/45 text-center px-4">
              Copy text or screenshots (Win+Shift+S) anywhere to capture here
            </div>
          ) : (
            clipboard.map((entry) => {
              const isImage =
                entry.kind === "image" && Boolean(entry.imagePreview);
              return (
                <div
                  key={entry.id}
                  onClick={() => {
                    void invoke("copy_clipboard_item", { id: entry.id });
                    setCopiedKey(entry.id);
                    setTimeout(() => setCopiedKey(null), 1200);
                  }}
                  className="glass-card glass-card-hover rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 cursor-pointer transition group"
                >
                  {isImage ? (
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={entry.imagePreview ?? undefined}
                        alt={entry.preview}
                        className="w-11 h-7 rounded-md object-cover border border-white/12 bg-black/50 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-white/90 truncate">
                          {entry.preview || "Screenshot"}
                        </div>
                        <div className="text-[9.5px] text-white/45 truncate">
                          Click to copy image
                        </div>
                      </div>
                    </div>
                  ) : (
                    <span className="text-[11px] text-white/85 truncate font-mono-num">
                      {entry.preview}
                    </span>
                  )}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        try {
                          const stashed =
                            await invoke<DroppedFileInfo | null>(
                              "stash_clipboard_entry",
                              { id: entry.id }
                            );
                          if (stashed) {
                            onAddFiles([stashed]);
                            setSubTab("shelf");
                          }
                        } catch {
                          // ignore
                        }
                      }}
                      className="px-1.5 py-0.5 rounded bg-white/8 hover:bg-white/18 text-[9.5px] font-medium text-white/75 hover:text-white flex items-center gap-0.5 cursor-pointer transition opacity-85 group-hover:opacity-100"
                      data-tip="Stash onto Drop Shelf"
                      aria-label="Stash onto Drop Shelf"
                    >
                      <Plus className="w-2.5 h-2.5" />
                      Shelf
                    </button>
                    {copiedKey === entry.id ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3 text-white/45 group-hover:text-white/85" />
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void invoke("delete_clipboard_item", { id: entry.id });
                      }}
                      className="w-4 h-4 rounded hover:bg-rose-500/25 flex items-center justify-center text-white/40 hover:text-rose-300 cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : shareInfo?.running ? (
        <div className="flex-1 min-h-0 glass-card rounded-2xl p-2 flex items-center gap-3">
          <div
            className="w-22 h-22 rounded-xl bg-white p-1 shrink-0 flex items-center justify-center overflow-hidden"
            dangerouslySetInnerHTML={{ __html: shareInfo.qrSvg }}
          />
          <div className="flex-1 min-w-0 flex flex-col justify-between h-full py-0.5">
            <div>
              <div className="text-xs font-semibold text-white">
                Phone Wi-Fi Transfer Active
              </div>
              <div className="text-[10.5px] text-white/55 mt-0.5">
                Scan QR on the same Wi-Fi to download {shareInfo.fileCount} file(s).
              </div>
              <div className="text-[10px] font-mono-num text-sky-300 truncate mt-1">
                {shareInfo.url}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void handleToggleLanShare()}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-[10.5px] font-medium cursor-pointer transition"
              >
                Stop Server
              </button>
            </div>
          </div>
        </div>
      ) : files.length === 0 ? (
        <div
          className={`flex-1 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-1 transition-all ${
            isDraggingOver
              ? "bg-white/10 scale-[0.99]"
              : "border-white/14 bg-white/[0.025]"
          }`}
          style={{
            borderColor: isDraggingOver ? accentHex : undefined,
          }}
        >
          <div
            className="w-8 h-8 rounded-xl flex items-center justify-center bg-white/8"
            style={{ color: accentHex }}
          >
            <Inbox className="w-4 h-4" />
          </div>
          <div className="text-xs font-medium text-white/80">
            {isDraggingOver
              ? "Release to drop onto shelf"
              : "Drag files or press Ctrl+V to paste"}
          </div>
          <div className="text-[10.5px] text-white/40">
            Accepts Explorer files, screenshots, ZIP bundles, or Wi-Fi QR
          </div>
        </div>
      ) : (
        <div
          onWheel={(e) => e.stopPropagation()}
          className={`flex-1 min-h-0 overflow-y-auto grid grid-cols-2 gap-1.5 pr-0.5 rounded-xl transition ${
            isDraggingOver ? "ring-2 ring-inset" : ""
          }`}
          style={{
            boxShadow: isDraggingOver ? `inset 0 0 0 2px ${accentHex}` : undefined,
          }}
        >
          {files.map((file) => (
            <div
              key={file.path}
              onMouseDown={(e) => handleCardMouseDown(e, file.path)}
              onMouseMove={handleCardMouseMove}
              className="glass-card glass-card-hover rounded-xl p-1.5 flex items-center gap-2 group cursor-grab active:cursor-grabbing transition"
              data-tip="Drag to another app, or use quick actions"
              aria-label={file.name}
            >
              <div className="w-8 h-8 rounded-lg overflow-hidden shrink-0 bg-white/8 border border-white/10 flex items-center justify-center relative">
                {file.preview ? (
                  <img
                    src={file.preview}
                    alt={file.name}
                    className="w-full h-full object-cover"
                    draggable={false}
                  />
                ) : file.isDir ? (
                  <Folder className="w-4 h-4 text-amber-300" />
                ) : (
                  <div className="flex flex-col items-center">
                    <File className="w-3.5 h-3.5 text-white/60" />
                    <span className="text-[7.5px] font-mono-num uppercase text-white/60 mt-0.5">
                      {(file.ext || "FILE").slice(0, 4)}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="text-[11px] font-medium text-white truncate flex items-center gap-0.5">
                  <GripVertical className="w-2.5 h-2.5 text-white/25 shrink-0" />
                  <span className="truncate">{file.name}</span>
                </div>
                <div className="text-[9.5px] font-mono-num text-white/45 pl-3">
                  {formatBytes(file.size, file.isDir)}
                </div>
              </div>

              <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100 shrink-0">
                <button
                  onClick={() => void copyPaths([file.path], file.path)}
                  className="w-5 h-5 rounded-md hover:bg-white/15 flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
                  data-tip="Copy file"
                  aria-label="Copy file"
                >
                  {copiedKey === file.path ? (
                    <Check className="w-2.5 h-2.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-2.5 h-2.5" />
                  )}
                </button>
                <button
                  onClick={() =>
                    void invoke("reveal_in_explorer", { path: file.path })
                  }
                  className="w-5 h-5 rounded-md hover:bg-white/15 flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
                  data-tip="Reveal in Explorer"
                  aria-label="Reveal in Explorer"
                >
                  <FolderOpen className="w-2.5 h-2.5" />
                </button>
                <button
                  onClick={() =>
                    void invoke("open_target", { target: file.path })
                  }
                  className="w-5 h-5 rounded-md hover:bg-white/15 flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
                  data-tip="Open"
                  aria-label="Open"
                >
                  <ExternalLink className="w-2.5 h-2.5" />
                </button>
                <button
                  onClick={() => onRemoveFile(file.path)}
                  className="w-5 h-5 rounded-md hover:bg-rose-500/25 flex items-center justify-center text-white/50 hover:text-rose-300 cursor-pointer"
                  data-tip="Remove"
                  aria-label="Remove"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
