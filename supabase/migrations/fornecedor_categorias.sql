-- Categorias de fornecedores criadas na app ("+ Nova categoria" em
-- Fornecedores). As categorias fixas continuam em
-- src/lib/fornecedor-categories.ts; esta tabela guarda só as novas, para que
-- existam mesmo antes de serem atribuídas a algum fornecedor.

CREATE TABLE IF NOT EXISTS fornecedor_categorias (
  name        TEXT PRIMARY KEY,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE fornecedor_categorias ENABLE ROW LEVEL SECURITY;
