import Link from "next/link";

// Rendered inside the [lang] layout. Text in both languages, since
// not-found receives no params.
export default function NotFound() {
  return (
    <section className="page-hero">
      <div className="wrap" style={{ display: "grid", gap: 28 }}>
        <p className="eyebrow">404</p>
        <h1 className="h1">This page is not on the menu</h1>
        <p className="lead" lang="pt-PT">
          Esta página não está no menu.
        </p>
        <p style={{ display: "flex", gap: 32, flexWrap: "wrap" }}>
          <Link href="/en" className="arrow">
            Back to the start
          </Link>
          <Link href="/pt" className="arrow" lang="pt-PT">
            Voltar ao início
          </Link>
        </p>
      </div>
    </section>
  );
}
