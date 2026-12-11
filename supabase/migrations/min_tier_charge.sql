-- Groups smaller than the smallest tier.
--
-- A group below the smallest tier is accepted but pays for that tier's minimum
-- (e.g. 1 person on Old School to New School, tier 2-3, pays for 2). Before this,
-- only an explicit min_charged_pax did that, so 1 person was charged as 1.
-- Same signature as child_prices.sql, so sales_computed keeps working.
-- Mirrors quote() in src/lib/pricing.ts.

CREATE OR REPLACE FUNCTION sale_pricing(
  p_service_id uuid,
  p_date date,
  p_guests int,
  p_vehicle text,
  p_children_10_18 int DEFAULT 0,
  p_children_3_9 int DEFAULT 0,
  p_children_0_2 int DEFAULT 0
)
RETURNS TABLE (
  price_year      int,
  price_per_pax   numeric,
  charged_pax     int,
  service_total   numeric,
  transport_total numeric
)
LANGUAGE sql STABLE AS $$
  WITH yr AS (
    SELECT t.year
    FROM service_price_tiers t
    WHERE t.service_id = p_service_id
    GROUP BY t.year
    ORDER BY abs(t.year - EXTRACT(YEAR FROM COALESCE(p_date, current_date))::int), t.year
    LIMIT 1
  ),
  tiers AS (
    SELECT t.* FROM service_price_tiers t JOIN yr ON yr.year = t.year
    WHERE t.service_id = p_service_id
  ),
  tier AS (
    SELECT * FROM (
      (SELECT 1 AS pri, t.* FROM tiers t
        WHERE COALESCE(p_guests, 0) BETWEEN t.min_pax AND COALESCE(t.max_pax, 2147483647)
        ORDER BY t.min_pax LIMIT 1)
      UNION ALL
      (SELECT 2, t.* FROM tiers t
        WHERE COALESCE(p_guests, 0) < t.min_pax
        ORDER BY t.min_pax LIMIT 1)
      UNION ALL
      (SELECT 3, t.* FROM tiers t ORDER BY t.min_pax DESC LIMIT 1)
    ) x ORDER BY pri LIMIT 1
  ),
  people AS (
    -- children can't outnumber the group; the oldest band is counted first
    SELECT g, c1018, c39, LEAST(COALESCE(p_children_0_2, 0), g - c1018 - c39) AS c02
    FROM (
      SELECT g, c1018, LEAST(COALESCE(p_children_3_9, 0), g - c1018) AS c39
      FROM (
        SELECT g, LEAST(COALESCE(p_children_10_18, 0), g) AS c1018
        FROM (SELECT GREATEST(COALESCE(p_guests, 0), 0) AS g) a
      ) b
    ) c
  ),
  transport AS (
    SELECT COALESCE(o.price, 0) AS price
    FROM services s
    JOIN transport_options o ON o.vehicle = p_vehicle AND o.hours = s.transport_hours
    WHERE s.id = p_service_id AND p_vehicle IS NOT NULL
  )
  SELECT
    (SELECT year FROM yr),
    tier.price_per_pax,
    CASE WHEN people.g <= 0 THEN 0
         ELSE GREATEST(people.g, COALESCE(tier.min_charged_pax, 0), tier.min_pax) END,
    CASE WHEN people.g <= 0 THEN 0
         ELSE tier.price_per_pax * (
           (people.g - people.c1018 - people.c39 - people.c02)
           + people.c1018 * 0.75
           + people.c39 * 0.5
           + GREATEST(GREATEST(COALESCE(tier.min_charged_pax, 0), tier.min_pax) - people.g, 0)
         ) END,
    COALESCE((SELECT price FROM transport), 0)
  FROM people
  LEFT JOIN tier ON true;
$$;
