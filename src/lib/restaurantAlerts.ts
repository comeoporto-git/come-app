import { supabase } from "@/lib/notion";
import { getGooglePlaces, lastGoogleDay, lisbonToday, statusOnDate } from "@/lib/googlePlaces";
import { sendPush } from "@/lib/push";

type SaleRow = {
  id: string;
  date: string;
  services: { name: string; service_restaurants: { restaurants: { id: string; name: string } | null }[] } | null;
};

function lisbonHour(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
}

/**
 * Once a day, from 8:00 Lisbon: looks at the bookings of the next 7 days and
 * notifies when a suggested restaurant is closed on the day, according to Google.
 * Called by the inbox job every 2 minutes, so the day is marked as checked
 * first: a check that keeps failing must not call Google on every run.
 */
export async function checkRestaurantsIfDue(): Promise<void> {
  if (!process.env.GOOGLE_PLACES_API_KEY || lisbonHour() < 8) return;
  try {
    const today = lisbonToday();
    const { data: settings, error } = await supabase.from("inbox_settings").select("restaurants_checked_at").eq("id", 1).maybeSingle();
    if (error) throw new Error(error.message);
    const last = settings?.restaurants_checked_at as string | null | undefined;
    if (last && lisbonToday(new Date(last)) === today) return;
    const { error: markError } = await supabase.from("inbox_settings").update({ restaurants_checked_at: new Date().toISOString() }).eq("id", 1);
    if (markError) throw new Error(markError.message);
    await notifyClosedRestaurants(today);
  } catch (e) {
    console.error("[restaurants] closure check failed:", e);
  }
}

async function notifyClosedRestaurants(today: string): Promise<void> {
  const { data, error } = await supabase
    .from("sales")
    .select("id, date, services(name, service_restaurants(restaurants(id, name)))")
    .gte("date", today)
    .lte("date", lastGoogleDay(today))
    .or("status.is.null,status.neq.Cancelled")
    .order("date");
  if (error) throw new Error(error.message);
  const sales = (data ?? []) as unknown as SaleRow[];
  if (!sales.length) return;

  const restaurantsOf = (s: SaleRow) => (s.services?.service_restaurants ?? []).flatMap((l) => (l.restaurants ? [l.restaurants] : []));
  const places = await getGooglePlaces([...new Set(sales.flatMap((s) => restaurantsOf(s).map((r) => r.id)))]);
  if (!places.size) return;

  const { data: sentRows, error: sentError } = await supabase
    .from("restaurant_closure_alerts")
    .select("restaurant_id, sale_id, sale_date")
    .in("sale_id", sales.map((s) => s.id));
  if (sentError) throw new Error(sentError.message);
  const alreadySent = new Set((sentRows ?? []).map((a) => `${a.restaurant_id}|${a.sale_id}|${a.sale_date}`));

  for (const sale of sales) {
    const closed = restaurantsOf(sale).filter((r) => {
      const place = places.get(r.id);
      return place && statusOnDate(place, sale.date)?.closed && !alreadySent.has(`${r.id}|${sale.id}|${sale.date}`);
    });
    if (!closed.length) continue;
    const [, month, day] = sale.date.split("-");
    const names = closed.map((r) => r.name.trim()).join(", ");
    const sent = await sendPush({
      title: `${names}: fechado a ${day}/${month}`,
      body: `${sale.services?.name ?? "Serviço"} nesse dia — toca para ver os restaurantes.`,
      url: `/guide/tours/${sale.id}`,
      tag: `restaurants-${sale.id}`,
    });
    // Nobody got it: leave it unrecorded, so tomorrow's check tries again.
    if (!sent) continue;
    const { error: saveError } = await supabase
      .from("restaurant_closure_alerts")
      .insert(closed.map((r) => ({ restaurant_id: r.id, sale_id: sale.id, sale_date: sale.date })));
    if (saveError) console.error("[restaurants] alert not recorded:", saveError.message);
  }
}
