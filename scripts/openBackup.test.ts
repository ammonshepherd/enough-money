import { Encrypter, generateX25519Identity, identityToRecipient } from "age-encryption";
import { describe, expect, it } from "vitest";
import { openBackup } from "./openBackup";

const BACKUP = JSON.stringify({ format: "enough-money-backup", version: 1 });

async function encryptFor(privateKey: string, text: string) {
  const encrypter = new Encrypter();
  encrypter.addRecipient(await identityToRecipient(privateKey));
  return encrypter.encrypt(text);
}

describe("openBackup", () => {
  it("opens a file with its own key, spaces around it or not", async () => {
    const key = await generateX25519Identity();
    const file = await encryptFor(key, BACKUP);
    expect(await openBackup(file, ` ${key}\n`)).toBe(BACKUP);
  });

  it("says so when the key is another one or not a key", async () => {
    const file = await encryptFor(await generateX25519Identity(), BACKUP);
    await expect(openBackup(file, await generateX25519Identity())).rejects.toThrow(/didn't open/);
    await expect(openBackup(file, "hello")).rejects.toThrow(/not a private key/);
  });

  it("refuses a file that is not a backup", async () => {
    const key = await generateX25519Identity();
    await expect(openBackup(await encryptFor(key, "{}"), key)).rejects.toThrow(/not a backup/);
  });
});
