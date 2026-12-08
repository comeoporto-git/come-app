export const site = {
  name: "COME",
  legalNote: "RNAAT 1238/2026",
  url: (process.env.NEXT_PUBLIC_SITE_URL ?? "https://comeoporto.com").replace(/\/$/, ""),
  email: "comeoporto@gmail.com",
  phone: "+351 939 423 984",
  phoneHref: "tel:+351939423984",
  instagram: "https://www.instagram.com/comeoporto/",
  instagramHandle: "@comeoporto",
  city: "Porto",
  country: "PT",
  languagesHosted: ["Portuguese", "English", "Spanish"],
  founders: ["Bernardo Providência", "António Antunes"],
} as const;

export function absoluteUrl(path = "/") {
  return `${site.url}${path.startsWith("/") ? path : `/${path}`}`;
}
