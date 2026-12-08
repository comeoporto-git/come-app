import type { Metadata } from "next";
import { Enquire } from "@/components/Enquire";
import { JsonLd } from "@/components/JsonLd";
import { getDictionary } from "@/content/dictionary";
import { experiences } from "@/content/experiences";
import { site } from "@/content/site";
import type { Locale } from "@/lib/i18n";
import { breadcrumbJsonLd, pageMetadata } from "@/lib/seo";

export async function generateMetadata({ params }: PageProps<"/[lang]/enquire">): Promise<Metadata> {
  const locale = (await params).lang as Locale;
  const q = getDictionary(locale).enquire;
  return pageMetadata({ locale, path: "/enquire", title: q.title, description: q.lead });
}

export default async function EnquirePage({ params }: PageProps<"/[lang]/enquire">) {
  const locale = (await params).lang as Locale;
  const dict = getDictionary(locale);
  const q = dict.enquire;
  const options = experiences.map((e) => ({ slug: e.slug, name: e.name[locale] }));
  // Shown only when a key is configured, so the page never offers something that cannot answer.
  const conciergeOn = Boolean(process.env.ANTHROPIC_API_KEY);

  return (
    <>
      <section className="page-hero">
        <div className="wrap">
          <p className="eyebrow rise">{q.eyebrow}</p>
          <h1 className="h1 rise" style={{ ["--d" as string]: "120ms", marginTop: 24, maxWidth: "16ch" }}>
            {q.title}
          </h1>
          <p className="lead rise" style={{ ["--d" as string]: "260ms" }}>
            {q.lead}
          </p>
          <p className="small muted rise" style={{ ["--d" as string]: "380ms", marginTop: 28 }}>
            {q.direct}:{" "}
            <a className="link" href={`mailto:${site.email}`}>
              {site.email}
            </a>{" "}
            ·{" "}
            <a className="link" href={site.phoneHref}>
              {site.phone}
            </a>
          </p>
        </div>
      </section>
      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <Enquire locale={locale} dict={q} options={options} conciergeOn={conciergeOn} />
        </div>
      </section>
      <JsonLd
        data={breadcrumbJsonLd(locale, [
          { name: dict.nav.start, path: "" },
          { name: dict.nav.enquire, path: "/enquire" },
        ])}
      />
    </>
  );
}
