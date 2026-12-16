/* Genera web/assets/ib-justify.js a partir d'aquesta carpeta. Ús: node scripts/justificat/genera.mjs
   - fast-justify/  motor de fast-justify 0.0.6 (MIT), sense tocar
   - patrons-ca.txt patrons de partició del català, de hyph-utf8 (LPPL 1+), sense els que separen dues vocals
   - font.js        l'adaptació a la revista */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const d = dirname(fileURLToPath(import.meta.url)), out = join(d, "../../web/assets/ib-justify.js"), tmp = join(d, ".tmp.mjs");
const pats = readFileSync(join(d, "patrons-ca.txt"), "utf8").split("\n").filter(l => !l.startsWith("%")).join(" ").trim();
writeFileSync(tmp, readFileSync(join(d, "font.js"), "utf8").replace("__PATRONS__", JSON.stringify(pats)));
try {
  execFileSync("npx", ["--yes", "esbuild@0.25.0", tmp, "--bundle", "--minify", "--format=iife", "--target=es2020", "--charset=utf8", "--legal-comments=inline", "--outfile=" + out], { stdio: "inherit" });
} finally { rmSync(tmp, { force: true }); }
const lic = "/* Inspired by Magazine: text justificat en català. Fitxer generat; s'edita a scripts/justificat/ (node scripts/justificat/genera.mjs).\n" +
"   Motor: fast-justify 0.0.6, (c) Aiden Bai, (c) Kit Langton, llicència MIT (scripts/justificat/fast-justify/LICENSE).\n" +
"   Patrons de partició derivats de hyph-ca.tex 1.11, (c) 1991-2003 Gonçal Badenes i Francina Turon, LPPL 1+. */\n";
writeFileSync(out, lic + readFileSync(out, "utf8"));
