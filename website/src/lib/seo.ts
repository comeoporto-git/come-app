import type { Metadata } from "next";
import { absoluteUrl, site } from "@/content/site";
import { experiences, type Experience } from "@/content/experiences";
import type { Faq } from "@/content/faq";
import { htmlLang, locales, ogLocale, type Locale } from "./i18n";

/** Path without the locale, e.g. "/experiences". "" is the home page. */
export function pageMetadata(opts: {
  locale: Locale;
  path: string;
  title: string;
  description: string;
  image?: string;
  absoluteTitle?: boolean;
}): Metadata {
  const { locale, path, title, description, image = "/images/tasca-octopus.jpg" } = opts;
  const url = absoluteUrl(`/${locale}${path}`);
  const languages: Record<string, string> = {};
  for (const l of locales) languages[htmlLang[l]] = absoluteUrl(`/${l}${path}`);
  languages["x-default"] = absoluteUrl(`/en${path}`);

  return {
    title: opts.absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: url, languages },
    openGraph: {
      type: "website",
      url,
      siteName: site.name,
      title,
      description,
      locale: ogLocale[locale],
      alternateLocale: locales.filter((l) => l !== locale).map((l) => ogLocale[l]),
      images: [{ url: absoluteUrl(image), width: 1600, height: 1067, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [absoluteUrl(image)] },
  };
}

const orgId = `${site.url}/#organization`;

export function organizationJsonLd(locale: Locale) {
  return {
    "@context": "https://schema.org",
    "@type": ["TravelAgency", "LocalBusiness"],
    "@id": orgId,
    name: site.name,
    url: absoluteUrl(`/${locale}`),
    logo: absoluteUrl("/logo-ink.svg"),
    image: absoluteUrl("/images/tasca-octopus.jpg"),
    email: site.email,
    telephone: site.phone.replace(/\s/g, ""),
    slogan: locale === "pt" ? "produto . história . inovação . pessoas" : "product . history . innovation . people",
    description:
      locale === "pt"
        ? "Experiências privadas de comida e vinho no Porto e no norte de Portugal."
        : "Private food and wine experiences in Porto and the north of Portugal.",
    address: { "@type": "PostalAddress", addressLocality: "Porto", addressCountry: "PT" },
    areaServed: [
      { "@type": "City", name: "Porto" },
      { "@type": "Place", name: "Douro Valley" },
      { "@type": "AdministrativeArea", name: "Norte, Portugal" },
    ],
    knowsLanguage: ["pt", "en", "es"],
    sameAs: [site.instagram],
    identifier: { "@type": "PropertyValue", propertyID: "RNAAT", value: "1238/2026" },
  };
}

export function websiteJsonLd(locale: Locale) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${site.url}/#website`,
    url: site.url,
    name: site.name,
    inLanguage: htmlLang[locale],
    publisher: { "@id": orgId },
  };
}

export function experienceJsonLd(e: Experience, locale: Locale) {
  const url = absoluteUrl(`/${locale}/experiences/${e.slug}`);
  const base = {
    "@context": "https://schema.org",
    "@id": `${url}#experience`,
    name: e.name[locale],
    description: e.line[locale],
    url,
    image: absoluteUrl(e.image.src),
    inLanguage: htmlLang[locale],
    provider: { "@id": orgId },
  };
  if (e.kind === "tour") {
    return {
      ...base,
      "@type": "TouristTrip",
      touristType: locale === "pt" ? "Amantes de comida e vinho" : "Food and wine lovers",
      ...(e.durationIso ? { duration: e.durationIso } : {}),
      itinerary: e.moments.length
        ? {
            "@type": "ItemList",
            itemListElement: e.moments.map((m, i) => ({
              "@type": "ListItem",
              position: i + 1,
              name: m.title[locale],
              description: m.text[locale],
            })),
          }
        : undefined,
    };
  }
  return {
    ...base,
    "@type": "Service",
    serviceType: e.name[locale],
    areaServed: { "@type": "AdministrativeArea", name: "Norte, Portugal" },
  };
}

export function experiencesListJsonLd(locale: Locale) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: experiences.map((e, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: absoluteUrl(`/${locale}/experiences/${e.slug}`),
      name: e.name[locale],
    })),
  };
}

export function faqJsonLd(items: Faq[], locale: Locale) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.q[locale],
      acceptedAnswer: { "@type": "Answer", text: f.a[locale] },
    })),
  };
}

export function breadcrumbJsonLd(locale: Locale, trail: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((t, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: t.name,
      item: absoluteUrl(`/${locale}${t.path}`),
    })),
  };
}

export function filmJsonLd(locale: Locale, description: string) {
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: locale === "pt" ? "Um dia com a COME" : "A day with COME",
    description,
    thumbnailUrl: absoluteUrl("/video/come-film-poster.jpg"),
    contentUrl: absoluteUrl("/video/come-film-720.mp4"),
    uploadDate: "2026-12-08",
    duration: "PT1M16S",
    inLanguage: htmlLang[locale],
    publisher: { "@id": orgId },
  };
}
