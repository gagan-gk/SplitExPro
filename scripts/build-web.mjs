// Copies the website files into ./www so Capacitor can pack them into the Android app
import { rmSync, mkdirSync, cpSync, existsSync } from "node:fs";
const out = "www";
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of ["index.html", "admin.html", "manifest.webmanifest", "sw.js", "css", "js", "icons"]) {
  if (existsSync(f)) cpSync(f, `${out}/${f}`, { recursive: true });
}
console.log("Web files copied to ./www");
