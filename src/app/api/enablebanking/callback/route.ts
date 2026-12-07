import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { auth } from "@/lib/auth";
import { exchangeCode, saveEBSession } from "@/lib/enablebanking";
import { EB_STATE_COOKIE, EB_STATE_COOKIE_OPTIONS } from "../state";

function sameState(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function back(req: NextRequest, params: Record<string, string>) {
  const url = new URL("/admin", req.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v.slice(0, 200));
  const res = NextResponse.redirect(url);
  // One use only.
  res.cookies.set(EB_STATE_COOKIE, "", { ...EB_STATE_COOKIE_OPTIONS, maxAge: 0 });
  return res;
}

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== "Admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const code  = searchParams.get("code");
  const error = searchParams.get("error");

  // The cookie proves this Admin started a connection in the last 15 minutes;
  // the bank should echo `state` back, and when it does it must match.
  const expected = req.cookies.get(EB_STATE_COOKIE)?.value;
  const returned = searchParams.get("state");
  if (!expected || (returned !== null && !sameState(returned, expected))) {
    console.error("[EnableBanking callback] state mismatch", { hasCookie: !!expected, hasState: returned !== null });
    return back(req, { bank_error: "Ligação expirada ou inválida — tente ligar o banco de novo." });
  }

  if (error || !code) {
    console.error("[EnableBanking callback] error:", error);
    return back(req, { bank_error: error ?? "no_code" });
  }

  try {
    const { sessionId, accountIds, institutionName, validUntil } =
      await exchangeCode(code);
    await saveEBSession(sessionId, institutionName, accountIds, validUntil);
    return back(req, { bank_connected: "1" });
  } catch (err) {
    console.error("[EnableBanking callback]", err);
    const detail = err instanceof Error ? err.message : String(err);
    return back(req, { bank_error: detail });
  }
}
