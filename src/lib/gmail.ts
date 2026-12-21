/**
 * Thin Gmail REST client (users.threads / users.messages) used by the inbox agent.
 * Uses an OAuth access token from lib/google-token.ts.
 */

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export type GmailAttachment = {
  messageId: string;
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
};

export type GmailMessage = {
  id: string;
  threadId: string;
  from: string;
  fromEmail: string;
  fromName: string;
  to: string;
  cc: string;
  subject: string;
  date: string;
  /** RFC 822 Message-ID header, used for In-Reply-To. */
  messageIdHeader: string;
  references: string;
  labelIds: string[];
  snippet: string;
  /** Plain text, with quoted previous messages cut off. */
  body: string;
  attachments: GmailAttachment[];
};

export type GmailThread = { id: string; messages: GmailMessage[] };

/**
 * Turns a Google API error into a message a person can act on. The common case
 * after connecting is an API that is not enabled in the Google Cloud project:
 * say so in Portuguese and give the link that enables it.
 */
export function googleApiErrorMessage(label: string, service: string, status: number, text: string): string {
  const project = /project[= ](\d+)/.exec(text)?.[1];
  if (status === 403 && /has not been used in project|is disabled|SERVICE_DISABLED/i.test(text)) {
    const url = `https://console.developers.google.com/apis/api/${service}/overview${project ? `?project=${project}` : ""}`;
    return `A API do ${label} não está ativada no projeto Google Cloud da app${project ? ` (${project})` : ""}. Ative-a aqui e tente outra vez daqui a uns minutos: ${url}`;
  }
  if (status === 401) return `${label}: a ligação à conta Google expirou — volte a ligar o Gmail e o Calendário.`;
  if (status === 403 && /insufficient|scope/i.test(text)) return `${label}: faltam permissões — volte a ligar o Gmail e o Calendário e aceite todas as permissões.`;
  const msg = (() => { try { return (JSON.parse(text) as { error?: { message?: string } }).error?.message; } catch { return null; } })();
  return `${label} ${status}: ${(msg ?? text).slice(0, 200)}`;
}

export class GmailError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const RATE_LIMIT_RE = /rateLimitExceeded|userRateLimitExceeded|Quota exceeded|RESOURCE_EXHAUSTED|Too many concurrent/i;

/** True when Google refused because of per-minute limits (try again later). */
export function isRateLimit(e: unknown): boolean {
  return e instanceof GmailError && (e.status === 429 || (e.status === 403 && RATE_LIMIT_RE.test(e.message)));
}

async function gmail<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  // Retries per-minute limits with backoff (1s, 3s) before giving up.
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
      cache: "no-store",
    });
    if (res.ok) return (await res.json()) as T;
    const text = await res.text().catch(() => "");
    const limited = res.status === 429 || (res.status === 403 && RATE_LIMIT_RE.test(text));
    if (limited && attempt < 2) {
      await new Promise((r) => setTimeout(r, attempt === 0 ? 1000 : 3000));
      continue;
    }
    throw new GmailError(res.status, limited
      ? `Gmail: limite de pedidos por minuto atingido — continua na próxima leitura. (${res.status})`
      : googleApiErrorMessage("Gmail", "gmail.googleapis.com", res.status, text));
  }
}

/**
 * The Gmail add-on stores thread ids as "thread-f:<decimal>"; the REST API uses
 * the same number in hex. Accepts either form.
 */
export function toApiThreadId(id: string): string {
  const m = id.trim().match(/^thread-[a-z]:(\d+)$/);
  if (m) return BigInt(m[1]).toString(16);
  return id.trim();
}

export async function getMyEmail(token: string): Promise<string> {
  return (await getProfile(token)).email;
}

/** The mailbox address and its current history id (where "what changed since" starts). */
export async function getProfile(token: string): Promise<{ email: string; historyId: string }> {
  const p = await gmail<{ emailAddress: string; historyId: string }>(token, "/profile");
  return { email: p.emailAddress.toLowerCase(), historyId: p.historyId };
}

/**
 * Threads with messages added since a history id — one cheap call instead of
 * opening every thread. Returns null when the id is too old (Gmail keeps about
 * a week), so the caller falls back to a full listing.
 */
export async function listChangedThreadIds(token: string, startHistoryId: string): Promise<string[] | null> {
  const ids = new Set<string>();
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    let data: { history?: { messagesAdded?: { message: { threadId: string } }[] }[]; nextPageToken?: string };
    try {
      data = await gmail(token, `/history?startHistoryId=${startHistoryId}&historyTypes=messageAdded&maxResults=500${pageToken ? `&pageToken=${pageToken}` : ""}`);
    } catch (e) {
      if (e instanceof GmailError && e.status === 404) return null;
      throw e;
    }
    for (const h of data.history ?? []) for (const m of h.messagesAdded ?? []) ids.add(m.message.threadId);
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return [...ids];
}

export async function listThreadIds(token: string, q: string, max = 40): Promise<string[]> {
  const data = await gmail<{ threads?: { id: string }[] }>(
    token,
    `/threads?maxResults=${max}&q=${encodeURIComponent(q)}`,
  );
  return (data.threads ?? []).map((t) => t.id);
}

/** Latest message id + count without downloading bodies. */
export async function getThreadMeta(token: string, id: string): Promise<{
  lastMessageId: string;
  count: number;
  historyId: string;
  /** Labels of every message in the thread. */
  labelIds: string[];
  /** Labels of the newest message only ("SENT" = we wrote it). */
  lastLabelIds: string[];
  /** When the newest message arrived/was sent (ISO), or null. */
  lastAt: string | null;
}> {
  const data = await gmail<{ historyId: string; messages: { id: string; labelIds?: string[]; internalDate?: string }[] }>(
    token,
    `/threads/${id}?format=minimal`,
  );
  const msgs = data.messages ?? [];
  const last = msgs[msgs.length - 1];
  return {
    lastMessageId: last?.id ?? "",
    count: msgs.length,
    historyId: data.historyId,
    labelIds: [...new Set(msgs.flatMap((m) => m.labelIds ?? []))],
    lastLabelIds: last?.labelIds ?? [],
    lastAt: last?.internalDate ? new Date(Number(last.internalDate)).toISOString() : null,
  };
}

type Part = {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: Part[];
};

type RawMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  payload?: Part;
};

function b64urlDecode(s: string): string {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function header(p: Part | undefined, name: string): string {
  return p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function htmlToText(html: string): string {
  return html
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<t[dh][^>]*>/gi, " | ")
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, txt: string) => {
      const t = txt.replace(/<[^>]+>/g, "").trim();
      return /^https?:/i.test(href) && t && !t.includes(href) ? `${t} (${href})` : txt;
    })
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Cut the quoted history ("On … wrote:", "De: …", "-----Original Message-----"). */
export function stripQuoted(text: string): string {
  const markers = [
    /\n\s*On .{5,200}wrote:\s*\n/i,
    /\n\s*No dia .{5,200}escreveu:\s*\n/i,
    /\n\s*Em .{5,200}escreveu:\s*\n/i,
    /\n\s*Le .{5,200}a écrit\s*:\s*\n/i,
    /\n\s*-{2,}\s*Original Message\s*-{2,}/i,
    /\n\s*-{2,}\s*Mensagem original\s*-{2,}/i,
    /\n\s*From:\s.+\n\s*Sent:\s/i,
    /\n\s*De:\s.+\n\s*(Enviado|Enviada|Data):\s/i,
    /\n>.*\n>/,
  ];
  let cut = text.length;
  for (const m of markers) {
    const r = text.match(m);
    if (r?.index !== undefined && r.index > 20) cut = Math.min(cut, r.index);
  }
  return text.slice(0, cut).trim();
}

function walk(p: Part | undefined, out: { plain: string[]; html: string[]; atts: Omit<GmailAttachment, "messageId">[] }) {
  if (!p) return;
  const mime = (p.mimeType ?? "").toLowerCase();
  if (p.filename && p.body?.attachmentId) {
    out.atts.push({ attachmentId: p.body.attachmentId, filename: p.filename, mimeType: mime, size: p.body.size ?? 0 });
  } else if (mime.startsWith("image/") && p.body?.attachmentId) {
    // Images pasted into the email body (e.g. a screenshot of a traveller list)
    // often have no filename: keep them, named after their Content-ID.
    const cid = (p.headers ?? []).find((h) => h.name.toLowerCase() === "content-id")?.value.replace(/[<>]/g, "") ?? "";
    out.atts.push({ attachmentId: p.body.attachmentId, filename: `imagem-${cid || out.atts.length + 1}.${mime.split("/")[1] || "png"}`, mimeType: mime, size: p.body.size ?? 0 });
  } else if (mime === "text/plain" && p.body?.data) {
    out.plain.push(b64urlDecode(p.body.data));
  } else if (mime === "text/html" && p.body?.data) {
    out.html.push(b64urlDecode(p.body.data));
  }
  for (const c of p.parts ?? []) walk(c, out);
}

export function parseAddress(v: string): { name: string; email: string } {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || m[2].trim(), email: m[2].trim().toLowerCase() };
  return { name: v.trim(), email: v.trim().toLowerCase() };
}

/**
 * Prefer the text/plain part, unless it is a stub. Some senders (e.g. booking
 * platforms) put "Utilize um leitor de email compatível com HTML!" in the plain
 * part and the real content only in the HTML part.
 */
function pickBody(plain: string, htmlText: string): string {
  const p = plain.trim();
  if (!p) return htmlText;
  if (!htmlText) return plain;
  if (p.length < 200 && htmlText.length > p.length * 3) return htmlText;
  return plain;
}

function mapMessage(m: RawMessage): GmailMessage {
  const out = { plain: [] as string[], html: [] as string[], atts: [] as Omit<GmailAttachment, "messageId">[] };
  walk(m.payload, out);
  const raw = pickBody(out.plain.join("\n"), out.html.length ? htmlToText(out.html.join("\n")) : "");
  const from = header(m.payload, "From");
  const addr = parseAddress(from);
  return {
    id: m.id,
    threadId: m.threadId,
    from,
    fromEmail: addr.email,
    fromName: addr.name,
    to: header(m.payload, "To"),
    cc: header(m.payload, "Cc"),
    subject: header(m.payload, "Subject"),
    date: header(m.payload, "Date"),
    messageIdHeader: header(m.payload, "Message-ID") || header(m.payload, "Message-Id"),
    references: header(m.payload, "References"),
    labelIds: m.labelIds ?? [],
    snippet: m.snippet ?? "",
    body: stripQuoted(raw.replace(/\r\n/g, "\n")).slice(0, 8000),
    attachments: out.atts.map((a) => ({ ...a, messageId: m.id })),
  };
}

export async function getThread(token: string, id: string): Promise<GmailThread> {
  const data = await gmail<{ id: string; messages: RawMessage[] }>(token, `/threads/${id}?format=full`);
  return { id: data.id, messages: (data.messages ?? []).map(mapMessage) };
}

/** Attachment bytes as standard base64. */
export async function getAttachment(token: string, messageId: string, attachmentId: string): Promise<string> {
  const data = await gmail<{ data: string }>(token, `/messages/${messageId}/attachments/${attachmentId}`);
  return data.data.replace(/-/g, "+").replace(/_/g, "/");
}

function encodeHeader(v: string): string {
  // RFC 2047 for anything outside ASCII (accents in Portuguese subjects/names).
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

function wrap76(b64: string): string {
  return b64.replace(/.{1,76}/g, "$&\r\n").trim();
}

export type OutgoingReply = {
  threadId: string;
  to: string;
  cc?: string;
  subject: string;
  html: string;
  inReplyTo?: string;
  references?: string;
};

/** Sends a reply in the same Gmail thread. Only ever called after a person accepts it. */
/**
 * The signature set in Gmail for the default "send as" address. The Gmail API
 * doesn't add it to messages sent through it, so the app appends it itself.
 */
export async function gmailSignature(token: string): Promise<string> {
  try {
    const r = await gmail<{ sendAs?: { isDefault?: boolean; isPrimary?: boolean; signature?: string }[] }>(token, "/settings/sendAs");
    const list = r.sendAs ?? [];
    const pick = list.find((a) => a.isDefault) ?? list.find((a) => a.isPrimary);
    return (pick?.signature ?? "").trim();
  } catch (e) {
    console.error("[gmail] signature lookup failed:", e);
    return "";
  }
}

/** The reply as a raw RFC 2822 message (base64url), with the Gmail signature appended. */
async function buildReplyRaw(token: string, r: OutgoingReply): Promise<string> {
  const signature = await gmailSignature(token);
  if (signature) r = { ...r, html: `${r.html}\n<br><div class="gmail_signature">${signature}</div>` };
  const boundary = `come_${crypto.randomUUID().replace(/-/g, "")}`;
  const subject = /^re:/i.test(r.subject.trim()) ? r.subject.trim() : `Re: ${r.subject.trim()}`;
  const text = htmlToText(r.html);
  const lines = [
    `To: ${r.to}`,
    ...(r.cc ? [`Cc: ${r.cc}`] : []),
    `Subject: ${encodeHeader(subject)}`,
    ...(r.inReplyTo ? [`In-Reply-To: ${r.inReplyTo}`] : []),
    ...(r.references || r.inReplyTo ? [`References: ${[r.references, r.inReplyTo].filter(Boolean).join(" ")}`] : []),
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(Buffer.from(text, "utf8").toString("base64")),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(Buffer.from(r.html, "utf8").toString("base64")),
    `--${boundary}--`,
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

export async function sendReply(token: string, r: OutgoingReply): Promise<{ id: string; threadId: string }> {
  const raw = await buildReplyRaw(token, r);
  return gmail<{ id: string; threadId: string }>(token, "/messages/send", {
    method: "POST",
    body: JSON.stringify({ raw, threadId: r.threadId }),
  });
}

/**
 * Saves the reply as a Gmail draft in the same thread, to be finished in Gmail
 * (attachments, last edits) and sent from there. Nothing is sent.
 */
export async function createReplyDraft(token: string, r: OutgoingReply): Promise<{ draftId: string; messageId: string; threadId: string }> {
  const raw = await buildReplyRaw(token, r);
  const d = await gmail<{ id: string; message: { id: string; threadId: string } }>(token, "/drafts", {
    method: "POST",
    body: JSON.stringify({ message: { raw, threadId: r.threadId } }),
  });
  return { draftId: d.id, messageId: d.message.id, threadId: d.message.threadId };
}

/** Mark the thread read once it has been handled in the app. */
export async function markThreadRead(token: string, threadId: string): Promise<void> {
  await gmail(token, `/threads/${threadId}/modify`, {
    method: "POST",
    body: JSON.stringify({ removeLabelIds: ["UNREAD"] }),
  });
}

/** Id of a user label, created if it doesn't exist yet. */
export async function ensureLabel(token: string, name: string): Promise<string> {
  const { labels } = await gmail<{ labels?: { id: string; name: string }[] }>(token, "/labels");
  const found = labels?.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (found) return found.id;
  const created = await gmail<{ id: string }>(token, "/labels", {
    method: "POST",
    body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }),
  });
  return created.id;
}

/** Marks a thread read and moves it out of the inbox into a label. */
export async function archiveThread(token: string, threadId: string, labelId: string): Promise<void> {
  await gmail(token, `/threads/${threadId}/modify`, {
    method: "POST",
    body: JSON.stringify({ addLabelIds: [labelId], removeLabelIds: ["INBOX", "UNREAD"] }),
  });
}

/** Moves a thread to Gmail's trash (recoverable for 30 days). */
export async function trashThread(token: string, threadId: string): Promise<void> {
  await gmail(token, `/threads/${threadId}/trash`, { method: "POST" });
}

/** Stars a thread and marks it important, keeping it in the inbox. */
export async function highlightThread(token: string, threadId: string): Promise<void> {
  await gmail(token, `/threads/${threadId}/modify`, {
    method: "POST",
    body: JSON.stringify({ addLabelIds: ["STARRED", "IMPORTANT"] }),
  });
}

export function gmailThreadUrl(threadId: string): string {
  return `https://mail.google.com/mail/u/0/#all/${threadId}`;
}
