import { put } from "@vercel/blob";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";

export async function POST(req: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await req.formData();
  const file = form.get("file") as File | null;
  if (!file) return NextResponse.json({ error: "No file" }, { status: 400 });
  // Invoices and receipts only: raster images (any, phones send HEIC etc.) and PDFs.
  // SVG/HTML are refused — they can carry script and are served from a public URL.
  const type = file.type.toLowerCase();
  const allowed = type === "" || type === "application/pdf" || (type.startsWith("image/") && !type.includes("svg"));
  if (!allowed) return NextResponse.json({ error: "Tipo de ficheiro não suportado" }, { status: 415 });
  if (file.size > 25 * 1024 * 1024) return NextResponse.json({ error: "Ficheiro demasiado grande (máx. 25 MB)" }, { status: 413 });

  const ext =
    file.type === "image/png"         ? "png"  :
    file.type === "image/webp"        ? "webp" :
    file.type === "application/pdf"   ? "pdf"  : "jpg";
  const filename = `invoices/${Date.now()}.${ext}`;

  try {
    const blob = await put(filename, file, {
      access: "public",
      // Public URL: a random suffix keeps it from being guessed from the timestamp.
      addRandomSuffix: true,
      contentType: file.type || undefined,
    });
    return NextResponse.json({ url: blob.url });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[upload] Blob upload failed:", msg);
    return NextResponse.json({ error: `Upload failed: ${msg}` }, { status: 500 });
  }
}
