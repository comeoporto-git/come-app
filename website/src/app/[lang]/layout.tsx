import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { JsonLd } from "@/components/JsonLd";
import { Motion } from "@/components/Motion";
import { getDictionary } from "@/content/dictionary";
import { site } from "@/content/site";
import { htmlLang, isLocale, locales } from "@/lib/i18n";
import { organizationJsonLd, pageMetadata, websiteJsonLd } from "@/lib/seo";
import "../globals.css";

const come = localFont({
  src: "../fonts/come.woff2",
  variable: "--font-come",
  display: "swap",
  weight: "400",
});

const serif = localFont({
  src: [
    { path: "../fonts/newsreader.woff2", style: "normal", weight: "200 800" },
    { path: "../fonts/newsreader-italic.woff2", style: "italic", weight: "200 800" },
  ],
  variable: "--font-serif",
  display: "swap",
  fallback: ["Georgia", "Times New Roman", "serif"],
});

const sans = localFont({
  src: [
    { path: "../fonts/instrument-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/instrument-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-sans",
  display: "swap",
  fallback: ["Helvetica Neue", "Arial", "sans-serif"],
});

export const dynamicParams = false;

export function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export const viewport: Viewport = {
  themeColor: "#f6f2ec",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const dict = getDictionary(lang);
  return {
    metadataBase: new URL(site.url),
    title: { default: dict.meta.title, template: `%s · ${site.name}` },
    description: dict.meta.description,
    applicationName: site.name,
    authors: [{ name: site.name }],
    creator: site.name,
    formatDetection: { telephone: false, email: false, address: false },
    robots: { index: true, follow: true, "max-image-preview": "large" },
    ...pageMetadata({ locale: lang, path: "", title: dict.meta.title, description: dict.meta.description, absoluteTitle: true }),
  };
}

export default async function LangLayout({ children, params }: LayoutProps<"/[lang]">) {
  // Rendered per request so every response carries a fresh CSP nonce (see proxy.ts).
  await connection();
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = getDictionary(lang);

  return (
    <html lang={htmlLang[lang]} className={`${come.variable} ${serif.variable} ${sans.variable}`}>
      <body>
        <Header locale={lang} nav={dict.nav} />
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <Footer locale={lang} dict={dict} />
        <Motion />
        <JsonLd data={[organizationJsonLd(lang), websiteJsonLd(lang)]} />
      </body>
    </html>
  );
}
