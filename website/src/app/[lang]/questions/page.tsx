import type { Metadata } from "next";
import { CtaBand, FaqList } from "@/components/Blocks";
import { JsonLd } from "@/components/JsonLd";
import { getDictionary } from "@/content/dictionary";
import { faqs } from "@/content/faq";
import type { Locale } from "@/lib/i18n";
import { breadcrumbJsonLd, faqJsonLd, pageMetadata } from "@/lib/seo";

export async function generateMetadata({ params }: PageProps<"/[lang]/questions">): Promise<Metadata> {
  const locale = (await params).lang as Locale;
  const q = getDictionary(locale).questions;
  return pageMetadata({ locale, path: "/questions", title: q.title, description: q.lead });
}

export default async function QuestionsPage({ params }: PageProps<"/[lang]/questions">) {
  const locale = (await params).lang as Locale;
  const dict = getDictionary(locale);
  const q = dict.questions;
  return (
    <>
      <section className="page-hero">
        <div className="wrap">
          <p className="eyebrow rise">{q.eyebrow}</p>
          <h1 className="h1 rise" style={{ ["--d" as string]: "120ms", marginTop: 24 }}>
            {q.title}
          </h1>
          <p className="lead rise" style={{ ["--d" as string]: "260ms" }}>
            {q.lead}
          </p>
        </div>
      </section>
      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap" style={{ maxWidth: 1040 }}>
          <FaqList items={faqs} locale={locale} />
        </div>
      </section>
      <CtaBand locale={locale} title={dict.enquire.title} text={dict.enquire.lead} cta={dict.home.cta} />
      <JsonLd
        data={[
          faqJsonLd(faqs, locale),
          breadcrumbJsonLd(locale, [
            { name: dict.nav.start, path: "" },
            { name: dict.nav.questions, path: "/questions" },
          ]),
        ]}
      />
    </>
  );
}
