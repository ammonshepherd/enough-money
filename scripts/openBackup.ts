/** Decrypts a nightly backup and checks it is one, for backup-open.ts. */
import { Decrypter } from "age-encryption";

/** The backup's JSON text. Throws, in plain words, on a wrong key or file. */
export async function openBackup(encrypted: Uint8Array, privateKey: string): Promise<string> {
  const decrypter = new Decrypter();
  try {
    decrypter.addIdentity(privateKey.trim());
  } catch {
    throw new Error("That is not a private key: it starts with AGE-SECRET-KEY-1.");
  }
  let text: string;
  try {
    text = await decrypter.decrypt(encrypted, "text");
  } catch {
    throw new Error("The file didn't open: the key is another one, or the file is damaged.");
  }
  const backup = JSON.parse(text) as { format?: unknown };
  if (backup.format !== "enough-money-backup") throw new Error("This is not a backup file.");
  return text;
}
