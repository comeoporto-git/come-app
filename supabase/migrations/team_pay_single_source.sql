-- Team pay lives only in Pagamento à Equipa (service_team_payments).
--
-- Guide/Chef/Driver pay had been entered as lines in Custos Estimados
-- (service_costs), sometimes also in Pagamento à Equipa with different values.
-- The margin now adds Pagamento à Equipa to Custos Estimados, so team lines are
-- moved out of service_costs to avoid counting them twice.
--
-- Values confirmed with the business:
--   Fisherman Road 2026:            Driver €210 (not €50), Guia €75
--   Fisherman Road + Chef 2026:     Chef €75 for every group (not 100/200/350)
--   Fisherman Road + Chef 2027:     "Chef + Decor" is just the Chef
--   Surprise Douro (Motorista COME) 2026: Driver €300 (not €100), Guia €100 (not €150)
-- Everywhere else the Custos Estimados value is copied as is.

BEGIN;

-- 1. Pagamento à Equipa lines replaced by the confirmed Custos Estimados values.
DELETE FROM service_team_payments p
USING services s
WHERE s.id = p.service_id AND p.year = 2026 AND (
     (trim(s.name) = 'Fisherman Road' AND p.role = 'Driver')
  OR (trim(s.name) = 'Fisherman Road + Chef' AND p.role = 'Chef')
  OR (trim(s.name) = 'Surprise Surprise Douro (Motorista COME)' AND p.role = 'Driver')
);

-- 2. Copy team lines from Custos Estimados where Pagamento à Equipa has no line
--    for that role yet. Lines for every group come before group-size ones, so the
--    1st person gets the "todos" rate and a 2nd one the 11-20 rate.
WITH team_items(item, role) AS (
  VALUES ('Guide', 'Guia'), ('Guia', 'Guia'), ('Chef', 'Chef'), ('Chef + Decor', 'Chef'), ('Driver', 'Driver')
)
INSERT INTO service_team_payments (service_id, year, role, tier_min, tier_max, amount, sort_order)
SELECT c.service_id, c.year, ti.role, c.tier_min, c.tier_max,
  CASE WHEN trim(s.name) = 'Surprise Surprise Douro (Motorista COME)' AND c.year = 2026 AND ti.role = 'Guia'
       THEN 100 ELSE c.amount END,
  10 + row_number() OVER (PARTITION BY c.service_id, c.year ORDER BY ti.role, c.tier_min NULLS FIRST, c.sort_order)
FROM service_costs c
JOIN team_items ti ON ti.item = trim(c.item)
JOIN services s ON s.id = c.service_id
WHERE NOT EXISTS (
  SELECT 1 FROM service_team_payments p
  WHERE p.service_id = c.service_id AND p.year = c.year AND p.role = ti.role
);

-- 3. Team pay no longer lives in Custos Estimados.
DELETE FROM service_costs WHERE trim(item) IN ('Guide', 'Guia', 'Chef', 'Chef + Decor', 'Driver');

COMMIT;
