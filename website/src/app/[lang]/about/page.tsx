import type { Metadata } from "next";
import { CtaBand, SectionHead } from "@/components/Blocks";
import { JsonLd } from "@/components/JsonLd";
import { Picture } from "@/components/Picture";
import { getDictionary } from "@/content/dictionary";
import { getExperience } from "@/content/experiences";
import type { Locale } from "@/lib/i18n";
import { breadcrumbJsonLd, pageMetadata } from "@/lib/seo";

export async function generateMetadata({ params }: PageProps<"/[lang]/about">): Promise<Metadata> {
  const locale = (await params).lang as Locale;
  const a = getDictionary(locale).about;
  return pageMetadata({ locale, path: "/about", title: a.title, description: a.lead, image: "/images/founders.jpg" });
}

export default async function AboutPage({ params }: PageProps<"/[lang]/about">) {
  const locale = (await params).lang as Locale;
  const dict = getDictionary(locale);
  const a = dict.about;
  const sea = getExperience("tailor-made-events")?.second;
  const fire = getExperience("fisherman-road")?.second;

  return (
    <>
      <section className="page-hero">
        <div className="wrap">
          <p className="eyebrow rise">{a.eyebrow}</p>
          <h1 className="h1 rise" style={{ ["--d" as string]: "120ms", marginTop: 24 }}>
            {a.title}
          </h1>
          <p className="lead rise" style={{ ["--d" as string]: "260ms" }}>
            {a.lead}
          </p>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="split" style={{ alignItems: "start" }}>
            <div className="stack" data-reveal="">
              {a.story.map((p) => (
                <p key={p} className="body">
                  {p}
                </p>
              ))}
            </div>
            <figure className="photo">
              <div className="frame uncover" style={{ ["--ratio" as string]: "4 / 3" }}>
                <Picture src="/images/founders.jpg" alt={a.caption} sizes="(max-width: 860px) 100vw, 55vw" preload />
              </div>
              <figcaption className="caption">{a.caption}</figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section className="section bone">
        <div className="wrap">
          <SectionHead n="01" eyebrow={a.eyebrow} title={a.madnessTitle} />
          <div className="split reverse">
            <figure className="photo">
              <div className="frame" data-reveal="image" style={{ ["--ratio" as string]: "4 / 5" }}>
                <Picture src="/images/wine-from-sea.jpg" alt={sea?.alt[locale] ?? ""} sizes="(max-width: 860px) 100vw, 50vw" />
              </div>
            </figure>
            <p className="lead" data-reveal="">
              {a.madnessText}
            </p>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <SectionHead n="02" eyebrow={a.eyebrow} title={a.networkTitle} />
          <div className="split">
            <p className="lead" data-reveal="">
              {a.networkText}
            </p>
            <figure className="photo">
              <div className="frame" data-reveal="image" style={{ ["--ratio" as string]: "3 / 2" }}>
                <Picture src="/images/fire-beach.jpg" alt={fire?.alt[locale] ?? ""} sizes="(max-width: 860px) 100vw, 55vw" position="50% 60%" />
              </div>
            </figure>
          </div>
        </div>
      </section>

      <CtaBand locale={locale} title={dict.enquire.title} text={dict.enquire.lead} cta={dict.home.cta} />
      <JsonLd
        data={breadcrumbJsonLd(locale, [
          { name: dict.nav.start, path: "" },
          { name: dict.nav.about, path: "/about" },
        ])}
      />
    </>
  );
}
