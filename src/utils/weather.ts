export type WeatherKind = "clear" | "partly" | "cloudy" | "rain" | "storm" | "snow";

export interface WeatherInfo {
  tempC: number;
  kind: WeatherKind;
  label: string;
  city: string;
  isDay: boolean;
  fetchedAt: number;
}

const WEATHER_CACHE_KEY = "island.weather.cache.v1";
const TTL_MS = 20 * 60 * 1000;

function mapWmoCode(code: number): { kind: WeatherKind; label: string } {
  if (code === 0) return { kind: "clear", label: "Clear" };
  if (code <= 2) return { kind: "partly", label: "Partly Cloudy" };
  if (code <= 48) return { kind: "cloudy", label: "Overcast" };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { kind: "rain", label: "Rain" };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { kind: "snow", label: "Snow" };
  }
  if (code >= 95) return { kind: "storm", label: "Storm" };
  return { kind: "cloudy", label: "Cloudy" };
}

export function loadCachedWeather(): WeatherInfo | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WeatherInfo;
    if (Date.now() - parsed.fetchedAt < TTL_MS) return parsed;
  } catch {
    // ignore
  }
  return null;
}

export async function fetchLocalWeather(force = false): Promise<WeatherInfo | null> {
  if (!force) {
    const cached = loadCachedWeather();
    if (cached) return cached;
  }

  try {
    const geoRes = await fetch("https://get.geojs.io/v1/ip/geo.json", {
      signal: AbortSignal.timeout(4000),
    });
    if (!geoRes.ok) return loadCachedWeather();
    const geo = (await geoRes.json()) as {
      latitude?: string;
      longitude?: string;
      city?: string;
    };
    const lat = Number(geo.latitude);
    const lon = Number(geo.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return loadCachedWeather();

    const wRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (!wRes.ok) return loadCachedWeather();
    const wJson = (await wRes.json()) as {
      current?: {
        temperature_2m?: number;
        weather_code?: number;
        is_day?: number;
      };
    };

    const temp = wJson.current?.temperature_2m;
    const code = wJson.current?.weather_code ?? 0;
    if (typeof temp !== "number") return loadCachedWeather();

    const mapped = mapWmoCode(code);
    const info: WeatherInfo = {
      tempC: Math.round(temp),
      kind: mapped.kind,
      label: mapped.label,
      city: geo.city ?? "",
      isDay: wJson.current?.is_day !== 0,
      fetchedAt: Date.now(),
    };
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(info));
    return info;
  } catch {
    return loadCachedWeather();
  }
}
