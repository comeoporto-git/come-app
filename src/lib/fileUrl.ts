// Invoice, comprovativo and photo files all live in the app's Vercel Blob store.
// The server fetches these URLs (to show or re-scan a file), so only accept and
// fetch https URLs on Vercel Blob — anything else would let a user point the
// server at an arbitrary host (SSRF).

const BLOB_HOST_SUFFIX = ".public.blob.vercel-storage.com";

export function isBlobFileUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && u.hostname.endsWith(BLOB_HOST_SUFFIX);
  } catch {
    return false;
  }
}

export function assertBlobFileUrl(url: unknown): void {
  if (!isBlobFileUrl(url)) throw new Error("Ficheiro inválido: só são aceites ficheiros carregados na app.");
}
