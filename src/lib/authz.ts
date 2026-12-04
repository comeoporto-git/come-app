import { auth } from "@/lib/auth";
import { ALL_ROLES, type Role } from "@/lib/permissions";

// Every server action checks its own caller: proxy.ts only guards page paths,
// and an action can be invoked from any page that bundles it.

/** Roles that work on services (log expenses, scan invoices). */
export const TEAM_ROLES: readonly Role[] = ["Admin", "Super Guide", "Guide", "Chef", "Driver", "Logistics", "Decorador"];
export { ALL_ROLES };

export async function requireRole(roles: readonly Role[]) {
  const session = await auth();
  if (!session) throw new Error("Unauthorized");
  if (!roles.includes(session.user.role as Role)) throw new Error("Forbidden");
  return session;
}
