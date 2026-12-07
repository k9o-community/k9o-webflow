import { describe, expect, test } from "bun:test";
import { manifest } from "../manifest.ts";

// Every listing carries documentation_url, the extension's public repository.
describe("listing documentation_url", () => {
  test("is https://github.com/k9o-community/k9o-<slug>/docs/", () => {
    const listing = (manifest as { listing?: { documentation_url?: string } }).listing;
    expect(listing?.documentation_url).toBe(`https://github.com/k9o-community/k9o-${manifest.slug}/docs/`);
  });
});
