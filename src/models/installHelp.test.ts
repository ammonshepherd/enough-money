import { describe, expect, it } from "vitest";
import { installHelp, isAppleMobile, type InstallContext } from "./installHelp";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

const base: InstallContext = {
  standalone: false,
  canPrompt: false,
  userAgent: ANDROID,
  maxTouchPoints: 5,
};

describe("installHelp", () => {
  it("says installed when running from the home screen, even with an offer", () => {
    expect(installHelp({ ...base, standalone: true, canPrompt: true })).toBe("installed");
  });

  it("offers the browser's install when it has one", () => {
    expect(installHelp({ ...base, canPrompt: true })).toBe("prompt");
  });

  it("gives Safari's steps on an iPhone or iPad", () => {
    expect(installHelp({ ...base, userAgent: IPHONE })).toBe("ios");
    expect(installHelp({ ...base, userAgent: IPAD_DESKTOP })).toBe("ios");
  });

  it("gives both phones' steps anywhere else", () => {
    expect(installHelp(base)).toBe("other");
    expect(installHelp({ ...base, userAgent: IPAD_DESKTOP, maxTouchPoints: 0 })).toBe("other");
  });
});

describe("isAppleMobile", () => {
  it("tells a Mac from an iPad by touch", () => {
    expect(isAppleMobile(IPAD_DESKTOP, 0)).toBe(false);
    expect(isAppleMobile(IPAD_DESKTOP, 5)).toBe(true);
    expect(isAppleMobile(IPHONE, 5)).toBe(true);
    expect(isAppleMobile(ANDROID, 5)).toBe(false);
  });
});
