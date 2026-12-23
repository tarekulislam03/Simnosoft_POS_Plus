import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const val = argv[i + 1];
      if (!val || val.startsWith("--")) {
        args[key] = "true";
      } else {
        args[key] = val;
        i++;
      }
    }
  }
  return args;
}

function toBase64Url(bufOrStr) {
  return Buffer.from(bufOrStr)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

const args = parseArgs(process.argv.slice(2));

if (args.help || !args.machine || !args.shop || !args.expires) {
  console.log(`Usage:
  node scripts/issue-license.mjs \\
    --machine "<MACHINE_ID>" \\
    --shop "Rofik Paints Store" \\
    --features "billing,inventory,sales,customers,staff,settings" \\
    --expires "2027-12-31" \\
    [--key "keys/license-private.pem"]
`);
  process.exit(args.help ? 0 : 1);
}

if (!/^\d{4}-\d{2}-\d{2}$/.test(args.expires)) {
  console.error("Error: --expires must be in YYYY-MM-DD format.");
  process.exit(1);
}

const features = (
  args.features || "billing,inventory,sales,customers,staff,settings"
)
  .split(",")
  .map((f) => f.trim())
  .filter(Boolean);

const keyPath = resolve(
  process.cwd(),
  args.key || resolve(__dirname, "..", "keys", "license-private.pem")
);

const privateKeyPem = readFileSync(keyPath, "utf8");
const privateKey = createPrivateKey(privateKeyPem);

const payload = {
  machine: args.machine.trim(),
  shop: args.shop.trim(),
  features,
  expires: args.expires,
};

const payloadB64 = toBase64Url(JSON.stringify(payload));
const signature = sign(null, Buffer.from(payloadB64, "utf8"), privateKey);
const sigB64 = toBase64Url(signature);

console.log(`${payloadB64}.${sigB64}`);
