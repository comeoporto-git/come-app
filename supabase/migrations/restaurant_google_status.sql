-- Restaurantes: aviso automático de fechos (férias, feriados) a partir do Google.
-- Só se guarda o identificador do local no Google; os horários são sempre lidos
-- na hora, porque os termos da Google não permitem guardá-los.

ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS google_place_id    text,
  -- Nome e morada com que o identificador foi encontrado: se mudarem, procura-se de novo.
  ADD COLUMN IF NOT EXISTS google_place_query text;

ALTER TABLE inbox_settings
  ADD COLUMN IF NOT EXISTS restaurants_checked_at timestamptz;

-- Avisos já enviados, para não repetir o mesmo fecho todos os dias.
CREATE TABLE IF NOT EXISTS restaurant_closure_alerts (
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  sale_id       uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  sale_date     date NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, sale_id, sale_date)
);
ALTER TABLE restaurant_closure_alerts ENABLE ROW LEVEL SECURITY;
