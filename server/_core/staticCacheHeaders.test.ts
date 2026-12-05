import { describe, expect, it } from "vitest";
import path from "node:path";

/**
 * Mirrors serveStatic setHeaders rules in vite.ts — hashed /assets/ must be
 * long-cached; HTML must never be cached so deploys pick up new hashes.
 */
function cacheControlForFile(filePath: string): string {
  const base = path.basename(filePath);
  if (base === "index.html" || base.endsWith(".html")) {
    return "no-cache, no-store, must-revalidate";
  }
  if (filePath.includes(`${path.sep}assets${path.sep}`)) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=86400";
}

describe("static asset Cache-Control", () => {
  it("marks hashed Vite assets immutable for 1 year", () => {
    expect(
      cacheControlForFile(path.join("dist", "public", "assets", "index-abc123.js"))
    ).toBe("public, max-age=31536000, immutable");
    expect(
      cacheControlForFile(path.join("dist", "public", "assets", "vendor-charts-xyz.css"))
    ).toBe("public, max-age=31536000, immutable");
  });

  it("never caches SPA shell HTML", () => {
    expect(cacheControlForFile(path.join("dist", "public", "index.html"))).toBe(
      "no-cache, no-store, must-revalidate"
    );
  });

  it("gives short cache to other public files", () => {
    expect(cacheControlForFile(path.join("dist", "public", "favicon.ico"))).toBe(
      "public, max-age=86400"
    );
  });
});
