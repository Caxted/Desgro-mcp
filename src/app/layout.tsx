import type { Metadata, Viewport } from "next";
import "./globals.css";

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
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f5f2" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0c" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
