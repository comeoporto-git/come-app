-- Menu plan on event quotes: what is served in each moment and the service sheet
-- (folha de serviço) steps that were edited by hand.
--   { "dishes": { "Snack 1": "Ostra ao natural" },
--     "steps":  { "Snack 1": { "steps": ["…"], "auto": ["…"] } } }
-- Keys are the names in event_quotes.courses ("@before" / "@after" for the start and
-- the end of the service). Moments without an entry in "steps" get automatic steps.
-- Wines are event_quote_lines with category 'Bebidas' and the course they go with.
ALTER TABLE event_quotes ADD COLUMN IF NOT EXISTS menu_plan jsonb NOT NULL DEFAULT '{}';
