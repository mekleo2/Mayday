import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const destDir = join(root, ".vercel/output/functions/__server.func/_libs");
const marker = join(destDir, "electric-sql__pglite.mjs");
if (!existsSync(marker)) process.exit(0);

const srcDir = join(root, "node_modules/@electric-sql/pglite/dist");
for (const name of ["pglite.data", "pglite.wasm", "initdb.wasm"]) {
  copyFileSync(join(srcDir, name), join(destDir, name));
}
console.log("[pglite] copied wasm assets next to the server bundle");
