"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Dictionary } from "@/content/dictionary";
import { locales, type Locale } from "@/lib/i18n";

type Props = { locale: Locale; nav: Dictionary["nav"] };

function swapLocale(pathname: string, to: Locale) {
  const parts = pathname.split("/");
  parts[1] = to;
  return parts.join("/") || `/${to}`;
}

export function Header({ locale, nav }: Props) {
  const pathname = usePathname() ?? `/${locale}`;
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const links = [
    { href: `/${locale}/experiences`, label: nav.experiences },
    { href: `/${locale}/about`, label: nav.about },
    { href: `/${locale}/questions`, label: nav.questions },
  ];
  const isCurrent = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  useEffect(() => {
    let last = window.scrollY;
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const y = window.scrollY;
        setScrolled(y > 8);
        // Step aside while reading down; return as soon as the reader scrolls up.
        if (Math.abs(y - last) > 6) setHidden(y > last && y > 320);
        last = y;
        ticking = false;
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const langSwitch = (
    <span className="lang" role="group" aria-label={nav.language}>
      {locales.map((l, i) => (
        <span key={l} style={{ display: "contents" }}>
          {i > 0 && <span aria-hidden="true">/</span>}
          <Link
            href={swapLocale(pathname, l)}
            hrefLang={l === "pt" ? "pt-PT" : "en"}
            lang={l === "pt" ? "pt-PT" : "en"}
            aria-current={l === locale ? "true" : undefined}
            className={l === locale ? undefined : "link-quiet"}
          >
            {l.toUpperCase()}
          </Link>
        </span>
      ))}
    </span>
  );

  return (
    <>
      <a className="skip" href="#main">
        {nav.skip}
      </a>
      <header className="header" data-scrolled={scrolled || undefined} data-hidden={(hidden && !open) || undefined}>
        <div className="wrap">
          <Link href={`/${locale}`} className="logo" aria-label={nav.home}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a tiny SVG, nothing to optimise */}
            <img src="/logo-ink.svg" alt="COME" width={92} height={27} />
          </Link>
          <nav className="nav" aria-label="Main">
            {links.map((l) => (
              <Link key={l.href} href={l.href} aria-current={isCurrent(l.href) ? "page" : undefined}>
                {l.label}
              </Link>
            ))}
            {langSwitch}
            <Link href={`/${locale}/enquire`} className="button">
              {nav.enquire}
            </Link>
          </nav>
          <button
            ref={toggleRef}
            type="button"
            className="menu-toggle"
            aria-expanded={open}
            aria-controls="menu-sheet"
            onClick={() => setOpen(true)}
          >
            {nav.menu}
          </button>
        </div>
      </header>
      <div
        id="menu-sheet"
        className="sheet"
        data-open={open || undefined}
        role="dialog"
        aria-modal="true"
        aria-label={nav.menu}
        inert={!open}
      >
        <div className="sheet-top">
          <Link href={`/${locale}`} className="logo" aria-label={nav.home} onClick={() => setOpen(false)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a tiny SVG, nothing to optimise */}
            <img src="/logo-ink.svg" alt="COME" width={80} height={23} />
          </Link>
          <button
            ref={closeRef}
            type="button"
            className="menu-toggle"
            style={{ display: "inline-block" }}
            onClick={() => {
              setOpen(false);
              toggleRef.current?.focus();
            }}
          >
            {nav.close}
          </button>
        </div>
        <nav aria-label="Mobile" onClick={(e) => (e.target as HTMLElement).closest("a") && setOpen(false)}>
          <Link href={`/${locale}`}>{nav.start}</Link>
          {links.map((l) => (
            <Link key={l.href} href={l.href} aria-current={isCurrent(l.href) ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
          <Link href={`/${locale}/enquire`}>{nav.enquire}</Link>
        </nav>
        <div className="sheet-foot">{langSwitch}</div>
      </div>
    </>
  );
}
