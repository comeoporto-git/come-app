import Image from "next/image";
import Link from "next/link";
import { CtaBand, ExperienceCard, FaqList, SectionHead } from "@/components/Blocks";
import { HeroFilm } from "@/components/HeroFilm";
import { JsonLd } from "@/components/JsonLd";
import { Picture } from "@/components/Picture";
import { getDictionary } from "@/content/dictionary";
import { experiences } from "@/content/experiences";
import { faqs } from "@/content/faq";
import type { Locale } from "@/lib/i18n";
import { experiencesListJsonLd, faqJsonLd, filmJsonLd } from "@/lib/seo";

const d = (ms: number) => ({ ["--d" as string]: `${ms}ms` });

export default async function Home({ params }: PageProps<"/[lang]">) {
  const locale = (await params).lang as Locale;
  const dict = getDictionary(locale);
  const h = dict.home;
  const featured = faqs.filter((f) => f.featured);

  return (
    <>
      <section className="hero">
        <div className="hero-text">
          <p className="eyebrow rise" style={d(100)}>
            {h.eyebrow}
          </p>
          <h1 className="h1 rise" style={d(220)}>
            {h.title}
          </h1>
          <p className="lead rise" style={d(380)}>
            {h.lead}
          </p>
          <div className="hero-actions rise" style={d(520)}>
            <Link href={`/${locale}/enquire`} className="button">
              {h.cta}
            </Link>
            <Link href={`/${locale}/experiences`} className="arrow">
              {h.secondary}
            </Link>
          </div>
        </div>
        <figure className="hero-figure film-frame uncover" style={d(0)}>
          <HeroFilm label={h.filmLabel} play={h.filmPlay} pause={h.filmPause} />
        </figure>
      </section>

      <section className="section">
        <div className="wrap">
          <SectionHead n="01" eyebrow={h.pillarsEyebrow} title={h.pillarsTitle} />
          <div className="pillars">
            {h.pillars.map((p, i) => (
              <div className="pillar" key={p.title} data-reveal="" style={d(i * 110)}>
                <span className="n">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="h3">{p.title}</h3>
                <p className="small muted">{p.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section bone">
        <div className="wrap">
          <SectionHead
            n="02"
            eyebrow={h.experiencesEyebrow}
            title={h.experiencesTitle}
            aside={
              <Link href={`/${locale}/experiences`} className="arrow">
                {dict.nav.experiences}
              </Link>
            }
          />
          <p className="lead" data-reveal="" style={{ marginTop: -40, marginBottom: "clamp(56px, 7vw, 96px)" }}>
            {h.experiencesLead}
          </p>
          <div className="exp-grid">
            {experiences.map((e, i) => (
              <ExperienceCard key={e.slug} e={e} locale={locale} discover={dict.experiences.discover} index={i} />
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <blockquote className="quote" data-reveal="">
            {h.quote}
          </blockquote>
        </div>
      </section>

      <figure className="band" style={{ margin: 0 }}>
        <div className="parallax">
          <Picture
            src="/images/river-dusk.jpg"
            alt={h.riverCaption}
            sizes="100vw"
          />
        </div>
        <figcaption className="photo-label">{h.riverCaption}</figcaption>
      </figure>

      <section className="section">
        <div className="wrap">
          <div className="poster" data-reveal="">
            <div className="txt">
              <span className="eyebrow">03 — {h.eventsEyebrow}</span>
              <h2 className="display">{h.eventsTitle}</h2>
              <div style={{ display: "grid", gap: 24 }}>
                <p className="lead">{h.eventsLead}</p>
                <Link href={`/${locale}/experiences/tailor-made-events`} className="arrow">
                  {h.eventsCta}
                </Link>
              </div>
            </div>
            <div className="illo">
              <Image src="/images/tailor-made-black.png" alt="" width={1400} height={1050} sizes="(max-width: 860px) 90vw, 520px" />
            </div>
          </div>
        </div>
      </section>

      <section className="section bone">
        <div className="wrap">
          <SectionHead n="04" eyebrow={h.peopleEyebrow} title={h.peopleTitle} />
          <div className="split">
            <div className="stack" data-reveal="">
              <p className="lead">{h.peopleText}</p>
              <Link href={`/${locale}/about`} className="arrow">
                {h.peopleCta}
              </Link>
            </div>
            <figure className="photo">
              <div className="frame" data-reveal="image" style={{ ["--ratio" as string]: "3 / 2" }}>
                <Picture src="/images/hosts-ribeira.jpg" alt={h.peopleCaption} sizes="(max-width: 860px) 100vw, 55vw" />
              </div>
              <figcaption className="caption">{h.peopleCaption}</figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <SectionHead
            n="05"
            eyebrow={h.questionsEyebrow}
            title={h.questionsTitle}
            aside={
              <Link href={`/${locale}/questions`} className="arrow">
                {h.allQuestions}
              </Link>
            }
          />
          <FaqList items={featured} locale={locale} />
        </div>
      </section>

      <CtaBand locale={locale} title={dict.enquire.title} text={dict.enquire.lead} cta={h.cta} />

      <JsonLd data={[filmJsonLd(locale, h.filmLabel), experiencesListJsonLd(locale), faqJsonLd(featured, locale)]} />
    </>
  );
}
