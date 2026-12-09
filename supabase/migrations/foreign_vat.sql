-- IVA estrangeiro: faturas de compras feitas fora de Portugal (ex.: Espanha, 10%).
--
-- O IVA cobrado por outro país não é IVA português: não entra nas colunas
-- iva_6 / iva_13 / iva_23 (dedutível na declaração periódica) e fica separado
-- para a contabilidade (pode ser pedido o reembolso ao país de origem pelo
-- Portal das Finanças, mas nunca deduzido em Portugal).
--
--   iva_estrangeiro       valor do IVA estrangeiro (€)
--   iva_estrangeiro_taxa  taxa aplicada, em % (ex.: 10). NULL quando há várias taxas
--   iva_pais              país do IVA, código ISO de 2 letras (ex.: 'ES'). NULL = Portugal
--
-- valor_sem_iva continua a ser a base total (inclui a base sujeita a IVA estrangeiro).

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS iva_estrangeiro NUMERIC DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS iva_estrangeiro_taxa NUMERIC;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS iva_pais TEXT;
