import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { createAuthUrl } from "@/lib/enablebanking";
import { EB_STATE_COOKIE, EB_STATE_COOKIE_OPTIONS } from "../state";

export async function GET() {
  const session = await auth();
  if (!session || session.user.role !== "Admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const state = crypto.randomUUID();
    const url = await createAuthUrl("Crédito Agrícola", "PT", state);
    const res = NextResponse.redirect(url);
    res.cookies.set(EB_STATE_COOKIE, state, EB_STATE_COOKIE_OPTIONS);
    return res;
  } catch (err) {
    console.error("[EnableBanking connect]", err);
    const detail = err instanceof Error ? err.message : String(err);
    const redirectUrl = new URL("/admin", process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000");
    redirectUrl.searchParams.set("bank_error", detail.slice(0, 200));
    return NextResponse.redirect(redirectUrl.toString());
  }
}
