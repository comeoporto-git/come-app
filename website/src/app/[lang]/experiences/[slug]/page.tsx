import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CtaBand, ExperienceCard, SectionHead } from "@/components/Blocks";
import { JsonLd } from "@/components/JsonLd";
import { Picture } from "@/components/Picture";
import { getDictionary } from "@/content/dictionary";
import { experiences, getExperience } from "@/content/experiences";
import { locales, type Locale } from "@/lib/i18n";
import { breadcrumbJsonLd, experienceJsonLd, pageMetadata } from "@/lib/seo";

export const dynamicParams = false;

export function generateStaticParams() {
  return locales.flatMap((lang) => experiences.map((e) => ({ lang, slug: e.slug })));
}

export async function generateMetadata({ params }: PageProps<"/[lang]/experiences/[slug]">): Promise<Metadata> {
  const { lang, slug } = await params;
  const locale = lang as Locale;
  const e = getExperience(slug);
  if (!e) return {};
  return pageMetadata({
    locale,
    path: `/experiences/${e.slug}`,
    title: e.name[locale],
    description: e.line[locale],
    image: e.image.src,
  });
}

export default async function ExperiencePage({ params }: PageProps<"/[lang]/experiences/[slug]">) {
  const { lang, slug } = await params;
  const locale = lang as Locale;
  const e = getExperience(slug);
  if (!e) notFound();
  const dict = getDictionary(locale);
  const x = dict.experiences;
  const idx = experiences.findIndex((o) => o.slug === e.slug);
  const others = [experiences[(idx + 1) % experiences.length], experiences[(idx + 2) % experiences.length]];
  const variantsTitle = e.kind === "home" ? x.menus : e.kind === "tour" ? x.options : x.formats;

  let n = 0;
  const next = () => String(++n).padStart(2, "0");

  return (
    <>
      <section className="hero">
        <div className="hero-text">
          <p className="eyebrow rise">
            <Link href={`/${locale}/experiences`} className="link">
              {x.eyebrow}
            </Link>{" "}
            · {e.number}
          </p>
          <h1 className="h1 rise" style={{ ["--d" as string]: "120ms" }}>
            {e.name[locale]}
          </h1>
          <p className="lead rise" style={{ ["--d" as string]: "260ms" }}>
            {e.line[locale]}
          </p>
          <div className="hero-actions rise" style={{ ["--d" as string]: "400ms" }}>
            <Link href={`/${locale}/enquire?experience=${e.slug}`} className="button">
              {dict.home.cta}
            </Link>
          </div>
        </div>
        <figure className="hero-figure uncover">
          <Picture src={e.image.src} alt={e.image.alt[locale]} sizes="(max-width: 900px) 100vw, 50vw" preload position={e.image.position} />
          <figcaption>{e.image.caption[locale]}</figcaption>
        </figure>
      </section>

      <section className="section">
        <div className="wrap">
          <dl className="facts" data-reveal="">
            {e.facts.map((f) => (
              <div key={f.label.en}>
                <dt className="eyebrow">{f.label[locale]}</dt>
                <dd>{f.value[locale]}</dd>
              </div>
            ))}
          </dl>
          <div className="split" style={{ marginTop: "clamp(64px, 9vw, 140px)", alignItems: "start" }}>
            <p className="lead" data-reveal="" style={{ fontSize: "clamp(22px, 2.3vw, 30px)" }}>
              {e.intro[locale]}
            </p>
            {e.second ? (
              <figure className="photo">
                <div className="frame" data-reveal="image">
                  <Picture src={e.second.src} alt={e.second.alt[locale]} sizes="(max-width: 860px) 100vw, 50vw" position={e.second.position} />
                </div>
                <figcaption className="caption">{e.second.caption[locale]}</figcaption>
              </figure>
            ) : null}
          </div>
        </div>
      </section>

      {e.moments.length > 0 && (
        <section className="section bone">
          <div className="wrap">
            <SectionHead n={next()} eyebrow={x.unfolds} title={e.name[locale]} />
            <ol className="moments" role="list">
              {e.moments.map((m, i) => (
                <li className="moment" key={m.title.en} data-reveal="" style={{ ["--d" as string]: `${i * 110}ms` }}>
                  <h3 className="h3">{m.title[locale]}</h3>
                  <p className="small muted">{m.text[locale]}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}

      {e.variants && e.variants.length > 0 && (
        <section className="section">
          <div className="wrap">
            <SectionHead n={next()} eyebrow={variantsTitle} />
            <div className="variants">
              {e.variants.map((v) => (
                <div className="variant" key={v.name.en} data-reveal="">
                  <h3 className="h3">{v.name[locale]}</h3>
                  <p className="body">{v.text[locale]}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className={`section ${e.variants?.length ? "bone" : ""}`}>
        <div className="wrap">
          <div className="pair" style={{ alignItems: "start" }}>
            <div data-reveal="">
              <SectionHead n={next()} eyebrow={x.included} />
              <ul className="ticks" role="list">
                {e.included.map((t) => (
                  <li key={t.en}>{t[locale]}</li>
                ))}
              </ul>
            </div>
            {e.notes && e.notes.length > 0 && (
              <aside className="panel" data-reveal="" style={{ ["--d" as string]: "140ms" }}>
                <span className="eyebrow">{x.good}</span>
                {e.notes.map((t) => (
                  <p key={t.en} className="small">
                    {t[locale]}
                  </p>
                ))}
              </aside>
            )}
          </div>
        </div>
      </section>

      <CtaBand locale={locale} title={x.enquireTitle} text={x.enquireText} cta={dict.home.cta} />

      <section className="section">
        <div className="wrap">
          <SectionHead eyebrow={x.more} />
          <div className="exp-grid">
            {others.map((o, i) => (
              <ExperienceCard key={o.slug} e={o} locale={locale} discover={x.discover} index={i} />
            ))}
          </div>
        </div>
      </section>

      <JsonLd
        data={[
          experienceJsonLd(e, locale),
          breadcrumbJsonLd(locale, [
            { name: dict.nav.start, path: "" },
            { name: x.eyebrow, path: "/experiences" },
            { name: e.name[locale], path: `/experiences/${e.slug}` },
          ]),
        ]}
      />
    </>
  );
}
