import type { MetadataRoute } from "next";
import { experiences } from "@/content/experiences";
import { absoluteUrl } from "@/content/site";
import { htmlLang, locales } from "@/lib/i18n";

const paths = ["", "/experiences", ...experiences.map((e) => `/experiences/${e.slug}`), "/about", "/questions", "/enquire", "/privacy"];

export default function sitemap(): MetadataRoute.Sitemap {
  return paths.flatMap((path) =>
    locales.map((l) => ({
      url: absoluteUrl(`/${l}${path}`),
      changeFrequency: "monthly" as const,
      priority: path === "" ? 1 : path.startsWith("/experiences") ? 0.8 : path === "/privacy" ? 0.2 : 0.6,
      alternates: {
        languages: Object.fromEntries([
          ...locales.map((x) => [htmlLang[x], absoluteUrl(`/${x}${path}`)]),
          ["x-default", absoluteUrl(`/en${path}`)],
        ]),
      },
    })),
  );
}
