import type { Tour } from "@/lib/notion";
import { getMissingDetails, getMissingStaffRoles } from "@/lib/tourTeam";

/**
 * Alerts on an agenda card: catalog roles nobody fills yet ("Falta equipa") and
 * essential details still empty ("Em falta"). Not shown for cancelled services.
 */
export function ServiceCardAlerts({ tour, dark = false, includeEmergencyContact = false }: {
  tour: Tour;
  dark?: boolean;
  /** Only Admin and Super Guide see the emergency contact, so only they are alerted. */
  includeEmergencyContact?: boolean;
}) {
  if (tour.status === "Cancelled" || tour.status === "Canceled") return null;
  const roles = getMissingStaffRoles(tour);
  const details = getMissingDetails(tour, { includeEmergencyContact });
  if (roles.length === 0 && details.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 pt-1.5">
      {roles.length > 0 && (
        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${dark ? "bg-red-500 text-white" : "bg-red-100 text-red-700"}`}>
          ⚠ Falta equipa: {roles.join(", ")}
        </span>
      )}
      {details.length > 0 && (
        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${dark ? "bg-amber-300 text-ink" : "bg-amber-100 text-amber-800"}`}>
          Em falta: {details.join(", ")}
        </span>
      )}
    </div>
  );
}
