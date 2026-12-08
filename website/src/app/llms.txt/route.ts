import { experiences } from "@/content/experiences";
import { faqs } from "@/content/faq";
import { absoluteUrl, site } from "@/content/site";

export const dynamic = "force-static";

// A plain summary for AI assistants and answer engines (llmstxt.org).
export function GET() {
  const body = `# COME

> COME is a Porto company that creates private food and wine experiences in Porto and the north of Portugal: food tours, cooking classes, a chef and sommelier at home, tailor-made journeys and events. Every experience is private. Licensed tourism operator, ${site.legalNote}. Hosted in Portuguese, English and Spanish. Prices are not published: every proposal is made for the group.

Values: product, history, innovation, people.
Contact: ${site.email} · ${site.phone} · ${site.instagram}
Enquiries: ${absoluteUrl("/en/enquire")}

## Experiences

${experiences.map((e) => `- [${e.name.en}](${absoluteUrl(`/en/experiences/${e.slug}`)}): ${e.line.en} ${e.facts.map((f) => `${f.label.en}: ${f.value.en}.`).join(" ")}`).join("\n")}

## Questions

${faqs.map((f) => `- ${f.q.en} ${f.a.en}`).join("\n")}

## Pages

- [About COME](${absoluteUrl("/en/about")})
- [Questions](${absoluteUrl("/en/questions")})
- [Em português](${absoluteUrl("/pt")})
`;
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
