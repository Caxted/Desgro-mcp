import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Anek, one type family drawn for all three languages of the app. The files are in the project (fonts/, open licence),
// so a build never waits for Google and a visitor's browser never calls it. Only the Latin part is fetched up front.
const latin = localFont({ src: "./fonts/anek-latin.woff2", weight: "400 800", variable: "--font-latin" });
const malayalam = localFont({
  src: "./fonts/anek-malayalam.woff2",
  weight: "400 800",
  variable: "--font-malayalam",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0964-0965, U+0D00-0D7F, U+200C-200D, U+20B9, U+25CC" }], // also the rupee sign
});
const devanagari = localFont({
  src: "./fonts/anek-devanagari.woff2",
  weight: "400 800",
  variable: "--font-devanagari",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0900-097F, U+1CD0-1CF9, U+200C-200D, U+25CC, U+A830-A839, U+A8E0-A8FF" }],
});

/** Runs before the first paint, so a dark screen doesn't flash light. */
const THEME = `try{if(localStorage.getItem("dg_theme")==="dark")document.documentElement.dataset.theme="dark"}catch{}`;

export const metadata: Metadata = {
  title: "DesGro Daily",
  description: "Your day in one place: schedule, emails to answer, and tasks, with Nila, your AI assistant, to help.",
  robots: { index: false, follow: false },
  applicationName: "DesGro Daily",
  appleWebApp: { capable: true, title: "DesGro Daily", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover", // lets the bars reach the screen edges on phones with a notch; the CSS keeps content clear of them
  themeColor: "#0e4a54",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The script below may set data-theme before React starts, hence suppressHydrationWarning.
    <html lang="en" className={`${latin.variable} ${malayalam.variable} ${devanagari.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
