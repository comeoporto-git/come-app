-- Divisão de uma despesa por categoria de gasto, quando a mesma fatura junta
-- compras de tipos diferentes (ex.: peixe + vassoura no Continente).
--
-- Formato: { "fonte": "ai" | "manual", "linhas": [{ "categoria": "Produto",
-- "valor": 18.40, "itens": ["Peixe", ...] }, ...] }
-- "valor" é o valor com IVA lido da fatura; as análises usam só a proporção
-- de cada categoria, aplicada ao valor da despesa (por isso funciona também
-- nas partes de uma fatura dividida, que copiam este campo).
-- NULL = ainda não analisada → as análises usam a categoria do fornecedor.

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS despesa_categorias JSONB;
