export interface LyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsResult {
  synced: LyricLine[];
  plain: string[];
  instrumental: boolean;
}

interface LrcLibResponse {
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  instrumental?: boolean;
}

const CACHE = new Map<string, LyricsResult | null>();

/**
 * Strips noisy YouTube/browser suffixes like `(Official Video)`, `[Lyrics]`,
 * `ft. ...`, or trailing `| Channel` so track queries match LRCLIB cleanly.
 */
export function normalizeTrackQuery(rawTitle: string, rawArtist: string): {
  track: string;
  artist: string;
} {
  let title = rawTitle
    .replace(/\s*[\(\[]([^)\]]*(official|video|audio|lyrics|lyric|hd|4k|mv|visualizer|explicit|live|remix|version)[^)\]]*)[\)\]]/gi, "")
    .replace(/\s*\|\s*[^|]+$/g, "")
    .replace(/\s*[-–—]\s*YouTube$/i, "")
    .trim();

  let artist = rawArtist
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/VEVO$/i, "")
    .replace(/\s*\([^)]*\)/g, "")
    .trim();

  if (title.includes(" - ") && (!artist || title.toLowerCase().startsWith(artist.toLowerCase()))) {
    const parts = title.split(" - ");
    if (parts.length >= 2) {
      if (!artist) artist = parts[0].trim();
      title = parts.slice(1).join(" - ").trim();
    }
  }

  return { track: title || rawTitle.trim(), artist };
}

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const tagRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const rawLine of lrc.split(/\r?\n/)) {
    tagRe.lastIndex = 0;
    const timestamps: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(rawLine)) !== null) {
      const mins = parseInt(m[1], 10);
      const secs = parseInt(m[2], 10);
      const fracRaw = m[3] ?? "0";
      const frac = parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length);
      timestamps.push(mins * 60 + secs + frac);
    }
    const text = rawLine.replace(tagRe, "").trim();
    if (!text || timestamps.length === 0) continue;
    for (const timeSec of timestamps) {
      lines.push({ timeSec, text });
    }
  }

  return lines.sort((a, b) => a.timeSec - b.timeSec);
}

function toLyricsResult(item: LrcLibResponse): LyricsResult | null {
  const synced = item.syncedLyrics ? parseLrc(item.syncedLyrics) : [];
  const plain = item.plainLyrics
    ? item.plainLyrics
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
    : [];
  const instrumental = Boolean(item.instrumental);
  if (!instrumental && synced.length === 0 && plain.length === 0) return null;
  return { synced, plain, instrumental };
}

export async function fetchTrackLyrics(
  rawTitle: string,
  rawArtist: string,
  durationSec?: number
): Promise<LyricsResult | null> {
  const { track, artist } = normalizeTrackQuery(rawTitle, rawArtist);
  if (!track) return null;

  const key = `${track.toLowerCase()}::${artist.toLowerCase()}`;
  if (CACHE.has(key)) return CACHE.get(key) ?? null;

  try {
    const params = new URLSearchParams({ track_name: track });
    if (artist) params.set("artist_name", artist);
    if (durationSec && durationSec > 10) {
      params.set("duration", String(Math.round(durationSec)));
    }

    const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const json = (await res.json()) as LrcLibResponse;
      const parsed = toLyricsResult(json);
      if (parsed) {
        CACHE.set(key, parsed);
        return parsed;
      }
    }

    const searchQ = artist ? `${artist} ${track}` : track;
    const searchRes = await fetch(
      `https://lrclib.net/api/search?q=${encodeURIComponent(searchQ)}`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (searchRes.ok) {
      const list = (await searchRes.json()) as LrcLibResponse[];
      for (const candidate of list.slice(0, 4)) {
        const parsed = toLyricsResult(candidate);
        if (parsed) {
          CACHE.set(key, parsed);
          return parsed;
        }
      }
    }
  } catch {
    return null;
  }

  CACHE.set(key, null);
  return null;
}
