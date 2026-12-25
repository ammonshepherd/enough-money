/**
 * Opens a nightly backup downloaded from R2: asks for the private key and
 * writes the household's backup JSON to .backups/ (ignored by git), ready for
 * Manage → Restore from Backup in an empty budget. The name starts with
 * "opened-", so `npm run backup` never counts or deletes it.
 * Run: npm run backup:open <file.json.age>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { openBackup } from "./openBackup.ts";

const file = process.argv[2];
if (!file) {
  console.error("Say which file to open: npm run backup:open <file.json.age>");
  process.exit(1);
}
const encrypted = readFileSync(file);

// The key is not shown while it is typed or pasted.
process.stdout.write("Private key: ");
const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
const prompt = createInterface({ input: process.stdin, output: silent, terminal: true });
const privateKey = await prompt.question("");
prompt.close();
console.log();

try {
  const json = await openBackup(encrypted, privateKey);
  const dir = join(import.meta.dirname, "..", ".backups");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `opened-${basename(file).replace(/\.age$/, "")}`);
  writeFileSync(path, json, { mode: 0o600 });
  console.log(`Opened: ${path}\nDelete it once you have restored it: it is not encrypted.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
