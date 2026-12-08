import type { Metadata } from "next";
import { getDictionary } from "@/content/dictionary";
import { privacySections } from "@/content/privacy";
import type { Locale } from "@/lib/i18n";
import { pageMetadata } from "@/lib/seo";

export async function generateMetadata({ params }: PageProps<"/[lang]/privacy">): Promise<Metadata> {
  const locale = (await params).lang as Locale;
  const p = getDictionary(locale).privacy;
  return pageMetadata({ locale, path: "/privacy", title: p.title, description: p.title });
}

export default async function PrivacyPage({ params }: PageProps<"/[lang]/privacy">) {
  const locale = (await params).lang as Locale;
  const p = getDictionary(locale).privacy;
  return (
    <section className="page-hero">
      <div className="wrap">
        <h1 className="h1 rise">{p.title}</h1>
        <div className="legal" style={{ marginTop: 64 }}>
          {privacySections(locale).map((s) => (
            <section key={s.title}>
              <h2 className="h3">{s.title}</h2>
              <p className="body">{s.text}</p>
            </section>
          ))}
        </div>
      </div>
    </section>
  );
}
