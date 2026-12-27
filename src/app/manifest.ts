import type { MetadataRoute } from "next";

/**
 * Lets a phone or desktop browser install the site like an app ("Add to Home Screen" / "Install").
 * It opens in its own window without browser bars. There is deliberately no offline mode: the page shows a
 * private calendar, inbox and task list, and nothing like that should be stored on the device for later.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DesGro Daily",
    short_name: "DesGro",
    description: "Your day in one place: schedule, emails to answer, and tasks, with Nila, your AI assistant, to help.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#0b0b0c",
    theme_color: "#0b0b0c",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Nila", short_name: "Nila", url: "/chat", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Setup", short_name: "Setup", url: "/setup", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
