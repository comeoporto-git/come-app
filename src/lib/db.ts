import postgres from "postgres";
import { dbSslOptions } from "@/lib/dbSsl";

// Singleton connection — postgres.js handles pooling internally
let _sql: ReturnType<typeof postgres> | null = null;

export function getDb() {
  if (!_sql) {
    const url = process.env.DATABASE_URL!;
    _sql = postgres(url, {
      ssl: dbSslOptions() ?? false,
      max: 5,
      // Supabase's transaction pooler (port 6543) can't keep prepared
      // statements between queries.
      prepare: !/:6543\//.test(url),
    });
  }
  return _sql;
}
