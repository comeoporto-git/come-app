-- Quando a Google não responde por nenhum restaurante, a verificação diária
-- volta a tentar a esta hora em vez de esperar pelo dia seguinte.
ALTER TABLE inbox_settings
  ADD COLUMN IF NOT EXISTS restaurants_retry_at timestamptz;
