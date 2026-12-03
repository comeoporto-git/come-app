-- Tarefas concluídas automaticamente: cada alteração nas tabelas onde o
-- trabalho acontece (despesas, vendas, equipa, clientes, CRM, orçamentos,
-- posts…) fica registada em activity_log, venha de onde vier (ecrãs da app,
-- COME AI, sincronização do banco, Caixa de Entrada). A app (/api/cron/inbox-sync,
-- a cada 2 minutos) junta as alterações durante 10 minutos, lê o que mudou e marca como feitas as tarefas abertas
-- que essas alterações concluíram.

CREATE TABLE IF NOT EXISTS activity_log (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  tbl        text NOT NULL,
  row_id     text,
  op         text NOT NULL,            -- INSERT | UPDATE
  sale_id    uuid,
  changes    jsonb NOT NULL,           -- INSERT: the row; UPDATE: {column: [old, new]}
  checked_at timestamptz
);
CREATE INDEX IF NOT EXISTS activity_log_unchecked ON activity_log (id) WHERE checked_at IS NULL;
ALTER TABLE activity_log ENABLE ROW LEVEL SECURITY;

-- Long texts are cut, noise columns left out.
CREATE OR REPLACE FUNCTION activity_log_clean(j jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_object_agg(k,
           CASE WHEN jsonb_typeof(v) = 'string' AND length(v #>> '{}') > 300
                THEN to_jsonb(left(v #>> '{}', 300) || '…') ELSE v END), '{}'::jsonb)
  FROM jsonb_each(j) AS e(k, v)
  WHERE k NOT IN ('created_at', 'updated_at', 'sort_order', 'embedding', 'search_vector')
    AND v <> 'null'::jsonb AND v <> '""'::jsonb;
$$;

CREATE OR REPLACE FUNCTION log_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  n jsonb := to_jsonb(NEW);
  o jsonb;
  diff jsonb := '{}'::jsonb;
  k text;
  sale uuid;
BEGIN
  BEGIN
    sale := CASE WHEN TG_TABLE_NAME = 'sales' THEN (n ->> 'id')::uuid ELSE (n ->> 'sale_id')::uuid END;
  EXCEPTION WHEN others THEN sale := NULL;
  END;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO activity_log (tbl, row_id, op, sale_id, changes)
    VALUES (TG_TABLE_NAME, n ->> 'id', 'INSERT', sale, activity_log_clean(n));
  ELSE
    o := to_jsonb(OLD);
    FOR k IN SELECT jsonb_object_keys(n) LOOP
      IF k NOT IN ('updated_at', 'sort_order', 'embedding', 'search_vector')
         AND (o -> k) IS DISTINCT FROM (n -> k) THEN
        diff := diff || jsonb_build_object(k, jsonb_build_array(
          CASE WHEN jsonb_typeof(o -> k) = 'string' AND length(o ->> k) > 300 THEN to_jsonb(left(o ->> k, 300) || '…') ELSE o -> k END,
          CASE WHEN jsonb_typeof(n -> k) = 'string' AND length(n ->> k) > 300 THEN to_jsonb(left(n ->> k, 300) || '…') ELSE n -> k END));
      END IF;
    END LOOP;
    IF diff = '{}'::jsonb THEN RETURN NEW; END IF;
    INSERT INTO activity_log (tbl, row_id, op, sale_id, changes)
    VALUES (TG_TABLE_NAME, n ->> 'id', 'UPDATE', sale, diff);
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN
  RETURN NEW;  -- logging must never block the change itself
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'transactions', 'sales', 'sale_team_members', 'sale_registrations', 'sale_team_rates',
    'clients', 'crm_contacts', 'sales_activities', 'sales_pipeline', 'crm_weekly_actions',
    'event_quotes', 'social_posts', 'services', 'service_prices', 'service_price_tiers',
    'service_costs', 'service_steps', 'restaurants', 'fornecedores', 'team', 'company_guide'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS log_activity ON %I', t);
      EXECUTE format('CREATE TRIGGER log_activity AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION log_activity()', t);
    END IF;
  END LOOP;
END $$;
