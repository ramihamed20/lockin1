import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const forbidden = /^(?:\.git|\.svn|\.env(?:\..*)?|\.npmrc|\.netrc|dockerfile|compose\.ya?ml|.*\.(?:map|bak|orig|sql|key|pem|p12|pfx|sqlite3?)(?:\.(?:gz|br))?|.*~)$/i;
const inlineMap = /(?:\/\/|\/\*)[#@]\s*sourceMappingURL\s*=\s*data:/;
const privateKey = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;

export function checkPublicBuild(root) {
  if (!lstatSync(root).isDirectory()) throw new Error("Invalid public directory");
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (forbidden.test(entry.name) || (!entry.isFile() && !entry.isDirectory())) {
      throw new Error("Restricted file in public build");
    }
    if (entry.isDirectory()) checkPublicBuild(path);
    else if (/\.(?:[cm]?js|css|html|json|txt|svg|webmanifest)$/i.test(entry.name)) {
      const source = readFileSync(path, "utf8");
      if (inlineMap.test(source) || privateKey.test(source)) {
        throw new Error("Embedded source map or private key in public build");
      }
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) checkPublicBuild("dist");
