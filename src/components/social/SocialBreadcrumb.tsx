import Link from "next/link";

type Crumb = { label: string; href?: string };

/** Trail for detail pages (the section and tabs are in the page header). */
export function SocialBreadcrumb({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Caminho" className="max-w-6xl px-4 md:px-8 pt-4 flex items-center gap-1.5 text-[13px] text-ink-muted">
      {crumbs.map((c, i) => (
        <span key={i} className="flex items-center gap-1.5 min-w-0">
          {i > 0 && <span aria-hidden className="text-line">/</span>}
          {c.href ? (
            <Link href={c.href} className="hover:text-ink underline-offset-4 hover:underline transition-colors">
              {i === 0 ? `← ${c.label}` : c.label}
            </Link>
          ) : (
            <span className="text-ink truncate">{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}
