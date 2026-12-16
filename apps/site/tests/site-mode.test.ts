import { describe, expect, test } from "bun:test";
import { resolveSiteMode } from "../src/lib/site-mode";

describe("site mode", () => {
  test("defaults to smoke when PUBLIC_SITE_MODE is unset", () => {
    expect(resolveSiteMode({})).toEqual({ mode: "smoke" });
    expect(resolveSiteMode({ PUBLIC_SITE_MODE: "smoke" })).toEqual({ mode: "smoke" });
  });

  test("live requires a valid https PUBLIC_APP_URL", () => {
    expect(resolveSiteMode({ PUBLIC_SITE_MODE: "live", PUBLIC_APP_URL: "https://app.yant.example/scan" })).toEqual({
      mode: "live",
      appUrl: "https://app.yant.example/scan",
    });
    expect(() => resolveSiteMode({ PUBLIC_SITE_MODE: "live" })).toThrow("PUBLIC_APP_URL is required");
    expect(() => resolveSiteMode({ PUBLIC_SITE_MODE: "live", PUBLIC_APP_URL: "not a url" })).toThrow("valid URL");
    expect(() => resolveSiteMode({ PUBLIC_SITE_MODE: "live", PUBLIC_APP_URL: "http://app.yant.example" })).toThrow(
      "https",
    );
    expect(resolveSiteMode({ PUBLIC_SITE_MODE: "live", PUBLIC_APP_URL: "http://localhost:4321/scan" })).toEqual({
      mode: "live",
      appUrl: "http://localhost:4321/scan",
    });
  });

  test("unknown mode fails the build", () => {
    expect(() => resolveSiteMode({ PUBLIC_SITE_MODE: "simulated" })).toThrow("live or smoke");
  });
});
