# COME — website

The public website for COME, in English and Portuguese. It lives in this
repository but is a **separate Vercel project** from the operations app, with
its own configuration and no shared secrets.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm run build && npm start
```

## Deploy on Vercel (new project)

1. In Vercel, **Add New → Project** and import this repository.
2. Set **Root Directory** to `website`. Framework: Next.js (detected).
3. Add the environment variables below, then deploy.
4. Add the domain (`comeoporto.com`) under **Settings → Domains**.

| Variable | Needed for | Example |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | canonical URLs, sitemap, structured data | `https://comeoporto.com` |
| `RESEND_API_KEY` | sending enquiries | from resend.com |
| `ENQUIRY_TO` | where enquiries arrive (comma-separated) | `comeoporto@gmail.com` |
| `ENQUIRY_FROM` | sender, on a domain verified in Resend | `COME <enquiries@comeoporto.com>` |
| `ANTHROPIC_API_KEY` | the AI concierge (optional) | from console.anthropic.com |

Without `ANTHROPIC_API_KEY` the concierge is simply not shown. Without the
Resend variables the form tells visitors to write by email instead.

Recommended in **Firewall → Rules**: a rate-limit rule for `POST /api/concierge`
(e.g. 20 requests per 10 minutes per IP) and for `POST /en/enquire` and
`/pt/enquire`. The app has its own in-memory limits, but those are per instance.

## How it is built

- **Next.js 16, App Router.** Pages under `src/app/[lang]`; `src/proxy.ts`
  sends `/` to `/en` or `/pt` from the browser language.
- **Content** is plain TypeScript in `src/content/`: experiences, FAQ,
  dictionary (all interface copy, EN and PT), privacy notice. Edit there.
  Prices are deliberately absent everywhere, including the concierge's knowledge.
- **Security.** A strict Content-Security-Policy with a fresh nonce per request
  (no third-party scripts, no inline script without the nonce), HSTS,
  frame-blocking, a locked-down Permissions-Policy. Forms are validated on the
  server with zod, protected by a honeypot, a minimum fill time and rate limits.
  The concierge API checks the Origin, caps input sizes and never renders HTML.
  Photos have their metadata (including GPS) stripped by `npm run images`.
- **SEO and answer engines.** Canonical and hreflang alternates, sitemap with
  language alternates, JSON-LD (TravelAgency, TouristTrip/Service, FAQPage,
  BreadcrumbList, VideoObject), `robots.txt` open to AI crawlers, and
  `/llms.txt`, a plain summary for AI assistants.
- **Concierge.** `src/app/api/concierge/route.ts` streams replies from
  `claude-opus-5-5` (with server-side fallbacks if the model is busy), grounded
  only in `src/lib/knowledge.ts`. It never quotes prices or confirms dates.
- **Motion.** CSS only, plus a small IntersectionObserver in
  `src/components/Motion.tsx`. Everything respects `prefers-reduced-motion`.

## Media

- Photos: drop originals in a folder and run
  `npm run images -- <source-folder>` (see `scripts/build-images.mjs`).
- Hero film: `public/video/come-film-{720,540}.mp4` and the poster were made
  from the original with ffmpeg (H.264, no audio, metadata removed, cut before
  the closing title so it loops cleanly).
