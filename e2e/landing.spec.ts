import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// vite preview serves only the app, so these check the landing page's built
// files (what Cloudflare serves at https://enoughmoney.app/).
const landing = () => readFileSync("dist-e2e/index.html", "utf8");

test("the landing page keeps to the Content Security Policy", () => {
  const html = landing();
  // Only external scripts and the one stylesheet: inline code would be blocked.
  expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/);
  expect(html).not.toMatch(/<style[\s>]/);
  expect(html).not.toMatch(/\sstyle="/);
  // Everything it loads comes from this site.
  expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
  // The old-link redirect still runs first.
  expect(html.indexOf("<script")).toBe(html.indexOf('<script src="/legacy-redirect.js">'));
});

test("every picture and link on the landing page points at a built file or a section", () => {
  const html = landing();
  const images = [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]!);
  expect(images.length).toBeGreaterThan(10);
  for (const src of images) expect(existsSync(`dist-e2e${src}`), src).toBe(true);
  // Every picture says what it shows, apart from the decorative logo.
  const alts = [...html.matchAll(/<img[^>]*\salt="([^"]*)"/g)].map((m) => m[1]!);
  expect(alts.filter((alt) => alt === "")).toHaveLength(1);
  for (const id of [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]!)) {
    expect(html, `#${id}`).toContain(`id="${id}"`);
  }
});

test("the landing page's own section links are not sent to the app", () => {
  // legacy-redirect.js forwards old app links (/#budget) but must leave these.
  const redirect = readFileSync("dist-e2e/legacy-redirect.js", "utf8");
  for (const id of [...landing().matchAll(/href="#([^"]+)"/g)].map((m) => m[1]!)) {
    expect(redirect, `#${id}`).toContain(`"#${id}"`);
  }
});

test("the guide keeps to the policy, shows built pictures and lists every topic", () => {
  const html = readFileSync("dist-e2e/getting-started.html", "utf8");
  expect(html).not.toMatch(/<script/);
  expect(html).not.toMatch(/<style[\s>]/);
  expect(html).not.toMatch(/\sstyle="/);
  expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
  const images = [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]!);
  expect(images.length).toBeGreaterThan(20);
  for (const src of images) expect(existsSync(`dist-e2e${src}`), src).toBe(true);
  // The contents list and the topics match, in the same order.
  const contents = html.slice(
    html.indexOf('class="guide-contents"'),
    html.indexOf("</nav>", html.indexOf('class="guide-contents"')),
  );
  const links = [...contents.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]!);
  const topics = [...html.matchAll(/<article[^>]*\sid="([^"]+)"/g)].map((m) => m[1]!);
  expect(topics.length).toBeGreaterThan(15);
  expect(links).toEqual(topics);
  // People choose their own theme colour, so the guide never names purple.
  expect(html).not.toMatch(/purple/i);
});
