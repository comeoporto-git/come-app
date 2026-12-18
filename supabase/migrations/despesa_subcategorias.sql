-- Subcategorias de gasto (ex.: Produto › Peixe e marisco). As fixas estão em
-- src/lib/despesaCategorias.ts; esta coluna guarda as criadas pela IA ou na
-- app. parent = categoria a que pertencem; NULL = categoria de fornecedor normal.

ALTER TABLE fornecedor_categorias ADD COLUMN IF NOT EXISTS parent TEXT;
