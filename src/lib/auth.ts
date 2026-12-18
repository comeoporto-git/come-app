import NextAuth, { type Session } from "next-auth";
import Google from "next-auth/providers/google";
import Resend from "next-auth/providers/resend";
import PgAdapter from "@auth/pg-adapter";
import { Pool } from "pg";
import { getTeamMemberByEmail } from "@/lib/notion";
import { getDb } from "@/lib/db";
import { dbSslOptions } from "@/lib/dbSsl";
import type { TeamMember } from "@/lib/notion";
import { GMAIL_SCOPE, saveInboxGoogleAccount } from "@/lib/google-token";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      role: TeamMember["role"];
      notionId: string;
      googleAccessToken?: string;
    };
  }
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: dbSslOptions(),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PgAdapter(pool),
  session: { strategy: "jwt" },
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorization: {
        params: {
          scope: "openid email profile",
          access_type: "offline",
          // Keep the Gmail / Calendar access already granted to this app in
          // the new token, so logging in never takes the inbox's access away.
          include_granted_scopes: "true",
          // Always show Google's account chooser, so someone signed in to
          // several Google accounts can pick which one to use.
          prompt: "select_account",
        },
      },
    }),
    Resend({
      apiKey: process.env.RESEND_API_KEY!,
      from: process.env.AUTH_EMAIL_FROM ?? "noreply@comeoporto.com",
    }),
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      // An admin who is already signed in and comes back from Google with
      // Gmail consent is connecting the inbox, not logging in. That Google
      // account may be a different one (the COME account), possibly already
      // linked to another user or not in the Team DB — the normal sign-in
      // would then fail (AccessDenied / OAuthAccountNotLinked) and lose the
      // tokens. Save them here and go straight back to the inbox instead.
      if (account?.provider === "google" && account.access_token && (account.scope ?? "").includes("googleapis.com/auth/")) {
        let current: Session | null = null;
        try {
          current = (await auth()) as Session | null;
        } catch { /* no session */ }
        if (current?.user?.id && current.user.role === "Admin") {
          if (!(account.scope ?? "").split(/\s+/).includes(GMAIL_SCOPE)) return "/admin/inbox?ligacao=sem_gmail";
          try {
            await saveInboxGoogleAccount({
              providerAccountId: account.providerAccountId,
              email: (profile?.email as string | undefined) ?? user.email ?? null,
              name: (profile?.name as string | undefined) ?? user.name ?? null,
              accessToken: account.access_token,
              refreshToken: account.refresh_token ?? null,
              expiresAt: account.expires_at ?? null,
              scope: account.scope ?? null,
              idToken: account.id_token ?? null,
              tokenType: account.token_type ?? null,
            });
          } catch (e) {
            console.error("[inbox connect] could not save Google account", e);
            return "/admin/inbox?ligacao=erro";
          }
          return "/admin/inbox?ligacao=ok";
        }
      }
      if (!user.email) return false;
      const member = await getTeamMemberByEmail(user.email);
      // Block anyone not in the Notion Team DB
      return member !== null;
    },
    async jwt({ token, user, account }) {
      // On every Google OAuth sign-in, capture the fresh token in the JWT
      // AND force-update the accounts table so the DB fallback stays in sync.
      if (account?.provider === "google" && account.access_token) {
        token.googleAccessToken = account.access_token;
        try {
          const sql = getDb();
          // A plain login only asks for openid/email/profile. Never let such a
          // token replace a stored one that also has Gmail / Calendar access:
          // that would cut the inbox off ("Falta autorizar o Gmail").
          const [row] = await sql<{ scope: string | null }[]>`
            SELECT scope FROM accounts
            WHERE provider = 'google' AND "providerAccountId" = ${account.providerAccountId}
          `;
          const stored = (row?.scope ?? "").split(/\s+/).filter(Boolean);
          const fresh = new Set((account.scope ?? "").split(/\s+/).filter(Boolean));
          const losesAccess = stored.some((s) => !fresh.has(s));
          if (!losesAccess) {
            await sql`
              UPDATE accounts
              SET access_token  = ${account.access_token},
                  refresh_token = COALESCE(${account.refresh_token ?? null}, refresh_token),
                  expires_at    = ${account.expires_at ?? null},
                  scope         = COALESCE(${account.scope ?? null}, scope)
              WHERE provider = 'google'
                AND "providerAccountId" = ${account.providerAccountId}
            `;
          }
        } catch { /* never fail auth over a token cache update */ }
      }

      const REFRESH_INTERVAL = 5 * 60 * 1000; // 5 minutes — matches getTeamMemberByEmail's own cache revalidation window
      const now = Date.now();
      const shouldRefresh =
        user?.email || // always refresh on sign-in
        !token.roleUpdatedAt ||
        now - (token.roleUpdatedAt as number) > REFRESH_INTERVAL;

      if (shouldRefresh) {
        const email = (user?.email ?? token.email) as string | undefined;
        if (email) {
          const member = await getTeamMemberByEmail(email);
          if (member) {
            token.role = member.role;
            token.notionId = member.id;
            token.roleUpdatedAt = now;
          }
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.role = token.role as TeamMember["role"];
        session.user.notionId = token.notionId as string;
        session.user.id = token.sub ?? "";
        session.user.googleAccessToken = token.googleAccessToken as string | undefined;
      }
      return session;
    },
  },
  pages: {
    signIn: "/login",
    error: "/login",
    verifyRequest: "/login?verify=1",
  },
});
