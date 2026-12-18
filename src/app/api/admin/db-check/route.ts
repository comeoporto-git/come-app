/**
 * Admin only: tries one query on DATABASE_URL and shows the exact error, to
 * diagnose the move to Supabase. Shows host, port, user and database, never
 * the password (only whether it has characters that need URL-encoding).
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const raw = process.env.DATABASE_URL ?? "";
  let target: Record<string, unknown>;
  try {
    const u = new URL(raw);
    const password = decodeURIComponent(u.password);
    target = {
      host: u.hostname,
      port: u.port,
      user: decodeURIComponent(u.username),
      database: u.pathname.slice(1),
      passwordLength: password.length,
      passwordHasBrackets: /^\[.*\]$/.test(password),
      passwordHasUnencodedSpecials: /[@#/?:%\s]/.test(u.password),
    };
  } catch {
    return NextResponse.json({ ok: false, error: "DATABASE_URL is not a valid URL (a special character in the password?)" });
  }

  try {
    const rows = await getDb()`SELECT current_user AS who, (SELECT count(*) FROM accounts)::int AS accounts`;
    return NextResponse.json({ ok: true, target, result: rows[0] });
  } catch (e) {
    const err = e as { message?: string; code?: string };
    return NextResponse.json({ ok: false, target, error: err.message ?? String(e), code: err.code ?? null });
  }
}
