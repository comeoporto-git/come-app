import postgres from "postgres";
import { dbSslOptions } from "@/lib/dbSsl";

// Singleton connection — postgres.js handles pooling internally
let _sql: ReturnType<typeof postgres> | null = null;

export function getDb() {
  if (!_sql) {
    _sql = postgres(process.env.DATABASE_URL!, {
      ssl: dbSslOptions() ?? false,
      max: 5,
    });
  }
  return _sql;
}
