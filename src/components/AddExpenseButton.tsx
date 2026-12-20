"use client";

import { useState } from "react";
import { AddExpenseModal } from "./AddExpenseModal";
import type { Fornecedor } from "@/lib/notion";
import type { ServicePerson } from "./WhoPaidPicker";

export function AddExpenseButton({
  tourId,
  fornecedores,
  userRole,
  chefName,
  guideName,
  driverName,
  logisticsName,
  decoradorName,
  tourTeam = [],
  roster = [],
  variant = "pill",
  avoidCorner = false,
}: {
  tourId: string;
  fornecedores: Fornecedor[];
  userRole: string;
  chefName?: string;
  guideName?: string;
  driverName?: string;
  logisticsName?: string;
  decoradorName?: string;
  tourTeam?: { name: string; role: string }[];
  roster?: ServicePerson[];
  /** pill: small inline button. page: a header button from md up plus, on a
   *  phone, a big button fixed to the bottom of the screen — one modal for both. */
  variant?: "pill" | "page";
  /** page only: leave the phone button clear of the bottom-right corner (the admin AI chat button). */
  avoidCorner?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button =
    variant === "page" ? (
      <>
      <div className={`md:hidden fixed bottom-5 left-4 z-30 ${avoidCorner ? "right-20" : "right-4"}`}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full h-12 rounded-full bg-brand text-white text-[15px] font-semibold shadow-lg hover:bg-brand-hover active:scale-[0.98] transition-all flex items-center justify-center gap-2"
        >
          <span aria-hidden="true" className="text-xl leading-none">+</span> Adicionar despesa
        </button>
      </div>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hidden md:inline-flex text-sm bg-brand text-white font-semibold px-4 py-2 rounded-xl hover:bg-brand-hover active:scale-95 transition-all"
      >
        + Adicionar despesa
      </button>
      </>
    ) : (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs bg-ink text-white font-semibold px-3 py-1.5 rounded-full hover:bg-port active:scale-95 transition-all"
      >
        + Despesa
      </button>
    );
  return (
    <>
      {button}
      {open && (
        <AddExpenseModal
          tourId={tourId}
          fornecedores={fornecedores}
          userRole={userRole}
          chefName={chefName}
          guideName={guideName}
          driverName={driverName}
          logisticsName={logisticsName}
          decoradorName={decoradorName}
          tourTeam={tourTeam}
          roster={roster}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
