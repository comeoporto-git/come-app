import { timingSafeEqual } from "node:crypto";

/** Constant-time check of an `Authorization: Bearer <token>` header. An empty or missing token never matches. */
export function bearerMatches(header: string | null | undefined, token: string | null | undefined): boolean {
  if (!token || !header) return false;
  const a = Buffer.from(header), b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Scheduled jobs: `Authorization: Bearer <CRON_SECRET>`. Refuses everything when CRON_SECRET is unset. */
export function isCronRequest(req: Request): boolean {
  return bearerMatches(req.headers.get("authorization"), process.env.CRON_SECRET);
}
