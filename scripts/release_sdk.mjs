import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = join(root, "sdk/node");
const destination = join(root, "frontend/public/downloads");
mkdirSync(destination, { recursive: true });
copyFileSync(
  join(root, "docs/grok-bot-upgrade.md"),
  join(destination, "grok-bot-upgrade.txt"),
);
for (const filename of ["fetch_x_article.py", "restore_x_article.py"])
  copyFileSync(join(root, "scripts", filename), join(destination, filename));
execFileSync("npm", ["run", "build"], { cwd: directory, stdio: "inherit" });
const [packed] = JSON.parse(
  execFileSync(
    "npm",
    ["pack", "--json", "--ignore-scripts", "--pack-destination", destination],
    { cwd: directory, encoding: "utf8" },
  ),
);
if (
  packed.files.some(
    ({ path }) =>
      !path.startsWith("dist/") &&
      !["package.json", "README.md"].includes(path),
  )
)
  throw new Error("Unexpected file in SDK package");
const data = readFileSync(join(destination, packed.filename));
chmodSync(join(destination, packed.filename), 0o644);
const origin = process.env.DATACENTER_APP_URL || "https://datacenter.lxwkm.com";
const url = new URL(`/downloads/${packed.filename}`, origin).href;
const result = {
  name: packed.name,
  version: packed.version,
  url,
  sha256: createHash("sha256").update(data).digest("hex"),
  integrity: packed.integrity,
  node: ">=22",
  install: `npm install ${url}`,
};
writeFileSync(
  join(destination, "sdk.json"),
  JSON.stringify(result, null, 2) + "\n",
);
console.log(JSON.stringify(result, null, 2));
