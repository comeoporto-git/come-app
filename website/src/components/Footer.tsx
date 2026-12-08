import Link from "next/link";
import type { Dictionary } from "@/content/dictionary";
import { site } from "@/content/site";
import type { Locale } from "@/lib/i18n";

export function Footer({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const f = dict.footer;
  return (
    <footer className="footer deep">
      <div className="wrap">
        <div className="top">
          {/* eslint-disable-next-line @next/next/no-img-element -- a vector logo, nothing to optimise */}
          <img className="mark" src="/logo-paper.svg" alt="COME" width={420} height={121} loading="lazy" />
          <div style={{ display: "grid", gap: 10, maxWidth: "26rem" }}>
            <p className="tagline">{f.tagline}</p>
            <p className="small muted">{f.sign}</p>
          </div>
        </div>
        <div className="cols">
          <div>
            <span className="eyebrow">{f.email}</span>
            <a className="link" href={`mailto:${site.email}`}>
              {site.email}
            </a>
          </div>
          <div>
            <span className="eyebrow">{f.phone}</span>
            <a className="link" href={site.phoneHref}>
              {site.phone}
            </a>
          </div>
          <div>
            <span className="eyebrow">{f.instagram}</span>
            <a className="link" href={site.instagram} rel="noopener noreferrer" target="_blank">
              {site.instagramHandle}
            </a>
          </div>
          <div>
            <span className="eyebrow">{dict.nav.menu}</span>
            <Link className="link" href={`/${locale}/experiences`}>
              {dict.nav.experiences}
            </Link>
            <Link className="link" href={`/${locale}/enquire`}>
              {dict.nav.enquire}
            </Link>
          </div>
        </div>
        <div className="bottom caption">
          <span>
            © {new Date().getFullYear()} {f.rights} · {f.licence} {site.legalNote}
          </span>
          <span style={{ display: "flex", gap: 20 }}>
            <Link className="link" href={`/${locale}/questions`}>
              {dict.nav.questions}
            </Link>
            <Link className="link" href={`/${locale}/privacy`}>
              {f.privacy}
            </Link>
          </span>
        </div>
      </div>
    </footer>
  );
}
