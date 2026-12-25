/**
 * Makes the key pair for the nightly backups. The public key goes in the
 * nightly-backup function's secrets and only encrypts. The private key opens
 * the files; it is shown once and saved nowhere, so keep it in a password
 * manager. Losing it makes every nightly backup unreadable.
 * Run: npm run backup:key
 */
import { generateX25519Identity, identityToRecipient } from "age-encryption";

const privateKey = await generateX25519Identity();
console.log(`
Private key (save it in your password manager; never paste it into a chat):
${privateKey}

Public key (the BACKUP_PUBLIC_KEY secret in Supabase):
${await identityToRecipient(privateKey)}
`);
