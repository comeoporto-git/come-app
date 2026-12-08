import type { Metadata } from "next";
import { CtaBand, ExperienceCard } from "@/components/Blocks";
import { JsonLd } from "@/components/JsonLd";
import { getDictionary } from "@/content/dictionary";
import { experiences } from "@/content/experiences";
import type { Locale } from "@/lib/i18n";
import { breadcrumbJsonLd, experiencesListJsonLd, pageMetadata } from "@/lib/seo";

export async function generateMetadata({ params }: PageProps<"/[lang]/experiences">): Promise<Metadata> {
  const locale = (await params).lang as Locale;
  const x = getDictionary(locale).experiences;
  return pageMetadata({ locale, path: "/experiences", title: x.title, description: x.lead });
}

export default async function ExperiencesPage({ params }: PageProps<"/[lang]/experiences">) {
  const locale = (await params).lang as Locale;
  const dict = getDictionary(locale);
  const x = dict.experiences;

  return (
    <>
      <section className="page-hero">
        <div className="wrap">
          <p className="eyebrow rise">{x.eyebrow}</p>
          <h1 className="h1 rise" style={{ ["--d" as string]: "120ms", marginTop: 24, maxWidth: "18ch" }}>
            {x.title}
          </h1>
          <p className="lead rise" style={{ ["--d" as string]: "260ms" }}>
            {x.lead}
          </p>
        </div>
      </section>
      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="exp-grid">
            {experiences.map((e, i) => (
              <ExperienceCard key={e.slug} e={e} locale={locale} discover={x.discover} index={i} />
            ))}
          </div>
        </div>
      </section>
      <CtaBand locale={locale} title={x.enquireTitle} text={x.enquireText} cta={dict.home.cta} />
      <JsonLd
        data={[
          experiencesListJsonLd(locale),
          breadcrumbJsonLd(locale, [
            { name: dict.nav.start, path: "" },
            { name: x.eyebrow, path: "/experiences" },
          ]),
        ]}
      />
    </>
  );
}
