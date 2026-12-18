import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { SessionProvider } from "next-auth/react";
import { auth } from "@/lib/auth";
import Script from "next/script";
import { InstallPrompt } from "@/components/InstallPrompt";

// Typefaces from the COME 2026 design system, served from the app so the build
// doesn't depend on Google Fonts. Instrument Sans is OFL (fonts/OFL-InstrumentSans.txt).
// COME is the brand's own display face (caps only, no Ç/Õ/Â/Ê/Ô/€/&).
const instrumentSans = localFont({
  src: "./fonts/instrument-sans-latin-wght.woff2",
  variable: "--font-instrument",
  weight: "400 700",
  display: "swap",
});
const comeDisplay = localFont({
  src: "./fonts/come-display.woff2",
  variable: "--font-come",
  weight: "400",
  display: "swap",
});

export const metadata: Metadata = {
  title: "COME",
  description: "Porto Food Tours OS",
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192x192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: { url: "/icon-192x192.png", sizes: "192x192", type: "image/png" },
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "COME",
  },
};

export const viewport: Viewport = {
  themeColor: "#f6f2ec",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  return (
    <html lang="pt" className={`${instrumentSans.variable} ${comeDisplay.variable} h-full antialiased`}>
      <head>
        <link rel="apple-touch-icon" sizes="192x192" href="/icon-192x192.png" />
        <link rel="apple-touch-icon" sizes="512x512" href="/icon-512x512.png" />
        <meta name="mobile-web-app-capable" content="yes" />
      </head>
      <body className="min-h-full flex flex-col bg-paper text-ink font-sans">
        <SessionProvider session={session}>
          {children}
          <InstallPrompt />
        </SessionProvider>
        <Script id="register-sw" strategy="afterInteractive">{`
          if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js');
          }
          // Capture beforeinstallprompt early, before React hydrates
          window.__pwaPrompt = null;
          window.addEventListener('beforeinstallprompt', function(e) {
            e.preventDefault();
            window.__pwaPrompt = e;
            window.dispatchEvent(new Event('pwa-prompt-ready'));
          });
        `}</Script>
      </body>
    </html>
  );
}
