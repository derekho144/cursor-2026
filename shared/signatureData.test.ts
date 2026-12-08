import { describe, expect, it } from "vitest";
import {
  MAX_SIGNATURE_DATA_LENGTH,
  isSafeSignatureDataUrl,
  sanitizeSignatureDataForHtml,
} from "./signatureData";

const tinyJpeg =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGfAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//Z";

describe("isSafeSignatureDataUrl", () => {
  it("accepts canvas-style JPEG/PNG data URLs", () => {
    expect(isSafeSignatureDataUrl(tinyJpeg)).toBe(true);
    expect(
      isSafeSignatureDataUrl("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
    ).toBe(true);
  });

  it("rejects remote URLs used for Chromium SSRF", () => {
    expect(isSafeSignatureDataUrl("http://169.254.169.254/latest/meta-data/")).toBe(
      false
    );
    expect(isSafeSignatureDataUrl("https://evil.example/sig.png")).toBe(false);
    expect(isSafeSignatureDataUrl("//evil.example/x")).toBe(false);
  });

  it("rejects attribute/script breakouts and SVG", () => {
    expect(
      isSafeSignatureDataUrl(`" onerror="fetch('https://evil.example/')`)
    ).toBe(false);
    expect(
      isSafeSignatureDataUrl(
        "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+"
      )
    ).toBe(false);
    expect(
      isSafeSignatureDataUrl("data:text/html;base64,PGh0bWw+PC9odG1sPg==")
    ).toBe(false);
  });

  it("rejects oversized payloads", () => {
    const huge =
      "data:image/jpeg;base64," + "A".repeat(MAX_SIGNATURE_DATA_LENGTH);
    expect(isSafeSignatureDataUrl(huge)).toBe(false);
  });
});

describe("sanitizeSignatureDataForHtml", () => {
  it("passes safe data URLs and nulls unsafe ones", () => {
    expect(sanitizeSignatureDataForHtml(tinyJpeg)).toBe(tinyJpeg);
    expect(sanitizeSignatureDataForHtml("http://169.254.169.254/")).toBeNull();
    expect(sanitizeSignatureDataForHtml(null)).toBeNull();
  });
});
