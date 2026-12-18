import type { Metadata, Viewport } from "next";
import "@fontsource-variable/public-sans";
import "./globals.css";
import "./public-ui.css";
import { ServiceWorker } from "@/components/ServiceWorker";
import { BRAND, BRAND_TITLE, HOME_TITLE } from "@/lib/brand";

/**
 * Fonts are self-hosted and never fetched from a CDN at runtime: a booth on
 * church wifi or a counter PC on a locked-down network cannot wait on one.
 *
 *  - Public Sans (Latin, Vietnamese, Latin-ext) is bundled from
 *    @fontsource-variable/public-sans, imported above.
 *  - Pretendard Variable (Hangul) is served from /fonts/pretendard as a
 *    dynamic subset: the browser downloads only the unicode ranges a page
 *    actually uses, so a Korean screen pays for a few hundred kilobytes, not
 *    the whole face.
 */
export const metadata: Metadata = {
  metadataBase: new URL("https://asad-what.vercel.app"),
  title: BRAND_TITLE,
  description: BRAND.description,
  applicationName: BRAND.shortName,
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: HOME_TITLE,
    description: BRAND.description,
    url: "/",
    siteName: BRAND.name,
    locale: "ko_KR",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: HOME_TITLE,
    description: BRAND.description,
  },
  appleWebApp: {
    capable: true,
    title: BRAND.shortName,
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  formatDetection: { telephone: false, date: false, address: false, email: false },
};

export const viewport: Viewport = {
  // The console is a fixed-viewport application. Pinch-zoom on a live console
  // loses the interpreter their layout mid-sentence, and the font-scale
  // control does the job properly instead.
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: BRAND.primaryColor,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* eslint-disable-next-line @next/next/no-css-tags -- a static,
            same-origin font stylesheet; it must not be bundled because its
            92 unicode-range files are fetched only when a glyph needs them. */}
        <link rel="stylesheet" href="/fonts/pretendard/pretendardvariable-dynamic-subset.css" />
      </head>
      <body className="min-h-[100dvh] antialiased">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
