// TLS options for the app's direct Postgres connections (postgres.js in db.ts,
// pg Pool for NextAuth in auth.ts).
//
// Supabase signs its database certificates with its own root CA, so Node's
// default CAs can't verify them. Put that CA (Supabase dashboard → Database →
// SSL Configuration → Download certificate) in DATABASE_CA_CERT as PEM text and
// the certificate is verified. Without it the connection stays encrypted but
// unverified, as before.

type SslOptions = { ca?: string; rejectUnauthorized: boolean } | false | undefined;

let warned = false;

export function dbSslOptions(): SslOptions {
  if (process.env.NODE_ENV !== "production") return undefined;
  const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n").trim();
  if (ca) return { ca, rejectUnauthorized: true };
  if (!warned) {
    warned = true;
    console.warn("[db] DATABASE_CA_CERT not set: database TLS certificate is not verified.");
  }
  return { rejectUnauthorized: false };
}
