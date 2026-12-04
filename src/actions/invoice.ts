"use server";

import { requireRole, ALL_ROLES, TEAM_ROLES } from "@/lib/authz";
import * as invoiceAi from "@/lib/invoiceAi";
import type { InvoiceData, ComprovativoData } from "@/lib/invoiceAi";

export type { InvoiceData, ComprovativoData };

type MediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf";

// Client-callable wrappers: each one checks the caller. Server code without a
// user session (inbox sync, backfills) imports @/lib/invoiceAi directly.

export async function analyzeInvoice(file: string | Blob, mediaType: MediaType, fornecedorNames: string[] = []): Promise<InvoiceData> {
  await requireRole(ALL_ROLES);
  return invoiceAi.analyzeInvoice(file, mediaType, fornecedorNames);
}

export async function analyzeComprovativo(file: string | Blob, mediaType: MediaType): Promise<ComprovativoData> {
  await requireRole(ALL_ROLES);
  return invoiceAi.analyzeComprovativo(file, mediaType);
}

/** The guide's corrections feed the scanner's few-shot examples: team members only. */
export async function submitAiCorrection(imageUrl: string, aiExtracted: InvoiceData, humanCorrected: InvoiceData): Promise<void> {
  await requireRole(TEAM_ROLES);
  return invoiceAi.submitAiCorrection(imageUrl, aiExtracted, humanCorrected);
}
