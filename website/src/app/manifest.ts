import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "COME · Private food and wine experiences in Porto",
    short_name: "COME",
    start_url: "/",
    display: "browser",
    background_color: "#f6f2ec",
    theme_color: "#f6f2ec",
    icons: [
      { src: "/icon.png", sizes: "512x512", type: "image/png" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
