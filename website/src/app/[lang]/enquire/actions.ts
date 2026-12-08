"use server";

import { headers } from "next/headers";
import { Resend } from "resend";
import { z } from "zod";
import { experiences } from "@/content/experiences";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export type EnquiryState = {
  status: "idle" | "sent" | "invalid" | "error" | "limited" | "unavailable";
  fields?: Partial<Record<"name" | "email" | "phone" | "date" | "guests" | "message" | "consent", true>>;
  /** Echoed back so a correction never means typing everything again. */
  values?: Record<string, string>;
};

// One line, no control characters: keeps headers and subjects clean.
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s.replace(/[\u0000-\u001f\u007f]+/g, " "));

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ""));

const Enquiry = z.object({
  name: line(120).pipe(z.string().min(2)),
  email: z.string().trim().max(200).pipe(z.email()),
  phone: line(40).pipe(z.string().regex(/^[+\d\s().-]*$/)),
  experience: z.enum(["", ...experiences.map((e) => e.slug)]),
  date: line(120),
  guests: line(20),
  message: text(4000),
  conversation: text(12_000),
  consent: z.literal("on"),
  locale: z.enum(["en", "pt"]),
});

const MIN_FILL_MS = 3_000;

export async function sendEnquiry(_prev: EnquiryState, form: FormData): Promise<EnquiryState> {
  // Bots fill the hidden field, or submit faster than any person can type.
  if (String(form.get("website") ?? "") !== "") return { status: "sent" };
  const started = Number(form.get("started"));
  if (!Number.isFinite(started) || Date.now() - started < MIN_FILL_MS) return { status: "sent" };

  const get = (k: string) => String(form.get(k) ?? "");
  const values = Object.fromEntries(
    ["name", "email", "phone", "experience", "date", "guests", "message"].map((k) => [k, get(k).slice(0, 4000)]),
  );

  const h = await headers();
  if (!rateLimit(`enquiry:${clientIp(h)}`, 5, 15 * 60_000)) return { status: "limited", values };

  const parsed = Enquiry.safeParse({
    name: get("name"),
    email: get("email"),
    phone: get("phone"),
    experience: get("experience"),
    date: get("date"),
    guests: get("guests"),
    message: get("message"),
    conversation: get("conversation"),
    consent: get("consent"),
    locale: get("locale"),
  });
  if (!parsed.success) {
    const fields: EnquiryState["fields"] = {};
    for (const issue of parsed.error.issues) {
      const k = issue.path[0];
      if (typeof k === "string" && ["name", "email", "phone", "date", "guests", "message", "consent"].includes(k)) {
        fields[k as keyof NonNullable<EnquiryState["fields"]>] = true;
      }
    }
    return { status: "invalid", fields, values };
  }

  const key = process.env.RESEND_API_KEY;
  const to = process.env.ENQUIRY_TO;
  const from = process.env.ENQUIRY_FROM;
  if (!key || !to || !from) {
    console.error("enquiry: RESEND_API_KEY, ENQUIRY_TO or ENQUIRY_FROM is not set");
    return { status: "unavailable", values };
  }

  const e = parsed.data;
  const exp = experiences.find((x) => x.slug === e.experience)?.name.en ?? "Not sure yet";
  const body = [
    `New enquiry from the website (${e.locale.toUpperCase()})`,
    "",
    `Name: ${e.name}`,
    `Email: ${e.email}`,
    `Phone: ${e.phone || "-"}`,
    `Experience: ${exp}`,
    `Date: ${e.date || "-"}`,
    `Guests: ${e.guests || "-"}`,
    "",
    "Message:",
    e.message || "-",
    ...(e.conversation ? ["", "Conversation with the concierge:", e.conversation] : []),
  ].join("\n");

  try {
    const resend = new Resend(key);
    const { error } = await resend.emails.send({
      from,
      to: to.split(",").map((s) => s.trim()),
      replyTo: e.email,
      subject: `Enquiry · ${e.name} · ${exp}`.slice(0, 180),
      text: body,
    });
    if (error) {
      console.error("enquiry: resend error", error.name);
      return { status: "error", values };
    }
    return { status: "sent" };
  } catch (err) {
    console.error("enquiry: send failed", err instanceof Error ? err.message : err);
    return { status: "error", values };
  }
}
