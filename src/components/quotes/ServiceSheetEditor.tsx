"use client";

import { useMemo, useState } from "react";
import type { MenuPlan, QuoteHeader, QuoteLine, SheetSteps } from "@/lib/eventQuotes";
import { buildServiceSheet, type SheetSection } from "@/lib/serviceSheet";

/**
 * Folha de serviço in the quote: the steps come from the menu and follow its changes.
 * A moment can be edited by hand (one step per line) and put back to automatic.
 */
export function ServiceSheetEditor({
  draft,
  lines,
  onSteps,
}: {
  draft: Pick<QuoteHeader, "courses" | "guests" | "status" | "isTemplate"> & { menuPlan: MenuPlan };
  lines: QuoteLine[];
  /** null puts the moment back to automatic steps. */
  onSteps: (key: string, value: SheetSteps | null) => void;
}) {
  const sheet = useMemo(() => buildServiceSheet(draft, lines), [draft, lines]);
  return (
    <section id="folha" className="scroll-mt-16 bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
      <header className="px-4 py-3 border-b border-gray-50">
        <h3 className="text-sm font-semibold">Folha de serviço</h3>
        <p className="text-xs text-gray-500">
          Passos da equipa, gerados a partir do menu.{" "}
          {!draft.isTemplate && (draft.status === "Aceite"
            ? "A equipa vê-os na página do serviço."
            : "A equipa vê-os na página do serviço quando o orçamento estiver Aceite.")}
        </p>
      </header>
      <ol className="divide-y divide-gray-50">
        {sheet.map((s) => <SectionEditor key={s.key} section={s} onSteps={(v) => onSteps(s.key, v)} />)}
      </ol>
    </section>
  );
}

function SectionEditor({ section: s, onSteps }: { section: SheetSection; onSteps: (v: SheetSteps | null) => void }) {
  const [text, setText] = useState<string | null>(null);

  function finish() {
    if (text === null) return;
    const steps = text.split("\n").map((t) => t.trim()).filter(Boolean);
    // Emptied, or the same as the menu gives: automatic again.
    const same = steps.join("\n") === s.auto.join("\n");
    onSteps(!steps.length || same ? null : { steps, auto: s.auto });
    setText(null);
  }

  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-2 flex-wrap">
        <p className="text-sm font-semibold">{s.title}</p>
        {s.dish && <p className="text-xs text-gray-500">{s.dish}</p>}
        {s.custom && <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Editado</span>}
        <div className="ml-auto flex gap-3 text-xs">
          {s.custom && text === null && (
            <button type="button" onClick={() => onSteps(null)} className="text-gray-500 hover:text-ink">Repor automático</button>
          )}
          {text === null ? (
            <button type="button" onClick={() => setText(s.steps.join("\n"))} className="font-semibold text-brand-hover hover:text-ink">Editar</button>
          ) : (
            <>
              <button type="button" onClick={() => setText(null)} className="text-gray-500 hover:text-ink">Cancelar</button>
              <button type="button" onClick={finish} className="font-semibold text-brand-hover hover:text-ink">Concluir</button>
            </>
          )}
        </div>
      </div>
      {s.outdated && text === null && (
        <p className="mt-2 text-xs bg-amber-50 text-amber-800 rounded-xl px-3 py-2">
          O menu mudou depois de editares estes passos. Confirma-os, ou usa &quot;Repor automático&quot;.{" "}
          <button type="button" onClick={() => onSteps({ steps: s.steps, auto: s.auto })} className="font-semibold underline">Estão certos</button>
        </p>
      )}
      {text === null ? (
        <ol className="mt-1.5 space-y-1 list-decimal list-inside text-sm text-gray-700 marker:text-gray-400">
          {s.steps.map((t, i) => <li key={i}>{t}</li>)}
        </ol>
      ) : (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={Math.max(4, text.split("\n").length + 1)}
            autoFocus
            className="mt-2 w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand"
            aria-label={`Passos de ${s.title}, um por linha`}
          />
          <p className="text-[11px] text-gray-500">Um passo por linha.</p>
        </>
      )}
    </li>
  );
}
