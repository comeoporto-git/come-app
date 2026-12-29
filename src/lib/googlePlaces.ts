import { supabase } from "@/lib/notion";

/**
 * Real opening status of the suggested restaurants, read live from Google
 * (Places API). Catches holidays and temporary closures, which the weekly
 * schedule typed in the app can't know about.
 *
 * Google only publishes the next 7 days (today included). Its terms allow
 * keeping the place ID but not the hours, so the hours are never stored.
 * Without GOOGLE_PLACES_API_KEY everything here answers "unknown".
 */

const TZ = "Europe/Lisbon";
const API = "https://places.googleapis.com/v1";
const TIMEOUT_MS = 4000;

type GooglePoint = {
  hour?: number;
  minute?: number;
  truncated?: boolean;
  date?: { year: number; month: number; day: number };
};
export type GooglePlace = {
  businessStatus?: string;
  currentOpeningHours?: {
    periods?: { open?: GooglePoint; close?: GooglePoint }[];
    weekdayDescriptions?: string[];
  };
};

export type GoogleDayStatus = { closed: boolean; label: string };

export function lisbonToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Last day Google has real (non-typical) hours for. */
export function lastGoogleDay(today = lisbonToday()): string {
  return addDays(today, 6);
}

const pad = (n: number | undefined) => String(n ?? 0).padStart(2, "0");
const isoDate = (p: GooglePoint | undefined) => (p?.date ? `${p.date.year}-${pad(p.date.month)}-${pad(p.date.day)}` : null);
const time = (p: GooglePoint) => `${pad(p.hour)}:${pad(p.minute)}`;

/** Status on one day (YYYY-MM-DD, within the next 7 days). Null when Google doesn't say. */
export function statusOnDate(place: GooglePlace, date: string): GoogleDayStatus | null {
  if (place.businessStatus === "CLOSED_PERMANENTLY") return { closed: true, label: "Fechado definitivamente" };
  if (place.businessStatus === "CLOSED_TEMPORARILY") return { closed: true, label: "Fechado temporariamente" };

  const hours = place.currentOpeningHours;
  if (!hours || (!hours.periods?.length && !hours.weekdayDescriptions?.length)) return null;

  const ranges: string[] = [];
  for (const { open, close } of hours.periods ?? []) {
    const from = isoDate(open);
    if (!open || !from) return null; // undated hours can't be trusted for a specific day
    const to = isoDate(close);
    if (from === date) {
      // Tail of the previous night (00:00–02:00), cut at the start of the window.
      if (open.truncated && to === date && (close?.hour ?? 0) < 6) continue;
      ranges.push(close ? `${time(open)}–${time(close)}` : "24 horas");
    } else if (from < date && (!to || to > date || (to === date && close?.truncated))) {
      ranges.push("24 horas"); // one long period across several days
    }
  }
  return ranges.length ? { closed: false, label: `Aberto ${ranges.join(", ")}` } : { closed: true, label: "Fechado neste dia" };
}

async function placesFetch<T>(path: string, fieldMask: string, body?: object): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_PLACES_API_KEY!,
      "X-Goog-FieldMask": fieldMask,
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    // The reason (API_KEY_SERVICE_BLOCKED, SERVICE_DISABLED, BILLING_DISABLED…) says what to fix in Google Cloud.
    const { error } = (await res.json().catch(() => ({}))) as { error?: { message?: string; details?: { reason?: string }[] } };
    const reason = error?.details?.find((d) => d.reason)?.reason;
    throw new Error(`Places API ${res.status}${reason ? ` ${reason}` : ""}: ${error?.message ?? "no details"}`);
  }
  return res.json() as Promise<T>;
}

type Row = { id: string; name: string; address: string | null; google_place_id: string | null; google_place_query: string | null };

async function resolvePlaceId(r: Row): Promise<string | null> {
  const query = [r.name.trim(), r.address?.trim() || "Porto, Portugal"].join(", ");
  if (r.google_place_id && r.google_place_query === query) return r.google_place_id;
  const found = await placesFetch<{ places?: { id: string }[] }>("/places:searchText", "places.id", {
    textQuery: query, regionCode: "PT", pageSize: 1,
  });
  const placeId = found.places?.[0]?.id ?? null;
  if (placeId) {
    const { error } = await supabase.from("restaurants").update({ google_place_id: placeId, google_place_query: query }).eq("id", r.id);
    if (error) console.error("[restaurants] place id not saved:", error.message);
  }
  return placeId;
}

/** Live Google data by restaurant id. Restaurants Google can't answer for are left out; never throws. */
export async function getGooglePlaces(restaurantIds: string[]): Promise<Map<string, GooglePlace>> {
  const result = new Map<string, GooglePlace>();
  if (!process.env.GOOGLE_PLACES_API_KEY || !restaurantIds.length) return result;
  const { data, error } = await supabase
    .from("restaurants")
    .select("id, name, address, google_place_id, google_place_query")
    .in("id", restaurantIds);
  if (error) {
    console.error("[restaurants] lookup failed:", error.message);
    return result;
  }
  await Promise.all(
    ((data ?? []) as Row[]).map(async (r) => {
      try {
        const placeId = await resolvePlaceId(r);
        if (!placeId) return;
        result.set(r.id, await placesFetch<GooglePlace>(`/places/${encodeURIComponent(placeId)}`, "businessStatus,currentOpeningHours"));
      } catch (e) {
        console.error(`[restaurants] Google status failed for ${r.name}:`, e instanceof Error ? e.message : e);
      }
    }),
  );
  return result;
}

/** Status of each restaurant on a service's day. Empty when the day is past or beyond Google's 7 days. */
export async function getGoogleStatusForDay(restaurantIds: string[], date: string): Promise<Map<string, GoogleDayStatus>> {
  const statuses = new Map<string, GoogleDayStatus>();
  const today = lisbonToday();
  if (date < today || date > lastGoogleDay(today)) return statuses;
  for (const [id, place] of await getGooglePlaces(restaurantIds)) {
    const s = statusOnDate(place, date);
    if (s) statuses.set(id, s);
  }
  return statuses;
}
