import Link from "next/link";
import type { ReactNode } from "react";
import type { Experience } from "@/content/experiences";
import type { Faq } from "@/content/faq";
import type { Locale } from "@/lib/i18n";
import { Picture } from "./Picture";

/** "01 — Experiences" over a hairline, then the heading. */
export function SectionHead({
  n,
  eyebrow,
  title,
  aside,
  as: Tag = "h2",
}: {
  n?: string;
  eyebrow: string;
  title?: ReactNode;
  aside?: ReactNode;
  as?: "h1" | "h2";
}) {
  return (
    <header className="shead" data-reveal="">
      <div className="row">
        {title ? (
          <span className="eyebrow">{n ? `${n} — ${eyebrow}` : eyebrow}</span>
        ) : (
          <Tag className="eyebrow">{n ? `${n} — ${eyebrow}` : eyebrow}</Tag>
        )}
        {aside}
      </div>
      {title ? <Tag className="h2">{title}</Tag> : null}
    </header>
  );
}

export function ExperienceCard({
  e,
  locale,
  discover,
  index = 0,
  alternate = false,
}: {
  e: Experience;
  locale: Locale;
  discover: string;
  index?: number;
  /** Use the second photograph, e.g. when the first is already on screen. */
  alternate?: boolean;
}) {
  const img = alternate && e.second ? e.second : e.image;
  return (
    <Link href={`/${locale}/experiences/${e.slug}`} className="exp-card">
      <div className="frame" data-reveal="image" style={{ ["--d" as string]: `${(index % 2) * 120}ms` }}>
        <Picture
          src={img.src}
          alt={img.alt[locale]}
          sizes="(max-width: 720px) 100vw, 50vw"
          position={img.position}
        />
      </div>
      <div data-reveal="" style={{ display: "grid", gap: 10 }}>
        <div className="meta">
          <span className="eyebrow">{e.number}</span>
          <span className="arrow" aria-hidden="true">
            {discover}
          </span>
        </div>
        <h3>
          <span className="h3">{e.name[locale]}</span>
        </h3>
        <p className="small">{e.line[locale]}</p>
      </div>
    </Link>
  );
}

export function FaqList({ items, locale }: { items: Faq[]; locale: Locale }) {
  return (
    <div className="faq" data-reveal="">
      {items.map((f) => (
        <details key={f.q.en}>
          <summary>{f.q[locale]}</summary>
          <p className="answer">{f.a[locale]}</p>
        </details>
      ))}
    </div>
  );
}

export function CtaBand({ locale, title, text, cta }: { locale: Locale; title: string; text: string; cta: string }) {
  return (
    <section className="deep cta-band">
      <div className="wrap">
        <h2 className="h2" data-reveal="">
          {title}
        </h2>
        <p className="lead" data-reveal="" style={{ ["--d" as string]: "120ms" }}>
          {text}
        </p>
        <Link href={`/${locale}/enquire`} className="button on-deep" data-reveal="" style={{ ["--d" as string]: "240ms" }}>
          {cta}
        </Link>
      </div>
    </section>
  );
}
