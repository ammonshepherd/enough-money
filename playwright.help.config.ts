import { defineConfig, devices } from "@playwright/test";

// Takes Manage → Getting Started's pictures (npm run help:screenshots): the
// app built with the in-memory store (no database), at iPhone size, signed
// in as a new user whose install overlay has not been seen. The pictures
// land in help-screenshots/out/ and scripts/landing-images.ts turns them
// into public/help/*.webp.
export default defineConfig({
  testDir: "./help-screenshots",
  workers: 1,
  projects: [
    {
      // "mobile": the e2e helpers it uses act as on a phone.
      name: "mobile-help",
      use: {
        ...devices["iPhone 13"],
        baseURL: "http://localhost:4175/app/",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
      },
    },
  ],
  webServer: {
    command:
      "VITE_DATA_STORE=memory vite build --outDir dist-help/app && vite preview --outDir dist-help/app --port 4175 --strictPort",
    url: "http://localhost:4175/app/",
    reuseExistingServer: !process.env.CI,
  },
});
