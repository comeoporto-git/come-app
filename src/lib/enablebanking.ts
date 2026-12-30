import { SignJWT } from "jose";
import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { getDb } from "@/lib/db";

const BASE_URL = "https://api.enablebanking.com";

/** Load the raw PEM — prefer a file path (local dev), fall back to inline env var */
function loadPrivateKeyPem(): string {
  const path = process.env.ENABLEBANKING_PRIVATE_KEY_PATH;
  if (path) return readFileSync(path, "utf8");
  return process.env.ENABLEBANKING_PRIVATE_KEY ?? "";
}

export function getRedirectUrl() {
  return `${process.env.NEXT_PUBLIC_BASE_URL}/api/enablebanking/callback`;
}

// ── JWT ───────────────────────────────────────────────────────────────────────

/** Normalise a PEM key that may have been mangled by env-var storage */
function normalisePem(raw: string): string {
  // 1. Replace literal \n and \r\n (Vercel / dotenv single-line storage)
  let pem = raw
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  // 2. Strip ALL whitespace from the base64 body and re-wrap at 64 chars.
  //    This fixes every variant: no newlines, wrong-length lines, CRLF, etc.
  const m = pem.match(/^(-----BEGIN [^-]+-----)([\s\S]*?)(-----END [^-]+-----)$/);
  if (m) {
    const header = m[1];
    const body   = m[2].replace(/[\s=]/g, ""); // strip whitespace (keep base64 chars)
    const footer = m[3];
    // re-add = padding if stripped
    const padded = body + "=".repeat((4 - (body.length % 4)) % 4);
    const wrapped = padded.match(/.{1,64}/g)!.join("\n");
    pem = `${header}\n${wrapped}\n${footer}`;
  }
  return pem;
}

async function jwt(): Promise<string> {
  const appId = process.env.ENABLEBANKING_APP_ID!;
  const pem = normalisePem(loadPrivateKeyPem());
  // Log first line so we can confirm the PEM type in server logs
  console.log("[EnableBanking] APP_ID:", JSON.stringify(appId), "| PEM header:", pem.split("\n")[0]);
  // createPrivateKey accepts both PKCS#1 (BEGIN RSA PRIVATE KEY) and
  // PKCS#8 (BEGIN PRIVATE KEY) — no need to pre-convert the downloaded key
  const key = createPrivateKey(pem);
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: appId })
    .setIssuer("enablebanking.com")
    .setAudience("api.enablebanking.com")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key);
}

// ── Raw API calls ─────────────────────────────────────────────────────────────

/** Thrown when the bank consent session has been closed/revoked at the ASPSP.
 *  The stored session is no longer usable and must be re-created via a fresh
 *  auth flow — retrying the same session_id will never succeed. */
export class EnableBankingSessionClosedError extends Error {}

async function api<T = unknown>(
  method: string,
  path: string,
  body?: object,
): Promise<T> {
  const token = await jwt();
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null as T;
  const data = await res.json();
  if (!res.ok) {
    const message = `EnableBanking ${method} ${path} → ${res.status}: ${JSON.stringify(data)}`;
    if (res.status === 401 && (data as { error?: string })?.error === "CLOSED_SESSION") {
      throw new EnableBankingSessionClosedError(message);
    }
    throw new Error(message);
  }
  return data as T;
}

// ── Auth flow ─────────────────────────────────────────────────────────────────

/** Step 1 – Create an auth URL to redirect the user to their bank */
export async function createAuthUrl(
  aspspName: string,
  country: string,
  /** Random value the callback must get back (and find in the caller's cookie). */
  state: string,
): Promise<string> {
  // Enable Banking requires a full ISO-8601 datetime with timezone (not date-only)
  const validUntil = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
  const data = await api<{ url: string }>("POST", "/auth", {
    aspsp: { name: aspspName, country },
    state,
    redirect_url: getRedirectUrl(),
    access: { valid_until: validUntil },
    psu_type: "business",
  });
  return data.url;
}

/** Step 2 – Exchange the code from the callback for a session + account IDs */
export async function exchangeCode(code: string): Promise<{
  sessionId: string;
  accountIds: string[];
  institutionName: string;
  validUntil: string | null;
}> {
  const data = await api<{
    session_id: string;
    accounts?: { uid: string; account_id?: unknown; account_servicer?: { name?: string } }[];
    access?: { valid_until?: string };
  }>("POST", "/sessions", { code });

  // `uid` is the UUID used in API paths (/accounts/{uid}/transactions). It's
  // scoped to this consent session — Enable Banking issues a new one on every
  // reconnect — so it's only used for fetching, never for dedup (see
  // syntheticId below, which namespaces by institution name instead).
  const accountIds = (data.accounts ?? []).map((a) => a.uid).filter(Boolean);
  const institutionName =
    data.accounts?.[0]?.account_servicer?.name ?? "Crédito Agrícola";
  const validUntil = data.access?.valid_until ?? null;
  return { sessionId: data.session_id, accountIds, institutionName, validUntil };
}

// ── Transactions ──────────────────────────────────────────────────────────────

export type EBTransaction = {
  transaction_id: string | null; // null seen in practice for some credit entries
  transaction_amount: { amount: string; currency: string };
  credit_debit_indicator: "CRDT" | "DBIT";
  transaction_date: string | null; // some ASPSPs omit this
  booking_date: string | null;
  creditor?: { name?: string };
  debtor?: { name?: string };
  remittance_information?: string | string[]; // API may return array or string
  status: string;
};

/** Safely extract a plain string from remittance_information (string | string[]) */
export function remittanceText(txn: EBTransaction): string {
  if (!txn.remittance_information) return "";
  if (Array.isArray(txn.remittance_information)) {
    return txn.remittance_information.join(" ").trim();
  }
  return txn.remittance_information;
}

/** Fetch booked transactions for an account within a date range */
export async function getAccountTransactions(
  accountId: string,
  dateFrom: string, // YYYY-MM-DD
  dateTo: string,   // YYYY-MM-DD
): Promise<EBTransaction[]> {
  const params = new URLSearchParams({
    date_from: dateFrom,
    date_to: dateTo,
    transaction_status: "BOOK",
  });
  const all: EBTransaction[] = [];
  const base = `/accounts/${encodeURIComponent(accountId)}/transactions`;
  let path: string | null = `${base}?${params}`;

  type TxPage = { transactions?: EBTransaction[]; continuation_key?: string };
  while (path) {
    // eslint-disable-next-line no-await-in-loop
    const page: TxPage = await api<TxPage>("GET", path);
    all.push(...(page.transactions ?? []));
    // The continuation key is only valid together with the exact same
    // query parameters as the first request (EB returns 422 otherwise).
    if (page.continuation_key) {
      const next = new URLSearchParams(params);
      next.set("continuation_key", page.continuation_key);
      path = `${base}?${next}`;
    } else {
      path = null;
    }
  }
  return all;
}

// ── Session revocation ────────────────────────────────────────────────────────

export async function revokeSession(sessionId: string): Promise<void> {
  await api("DELETE", `/sessions/${sessionId}`);
}

// ── DB ────────────────────────────────────────────────────────────────────────

export type EBSession = {
  id: number;
  session_id: string;
  institution_name: string;
  account_ids: string; // JSON-encoded string[] of uids (a short-lived interim
                        // version stored { uid, stableId } objects instead —
                        // parse() below reads both)
  valid_until: string | null;
  last_fetched_at: string | null;
};

export type EBSessionParsed = Omit<EBSession, "account_ids"> & {
  accountIds: string[];
};

function parse(row: EBSession): EBSessionParsed {
  const raw = JSON.parse(row.account_ids ?? "[]") as unknown[];
  const accountIds = raw.map((item) =>
    typeof item === "string" ? item : (item as { uid: string }).uid
  );
  return { ...row, accountIds };
}

export async function saveEBSession(
  sessionId: string,
  institutionName: string,
  accountIds: string[],
  validUntil: string | null,
): Promise<void> {
  const sql = getDb();
  const ids = JSON.stringify(accountIds);
  await sql`
    INSERT INTO enablebanking_sessions
      (session_id, institution_name, account_ids, valid_until)
    VALUES (${sessionId}, ${institutionName}, ${ids}, ${validUntil})
    ON CONFLICT (session_id) DO UPDATE
      SET institution_name = ${institutionName},
          account_ids      = ${ids},
          valid_until      = ${validUntil}
  `;
}

export async function getEBSessions(): Promise<EBSessionParsed[]> {
  const sql = getDb();
  const rows = (await sql`
    SELECT * FROM enablebanking_sessions ORDER BY created_at ASC
  `) as EBSession[];
  return rows.map(parse);
}

export async function updateEBLastFetched(sessionId: string): Promise<void> {
  const sql = getDb();
  await sql`
    UPDATE enablebanking_sessions
    SET last_fetched_at = NOW()
    WHERE session_id = ${sessionId}
  `;
}

export async function removeEBSession(sessionId: string): Promise<void> {
  const sql = getDb();
  await sql`DELETE FROM enablebanking_sessions WHERE session_id = ${sessionId}`;
}

// ── Stored transactions ───────────────────────────────────────────────────────

export type StoredTransaction = {
  id: number;
  transaction_id: string;
  account_uid: string;
  institution_name: string;
  amount: number;
  currency: string;
  credit_debit: "CRDT" | "DBIT";
  transaction_date: string;
  booking_date: string | null;
  merchant_name: string | null;
  remittance_info: string | null;
  created_at: string;
};

/** Upsert a batch of raw transactions fetched from Enable Banking */
/** Generate a stable synthetic ID when the ASPSP doesn't provide one.
 *
 *  Namespaced by institution name rather than Enable Banking's account uid:
 *  the uid is scoped to a single consent session and Enable Banking issues a
 *  brand-new one on every reconnect (their account_id/IBAN field isn't
 *  reliably present for every ASPSP), so keying on it made the "same"
 *  historical transaction hash differently after every reconnect and get
 *  re-imported as a duplicate. This app only ever links one account per
 *  institution, so the institution name is a namespace that's actually
 *  stable across reconnects. */
export function syntheticId(t: EBTransaction, institutionName: string): string {
  const parts = [
    institutionName,
    t.transaction_date ?? t.booking_date ?? "",
    t.booking_date ?? "",
    t.transaction_amount.amount,
    t.transaction_amount.currency,
    t.credit_debit_indicator,
    t.creditor?.name ?? "",
    remittanceText(t),
  ];
  // Simple stable hash — good enough for dedup within an institution
  let h = 0;
  for (const s of parts.join("|")) {
    h = ((h << 5) - h + s.charCodeAt(0)) | 0;
  }
  const slug = institutionName.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 8) || "acct";
  return `synth-${slug}-${(h >>> 0).toString(16)}`;
}

export async function upsertBankTransactions(
  txns: EBTransaction[],
  accountUid: string,
  institutionName: string,
): Promise<void> {
  const sql = getDb();
  // Track synth IDs used within this batch to handle multiple same-day
  // identical-description entries (e.g. bank fees per transfer).
  const batchIds = new Set<string>();

  for (const t of txns) {
    const txDate = t.transaction_date ?? t.booking_date;
    if (!txDate) continue; // skip if we have no date at all

    // If EB provides a real transaction_id use it directly; otherwise generate
    // a synth ID and append a counter suffix until it's unique in this batch.
    let txId: string;
    if (t.transaction_id) {
      txId = t.transaction_id;
    } else {
      const base = syntheticId(t, institutionName);
      txId = base;
      let counter = 2;
      while (batchIds.has(txId)) {
        txId = `${base}-${counter++}`;
      }
    }
    batchIds.add(txId);

    const remit = remittanceText(t);
    const merchantName =
      t.credit_debit_indicator === "DBIT"
        ? (t.creditor?.name ?? (remit || null))
        : (t.debtor?.name ?? (remit || null));

    const amount = parseFloat(t.transaction_amount.amount);
    await sql`
      INSERT INTO bank_transactions
        (transaction_id, account_uid, institution_name, amount, currency,
         credit_debit, transaction_date, booking_date, merchant_name,
         remittance_info, raw)
      VALUES (
        ${txId},
        ${accountUid},
        ${institutionName},
        ${amount},
        ${t.transaction_amount.currency},
        ${t.credit_debit_indicator},
        ${txDate},
        ${t.booking_date ?? t.transaction_date ?? null},
        ${merchantName},
        ${remit || null},
        ${JSON.stringify(t)}
      )
      ON CONFLICT (transaction_id) DO NOTHING
    `;
  }
}

// ── Sync log ──────────────────────────────────────────────────────────────────

export type SyncLog = {
  id: number;
  ran_at: string;
  trigger: string;
  fetched: number;
  matched: number;
  unmatched: number;
  flagged: number;
  errors: string[];
  fatal_error: string | null;
};

/** Write a sync result to the persistent log table (creates table if needed) */
export async function writeSyncLog(entry: {
  trigger: string;
  fetched: number;
  matched: number;
  unmatched: number;
  flagged: number;
  errors: string[];
  fatalError?: string;
}): Promise<void> {
  const sql = getDb();
  // Create table if it doesn't exist yet (idempotent)
  await sql`
    CREATE TABLE IF NOT EXISTS sync_logs (
      id           SERIAL PRIMARY KEY,
      ran_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      trigger      TEXT NOT NULL,
      fetched      INT  NOT NULL DEFAULT 0,
      matched      INT  NOT NULL DEFAULT 0,
      unmatched    INT  NOT NULL DEFAULT 0,
      flagged      INT  NOT NULL DEFAULT 0,
      errors       JSONB NOT NULL DEFAULT '[]',
      fatal_error  TEXT
    )
  `;
  await sql`
    INSERT INTO sync_logs (trigger, fetched, matched, unmatched, flagged, errors, fatal_error)
    VALUES (
      ${entry.trigger},
      ${entry.fetched},
      ${entry.matched},
      ${entry.unmatched},
      ${entry.flagged},
      ${JSON.stringify(entry.errors)},
      ${entry.fatalError ?? null}
    )
  `;
}

/** Read the most recent sync logs */
export async function getRecentSyncLogs(limit = 5): Promise<SyncLog[]> {
  const sql = getDb();
  try {
    const rows = await sql`
      SELECT * FROM sync_logs ORDER BY ran_at DESC LIMIT ${limit}
    `;
    return (rows as unknown as SyncLog[]).map((r) => ({
      ...r,
      errors: Array.isArray(r.errors) ? r.errors : [],
    }));
  } catch {
    return []; // table may not exist yet
  }
}

/** Read stored transactions (newest first), without the bulky `raw` bank payload.
 *  Pass days=0 to fetch all rows. */
export async function getStoredTransactions(
  days = 30,
  limit = 5000,
): Promise<StoredTransaction[]> {
  const sql = getDb();
  const rows = days === 0
    ? await sql`
        SELECT id, transaction_id, account_uid, institution_name, amount, currency, credit_debit,
               transaction_date, booking_date, merchant_name, remittance_info, created_at
        FROM bank_transactions
        ORDER BY transaction_date DESC, id DESC
        LIMIT ${limit}
      `
    : await sql`
        SELECT id, transaction_id, account_uid, institution_name, amount, currency, credit_debit,
               transaction_date, booking_date, merchant_name, remittance_info, created_at
        FROM bank_transactions
        WHERE transaction_date >= ${new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)}
        ORDER BY transaction_date DESC, id DESC
        LIMIT ${limit}
      `;
  return rows as unknown as StoredTransaction[];
}

// ── Transaction comments ──────────────────────────────────────────────────────

export type BankTransactionComment = {
  id: number;
  transaction_id: string;
  author_email: string;
  author_name: string | null;
  body: string;
  created_at: string;
};

/** All comments grouped by bank transaction_id (oldest first) */
export async function getBankTransactionComments(): Promise<Record<string, BankTransactionComment[]>> {
  const sql = getDb();
  try {
    const rows = (await sql`
      SELECT * FROM bank_transaction_comments ORDER BY created_at ASC, id ASC
    `) as unknown as BankTransactionComment[];
    const map: Record<string, BankTransactionComment[]> = {};
    for (const r of rows) {
      (map[r.transaction_id] ??= []).push({ ...r, created_at: new Date(r.created_at).toISOString() });
    }
    return map;
  } catch {
    return {}; // table may not exist yet
  }
}

/** Add a comment to a bank transaction (creates table if needed) */
export async function addBankTransactionComment(entry: {
  transactionId: string;
  authorEmail: string;
  authorName: string | null;
  body: string;
}): Promise<void> {
  const sql = getDb();
  await sql`
    CREATE TABLE IF NOT EXISTS bank_transaction_comments (
      id              SERIAL PRIMARY KEY,
      transaction_id  TEXT NOT NULL REFERENCES bank_transactions(transaction_id) ON DELETE CASCADE,
      author_email    TEXT NOT NULL,
      author_name     TEXT,
      body            TEXT NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE bank_transaction_comments ENABLE ROW LEVEL SECURITY`;
  await sql`
    CREATE INDEX IF NOT EXISTS bank_transaction_comments_txn_idx
      ON bank_transaction_comments (transaction_id, created_at)
  `;
  await sql`
    INSERT INTO bank_transaction_comments (transaction_id, author_email, author_name, body)
    VALUES (${entry.transactionId}, ${entry.authorEmail}, ${entry.authorName}, ${entry.body})
  `;
}

/** Delete a comment. Non-admins may only delete their own. */
export async function deleteBankTransactionComment(id: number, onlyAuthorEmail?: string): Promise<void> {
  const sql = getDb();
  if (onlyAuthorEmail) {
    await sql`DELETE FROM bank_transaction_comments WHERE id = ${id} AND author_email = ${onlyAuthorEmail}`;
  } else {
    await sql`DELETE FROM bank_transaction_comments WHERE id = ${id}`;
  }
}
