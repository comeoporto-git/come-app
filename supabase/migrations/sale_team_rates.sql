-- What each team member is paid on a specific service, agreed when they're
-- added to it. Defaults come from service_team_payments (Produtos & Serviços)
-- and can be changed per service. One row per (service, person, role) —
-- covers the primary slots (guide_id, chef_id, …) and sale_team_members alike.
-- Services without a row fall back to the service's default rate.

CREATE TABLE IF NOT EXISTS sale_team_rates (
  sale_id    UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  team_id    UUID NOT NULL REFERENCES team(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('Guide', 'Chef', 'Driver', 'Logistics', 'Decorador')),
  amount     NUMERIC NOT NULL CHECK (amount >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (sale_id, team_id, role)
);

CREATE INDEX IF NOT EXISTS sale_team_rates_team_idx ON sale_team_rates(team_id);

ALTER TABLE sale_team_rates ENABLE ROW LEVEL SECURITY;

-- Companies booked in a team role (e.g. Travel Vip as Driver, so we know who
-- provides the service). They send normal supplier invoices, never honorários,
-- so they get no per-service pay and never show as missing honorários.
ALTER TABLE team ADD COLUMN IF NOT EXISTS is_company BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE team SET is_company = TRUE WHERE trim(name) = 'Travel Vip';
