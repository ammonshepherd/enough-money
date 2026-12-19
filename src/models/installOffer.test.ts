import { describe, expect, it } from "vitest";
import {
  installOffer,
  installOfferKey,
  loadInstallOfferSeen,
  saveInstallOfferSeen,
} from "./installOffer";
import type { KeyValueStorage } from "./collapsedGroups";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const COMPUTER =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

function memoryStorage(): KeyValueStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

describe("installOffer", () => {
  it("offers the browser's Install wherever there is one, computers too", () => {
    expect(installOffer("prompt", COMPUTER)).toBe("prompt");
    expect(installOffer("prompt", ANDROID)).toBe("prompt");
  });

  it("links to the steps on an iPhone, or on Android with no offer", () => {
    expect(installOffer("ios", ANDROID)).toBe("steps");
    expect(installOffer("other", ANDROID)).toBe("steps");
  });

  it("offers nothing once installed, or on a computer with no offer", () => {
    expect(installOffer("installed", ANDROID)).toBeNull();
    expect(installOffer("other", COMPUTER)).toBeNull();
  });
});

describe("install offer seen", () => {
  it("is unseen until saved, then seen", () => {
    const storage = memoryStorage();
    expect(loadInstallOfferSeen(storage)).toBe(false);
    saveInstallOfferSeen(storage);
    expect(storage.values.get(installOfferKey)).toBe("1");
    expect(loadInstallOfferSeen(storage)).toBe(true);
  });

  it("counts as unseen when storage fails or is missing", () => {
    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadInstallOfferSeen(broken)).toBe(false);
    expect(() => saveInstallOfferSeen(broken)).not.toThrow();
    expect(loadInstallOfferSeen(null)).toBe(false);
  });
});
