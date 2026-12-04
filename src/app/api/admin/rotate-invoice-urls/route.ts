import { NextResponse, type NextRequest } from "next/server";
import { copy, del } from "@vercel/blob";
import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { isBlobFileUrl } from "@/lib/fileUrl";

// One-time move of invoice/comprovativo files uploaded before random suffixes
// were added. Their public URLs were invoices/<ms timestamp>.<ext>, which can be
// guessed. Each file is copied to a new random-suffixed name, every reference in
// the database is pointed at the copy, and only then is the old file deleted.
//
// Admin only. Time-boxed and resumable: POST repeatedly until `remaining` is 0.
// POST ?dryRun=1 only counts.

export const maxDuration = 300;

// invoices/1712345678901.jpg and invoices/email-1712345678901.pdf (the old names).
const OLD_NAME_SQL = String.raw`blob\.vercel-storage\.com/invoices/(email-)?[0-9]{13}\.[a-z]+$`;
const OLD_NAME_RE = /\/invoices\/(email-)?\d{13}\.[a-z]+$/;

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== "Admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
  const sql = getDb();

  const rows = await sql<{ url: string }[]>`
    SELECT DISTINCT url FROM (
      SELECT fatura_url AS url FROM transactions WHERE fatura_url ~ ${OLD_NAME_SQL}
      UNION SELECT comprovativo_url FROM transactions WHERE comprovativo_url ~ ${OLD_NAME_SQL}
    ) u
    ORDER BY url
  `;
  const urls = rows.map((r) => r.url).filter((u) => isBlobFileUrl(u) && OLD_NAME_RE.test(u));
  if (dryRun) return NextResponse.json({ dryRun: true, remaining: urls.length });

  const deadline = Date.now() + (maxDuration - 30) * 1000;
  let moved = 0;
  const failed: { url: string; error: string }[] = [];
  const oldNotDeleted: string[] = [];

  for (const oldUrl of urls) {
    if (Date.now() > deadline) break;
    const pathname = new URL(oldUrl).pathname.slice(1); // invoices/1712345678901.jpg
    let newUrl: string | null = null;
    try {
      // 1. Copy to a random-suffixed name (same folder and extension).
      newUrl = (await copy(oldUrl, pathname, { access: "public", addRandomSuffix: true })).url;
      if (!isBlobFileUrl(newUrl) || newUrl === oldUrl) throw new Error(`unexpected copy URL ${newUrl}`);

      // 2. Point every reference at the copy, all or nothing.
      await sql.begin(async (tx) => {
        await tx`UPDATE transactions SET fatura_url = ${newUrl} WHERE fatura_url = ${oldUrl}`;
        await tx`UPDATE transactions SET comprovativo_url = ${newUrl} WHERE comprovativo_url = ${oldUrl}`;
        await tx`UPDATE inbox_suggestions SET payload = replace(payload::text, ${oldUrl}, ${newUrl})::jsonb
                 WHERE strpos(payload::text, ${oldUrl}) > 0`;
        await tx`UPDATE inbox_suggestions SET final_payload = replace(final_payload::text, ${oldUrl}, ${newUrl})::jsonb
                 WHERE final_payload IS NOT NULL AND strpos(final_payload::text, ${oldUrl}) > 0`;
      });
      moved++;
    } catch (err) {
      // Nothing points at the copy: remove it and leave the old file in place.
      if (newUrl) await del(newUrl).catch(() => {});
      failed.push({ url: oldUrl, error: err instanceof Error ? err.message : String(err) });
      continue;
    }

    // 3. Only now remove the guessable file.
    try {
      await del(oldUrl);
    } catch {
      oldNotDeleted.push(oldUrl);
    }
  }

  const [{ count }] = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM (
      SELECT fatura_url FROM transactions WHERE fatura_url ~ ${OLD_NAME_SQL}
      UNION SELECT comprovativo_url FROM transactions WHERE comprovativo_url ~ ${OLD_NAME_SQL}
    ) u
  `;
  if (failed.length || oldNotDeleted.length) console.error("[rotate-invoice-urls]", { failed, oldNotDeleted });
  return NextResponse.json({ moved, remaining: count, failed, oldNotDeleted });
}
