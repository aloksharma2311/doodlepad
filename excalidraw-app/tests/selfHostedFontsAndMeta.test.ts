import fs from "fs";
import path from "path";
// @ts-ignore ejs has no bundled type declarations in this repo
import ejs from "ejs";
import { describe, it, expect } from "vitest";
import { woff2BrowserPlugin } from "../../scripts/woff2/woff2-vite-plugins";

describe("self-hosted fonts plugin and index.html metadata", () => {
  const indexHtmlPath = path.resolve(__dirname, "../index.html");
  const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");

  it("injects own-origin EXCALIDRAW_ASSET_PATH and /fonts/ preloads with zero CDN hosts", () => {
    const plugin = woff2BrowserPlugin() as any;
    plugin.config({}, { command: "build" });

    const transformedHtml: string = plugin.transform(
      indexHtml,
      "excalidraw-app/index.html",
    );

    expect(transformedHtml).toContain('window.EXCALIDRAW_ASSET_PATH = "/";');
    expect(transformedHtml).not.toContain("digitaloceanspaces.com");
    expect(transformedHtml).not.toContain("esm.sh");

    const preloadHrefs = [
      ...transformedHtml.matchAll(/rel="preload"\s+href="([^"]+)"/g),
    ].map((m) => m[1]);
    expect(preloadHrefs).toHaveLength(3);
    for (const href of preloadHrefs) {
      expect(href.startsWith("/fonts/")).toBe(true);
    }

    const transformedCss: string = plugin.transform(
      "",
      "/packages/excalidraw/fonts/fonts.css",
    );
    expect(transformedCss).not.toContain("digitaloceanspaces.com");
    expect(transformedCss).toContain("/Assistant-Regular.woff2");
    expect(transformedCss).toContain("/Assistant-Medium.woff2");
    expect(transformedCss).toContain("/Assistant-SemiBold.woff2");
    expect(transformedCss).toContain("/Assistant-Bold.woff2");
  });

  it("renders relative OG image and no canonical/og:url when VITE_APP_URL is empty", () => {
    const rendered = ejs.render(indexHtml, {
      PROD: true,
      VITE_APP_URL: "",
    });
    expect(rendered).toContain('name="image" content="/og-image.png"');
    expect(rendered).toContain('property="og:image" content="/og-image.png"');
    expect(rendered).toContain(
      'property="twitter:image" content="/og-image.png"',
    );
    expect(rendered).not.toContain('rel="canonical"');
    expect(rendered).not.toContain('property="og:url"');
  });

  it("renders absolute https URLs for image, og:image, twitter:image, og:url, and canonical when VITE_APP_URL is set", () => {
    const rendered = ejs.render(indexHtml, {
      PROD: true,
      VITE_APP_URL: "https://doodlepad-fake.example.com",
    });
    expect(rendered).toContain(
      'name="image" content="https://doodlepad-fake.example.com/og-image.png"',
    );
    expect(rendered).toContain(
      'property="og:image" content="https://doodlepad-fake.example.com/og-image.png"',
    );
    expect(rendered).toContain(
      'property="twitter:image" content="https://doodlepad-fake.example.com/og-image.png"',
    );
    expect(rendered).toContain(
      'rel="canonical" href="https://doodlepad-fake.example.com"',
    );
    expect(rendered).toContain(
      'property="og:url" content="https://doodlepad-fake.example.com"',
    );
  });
});
