import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const keysDir = resolve(__dirname, "..", "keys");
const privPath = resolve(keysDir, "license-private.pem");
const pubPath = resolve(keysDir, "license-public.pem");

if (existsSync(privPath) && !process.argv.includes("--force")) {
  console.error(
    `Private key already exists at ${privPath}. Pass --force to overwrite.`
  );
  process.exit(1);
}

mkdirSync(keysDir, { recursive: true });

const { publicKey, privateKey } = generateKeyPairSync("ed25519");

const privPem = privateKey.export({ type: "pkcs8", format: "pem" });
const pubPem = publicKey.export({ type: "spki", format: "pem" });

// Extract raw 32-byte Ed25519 public key from SPKI DER (last 32 bytes)
const spkiDer = publicKey.export({ type: "spki", format: "der" });
const rawPubKey = spkiDer.subarray(spkiDer.length - 32);
const rawPubKeyB64 = rawPubKey.toString("base64");

writeFileSync(privPath, privPem, { mode: 0o600 });
writeFileSync(pubPath, pubPem, { mode: 0o644 });

console.log("Generated Ed25519 license keypair:");
console.log(`  Private key (KEEP SECRET, never commit): ${privPath}`);
console.log(`  Public key PEM: ${pubPath}`);
console.log("");
console.log("Paste this 32-byte base64 public key into app/src-tauri/src/license.rs:");
console.log(`  ${rawPubKeyB64}`);
