"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { signOut } from "next-auth/react";
import { AddExpenseModal } from "@/components/AddExpenseModal";
import type { Fornecedor } from "@/lib/notion";
import { ADMIN_NAV, findAdminLocation } from "@/lib/adminNav";
import { NavIcon } from "@/components/admin/NavIcon";

const LOGO =
  "https://comeoporto.com/wp-content/uploads/2023/08/cropped-COME-Porto-Food-Tours-Logo-Black-.png";

type Props = {
  userName: string;
  userEmail: string;
  userImage: string | null;
  fornecedores?: Fornecedor[];
};

/**
 * Admin sidebar: one link per section (the pages inside a section are tabs
 * in the page header). Light surface, line icons, brand-tinted active item.
 */
export function AdminSidebar({ userName, userEmail, userImage, fornecedores = [] }: Props) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const activeSection = findAdminLocation(pathname)?.section;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white text-ink border-r border-line-soft">
      {/* Logo */}
      <div className="px-5 h-16 flex items-center gap-2.5 shrink-0">
        <Link href="/admin" onClick={() => setMobileOpen(false)} aria-label="Ir para o início">
          <Image
            src={LOGO}
            alt="COME"
            width={68}
            height={26}
            className="object-contain"
          />
        </Link>
        <span className="text-[11px] font-medium text-ink-muted bg-bone rounded-md px-1.5 py-0.5">Gestão</span>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto pt-2 pb-4 px-3 [scrollbar-width:thin]">
        {ADMIN_NAV.map((g, gi) => (
          <div key={gi} className={gi > 0 ? "mt-4" : ""}>
            {g.group && (
              <p className="px-3 mb-1 text-[11.5px] font-medium text-gray-400">
                {g.group}
              </p>
            )}
            <ul className="space-y-0.5">
              {g.sections.map((s) => {
                const active = activeSection === s;
                return (
                  <li key={s.href}>
                    <Link
                      href={s.href}
                      onClick={() => setMobileOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={`flex items-center gap-2.5 px-3 py-[7px] rounded-lg text-[13.5px] transition-colors ${
                        active
                          ? "bg-brand/10 text-brand font-semibold"
                          : "text-gray-600 hover:text-ink hover:bg-gray-50"
                      }`}
                    >
                      <NavIcon name={s.icon} className={`w-[18px] h-[18px] shrink-0 ${active ? "text-brand" : "text-gray-400"}`} />
                      {s.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Quick actions */}
      <div className="px-3 pb-3 pt-3 grid grid-cols-2 gap-2 border-t border-line-soft">
        <button
          onClick={() => {
            setMobileOpen(false);
            setExpenseOpen(true);
          }}
          className="bg-ink text-white text-[13px] font-medium py-2 rounded-lg hover:bg-ink/85 transition-colors"
        >
          + Despesa
        </button>
        <Link
          href="/admin/gestao-servicos/novo"
          onClick={() => setMobileOpen(false)}
          className="bg-white border border-line text-ink text-[13px] font-medium py-2 rounded-lg text-center hover:bg-gray-50 transition-colors"
        >
          + Serviço
        </Link>
      </div>

      {/* User */}
      <div className="border-t border-line-soft px-4 py-3 flex items-center gap-2.5 min-w-0">
        {userImage ? (
          <Image src={userImage} alt="" width={28} height={28} className="rounded-full flex-none" />
        ) : (
          <div className="w-7 h-7 flex-none rounded-full bg-sand/60 text-ink flex items-center justify-center text-[12px] font-semibold">
            {(userName || userEmail).charAt(0).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-ink font-medium truncate leading-tight">
            {userName || userEmail}
          </p>
          <button
            onClick={() => signOut({ callbackUrl: "/login" })}
            className="text-[12px] text-ink-muted hover:text-ink transition-colors"
          >
            Terminar sessão
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {expenseOpen && (
        <AddExpenseModal
          tourId={null}
          fornecedores={fornecedores}
          userRole="Admin"
          onClose={() => setExpenseOpen(false)}
        />
      )}

      {/* Desktop sidebar — fixed */}
      <aside className="hidden md:flex fixed inset-y-0 left-0 w-[220px] flex-col z-30">
        {sidebarContent}
      </aside>

      {/* Mobile: fixed top bar */}
      <div className="md:hidden fixed top-0 inset-x-0 h-12 bg-white border-b border-line-soft z-30 flex items-center px-4 gap-3">
        <button
          onClick={() => setMobileOpen(true)}
          className="text-ink-muted hover:text-ink p-1 -ml-1"
          aria-label="Abrir menu"
        >
          <svg viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
            <path
              fillRule="evenodd"
              d="M3 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1z"
              clipRule="evenodd"
            />
          </svg>
        </button>
        <Link href="/admin" aria-label="Ir para o início">
          <Image src={LOGO} alt="COME" width={56} height={22} className="object-contain" />
        </Link>
        {activeSection && (
          <span className="ml-auto text-[13px] text-ink-muted truncate">{activeSection.label}</span>
        )}
      </div>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <>
          <div
            className="md:hidden fixed inset-0 bg-ink/50 z-40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="md:hidden fixed inset-y-0 left-0 w-[260px] z-50 flex flex-col shadow-2xl">
            {sidebarContent}
          </aside>
        </>
      )}
    </>
  );
}
