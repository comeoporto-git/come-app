"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { backfillDespesaCategoriasAction } from "@/actions/transactions";

/** Admin: divide por categoria as faturas de serviços já registadas (corre em voltas até acabar). */
export function DespesaCategoriasBackfillButton() {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");

  async function run() {
    setRunning(true);
    const exclude: string[] = [];
    let done = 0, failed = 0, skipped = 0;
    const errors: string[] = [];
    try {
      for (let round = 0; round < 40; round++) {
        const r = await backfillDespesaCategoriasAction(exclude);
        done += r.done;
        failed += r.failed;
        skipped += r.skippedIds.length - r.failed;
        exclude.push(...r.skippedIds);
        errors.push(...r.errors);
        setStatus(`${done} faturas divididas${r.remaining ? ` · faltam ${r.remaining}` : ""}…`);
        if (r.remaining === 0 || r.processed === 0) break;
      }
      setStatus(
        `Concluído: ${done} faturas divididas por categoria` +
        (skipped ? ` · ${skipped} sem linhas legíveis` : "") +
        (failed ? ` · ${failed} com erro${errors[0] ? ` (${errors[0]})` : ""}` : ""),
      );
      router.refresh();
    } catch (e) {
      setStatus(`Erro: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
      <button
        type="button"
        onClick={run}
        disabled={running}
        className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white font-medium text-gray-700 hover:border-gray-300 disabled:opacity-50"
        title="Lê as faturas antigas de supermercados, lojas, etc. e divide cada despesa por categoria (ex.: Produto + Material). Honorários e restaurantes ficam de fora."
      >
        {running ? "A dividir faturas…" : "Dividir faturas antigas por categoria"}
      </button>
      {status && <span>{status}</span>}
    </div>
  );
}
