"use client";

import { useState } from "react";

/**
 * Shows a Gmail message body (plain text, or HTML already flattened to text by
 * src/lib/gmail.ts) in a readable way, without changing what is stored or what
 * the AI reads:
 * - drops the "| | |" left over from HTML layout tables,
 * - turns "Label (https://…)" into a link on the label, and bare URLs into short links,
 * - folds very long emails behind "Ver mais".
 */

const URL_RE = /https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/g;
const LONG = 1400;

function cleanText(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/^(\s*\|)+\s*/, "")
        .replace(/(\s*\|)+\s*$/, "")
        .replace(/\s*\|(\s*\|)+\s*/g, " · ")
        .replace(/\s+\|\s+/g, " · ")
        .replace(/[ \t]{2,}/g, " ")
        .trimEnd(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function shortUrl(u: string): string {
  try {
    const url = new URL(u);
    const host = url.hostname.replace(/^www\./, "");
    const path = url.pathname.length > 1 ? url.pathname : "";
    const shown = host + path;
    return shown.length > 40 ? shown.slice(0, 38) + "…" : shown;
  } catch {
    return u.length > 40 ? u.slice(0, 38) + "…" : u;
  }
}

type Piece = { text: string; href?: string };

/** Splits one line into text and links. */
function linkify(line: string): Piece[] {
  const out: Piece[] = [];
  // "Label (https://…)": link the label when it is short (a button or link text).
  const labelled = /\s?\((https?:\/\/[^\s)]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const tmp: Piece[] = [];
  while ((m = labelled.exec(line))) {
    const before = line.slice(last, m.index);
    const cut = Math.max(before.lastIndexOf(". "), before.lastIndexOf(": "), before.lastIndexOf(" · "));
    const label = (cut >= 0 ? before.slice(cut + 2) : before).trim();
    if (label && label.length <= 60) {
      const head = before.slice(0, before.length - before.trimStart().length + (cut >= 0 ? cut + 2 : 0));
      tmp.push({ text: cut >= 0 ? before.slice(0, cut + 2) : head });
      tmp.push({ text: label, href: m[1] });
    } else {
      tmp.push({ text: before + " " });
      tmp.push({ text: shortUrl(m[1]), href: m[1] });
    }
    last = m.index + m[0].length;
  }
  tmp.push({ text: line.slice(last) });
  // Bare URLs in the remaining text.
  for (const p of tmp) {
    if (p.href) { out.push(p); continue; }
    let i = 0;
    for (const u of p.text.matchAll(URL_RE)) {
      out.push({ text: p.text.slice(i, u.index) });
      out.push({ text: shortUrl(u[0]), href: u[0] });
      i = (u.index ?? 0) + u[0].length;
    }
    out.push({ text: p.text.slice(i) });
  }
  return out.filter((p) => p.text);
}

export default function EmailBody({ body }: { body: string }) {
  const text = cleanText(body);
  const [open, setOpen] = useState(text.length <= LONG);
  const shown = open ? text : text.slice(0, LONG).replace(/\s+\S*$/, "") + "…";
  const paragraphs = shown.split(/\n{2,}/);

  return (
    <div className="mt-2 text-[13.5px] leading-relaxed text-ink break-words space-y-3 max-w-[72ch]">
      {paragraphs.map((para, pi) => (
        <p key={pi}>
          {para.split("\n").map((line, li) => (
            <span key={li}>
              {li > 0 && <br />}
              {linkify(line).map((p, i) =>
                p.href ? (
                  <a
                    key={i}
                    href={p.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-brand underline decoration-brand/30 underline-offset-2 hover:decoration-brand"
                  >
                    {p.text}
                  </a>
                ) : (
                  <span key={i}>{p.text}</span>
                ),
              )}
            </span>
          ))}
        </p>
      ))}
      {text.length > LONG && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="text-[12.5px] font-medium text-ink-muted hover:text-ink"
        >
          {open ? "Ver menos" : "Ver mais"}
        </button>
      )}
    </div>
  );
}
