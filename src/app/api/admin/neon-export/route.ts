/**
 * One-off: copies the whole old Neon database (DATABASE_URL) into the
 * Supabase table neon_import_rows, so the app can move to Supabase without
 * losing logins, Google tokens or bank transactions.
 *
 * Read-only on Neon. Writes only to neon_import_rows: no real table is
 * touched. Each row is stored verbatim as Postgres' own JSON text
 * (row_to_json), so ids, transaction_ids, amounts and dates arrive exactly as
 * they are. The real tables are filled from it afterwards with SQL.
 *
 * Every call is a new run (run_id) and can be repeated safely: the last run
 * before DATABASE_URL is switched is the one that is merged. Per table it
 * stores the row count and a checksum (md5 of the sorted row md5s) so the copy
 * can be checked row for row on the Supabase side.
 *
 * Admin only. Open /api/admin/neon-export in the browser while signed in.
 * Delete this route once the move is done.
 */

import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { supabase } from "@/lib/notion";

export const maxDuration = 300;

// Supabase's API stops any statement after 8 s, and some rows are large
// (images inside ai_corrections), so batches are capped by size as well as
// by count, and a batch that still fails is split in half and retried.
const MAX_ROWS = 100;
const MAX_BYTES = 256 * 1024;

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

/** Same as `md5(string_agg(md5(row_text), '' order by md5(row_text) collate "C"))` in Postgres. */
function checksum(rowMd5s: string[]): string {
  return md5([...rowMd5s].sort().join(""));
}

async function insertBatch(runId: string, tableName: string, rowTexts: string[]): Promise<void> {
  const { error } = await supabase
    .from("neon_import_rows")
    .insert(rowTexts.map((row_text) => ({ run_id: runId, table_name: tableName, row_text })));
  if (!error) return;
  if (rowTexts.length === 1) throw new Error(`${tableName}: ${error.message} (row of ${rowTexts[0].length} bytes)`);
  const half = Math.ceil(rowTexts.length / 2);
  await insertBatch(runId, tableName, rowTexts.slice(0, half));
  await insertBatch(runId, tableName, rowTexts.slice(half));
}

async function store(runId: string, tableName: string, rowTexts: string[]): Promise<void> {
  let batch: string[] = [];
  let bytes = 0;
  for (const text of rowTexts) {
    if (batch.length && (batch.length >= MAX_ROWS || bytes + text.length > MAX_BYTES)) {
      await insertBatch(runId, tableName, batch);
      batch = [];
      bytes = 0;
    }
    batch.push(text);
    bytes += text.length;
  }
  if (batch.length) await insertBatch(runId, tableName, batch);
}

export async function GET() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Refuse to run once DATABASE_URL already points at Supabase.
  let host = "";
  try {
    host = new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return NextResponse.json({ error: "DATABASE_URL is not set or not a URL" }, { status: 500 });
  }
  if (!host.includes("neon")) {
    return NextResponse.json({ error: `DATABASE_URL already points at ${host}, not Neon: nothing to copy.` }, { status: 409 });
  }

  const runId = new Date().toISOString();
  const sql = getDb();
  const report: Record<string, { rows: number; checksum: string }> = {};

  try {
    const tables = (await sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `).map((t) => t.table_name);

    // The structure, so the tables can be recreated exactly where Supabase lacks them.
    const columns = await sql`
      SELECT table_name, column_name, ordinal_position, data_type, udt_name,
             is_nullable, column_default, character_maximum_length, numeric_precision, numeric_scale
      FROM information_schema.columns WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position
    `;
    const constraints = await sql`
      SELECT c.relname AS table_name, con.conname, pg_get_constraintdef(con.oid) AS def
      FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' ORDER BY 1, 2
    `;
    const indexes = await sql`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`;
    const sequences = await sql`SELECT sequencename, last_value FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`;
    await store(runId, "__schema__", [JSON.stringify({ tables, columns, constraints, indexes, sequences })]);

    for (const table of tables) {
      // ai_corrections holds receipt photos inline (data:…;base64, ~340 MB in
      // all): far over Supabase's 500 MB free plan. They stay in Neon; only
      // their md5 and length travel, so each row can still be matched later.
      const rows = table === "ai_corrections"
        ? await sql<{ j: string }[]>`
            SELECT ((to_jsonb(t) - 'image_url') || jsonb_build_object(
              'image_url', CASE WHEN t.image_url ~ '^https?://' THEN t.image_url END,
              'image_md5', md5(t.image_url), 'image_len', length(t.image_url)))::text AS j
            FROM ai_corrections t`
        : await sql<{ j: string }[]>`SELECT row_to_json(t)::text AS j FROM ${sql(table)} t`;
      const texts = rows.map((r) => r.j);
      await store(runId, table, texts);
      report[table] = { rows: texts.length, checksum: checksum(texts.map(md5)) };
    }

    // Written last: a run without it is incomplete and must not be used.
    await store(runId, "__done__", [JSON.stringify(report)]);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, runId, error: message, copiedSoFar: report }, { status: 500 });
  }

  return NextResponse.json({ ok: true, runId, source: host, tables: report });
}
