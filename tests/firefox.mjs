// End-to-end tests for the Firefox package, in the real Firefox.
// usage: node tests/firefox.mjs            (needs Firefox installed and `npm install`)
// It builds dist/firefox-test/ (the Firefox package plus tests/firefox/ as an extra page), starts
// Firefox with a temporary profile through web-ext, and the tests run inside the extension.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "dist/firefox-test");
const PORT = 8947;
const FIREFOX = process.env.FIREFOX || "/Applications/Firefox.app/Contents/MacOS/firefox";
const HOSTS = ["blockme.test", "fine.test", "later.test", "vid.test", "random.test", "allowed.test", "passy.test", "news.test", "example.test"];

// 1. the Firefox package, plus the test page and a background line that opens it
execFileSync("python3", ["-c", `import sys, pathlib; sys.path.insert(0, "tools"); import package_firefox as p; p.build(pathlib.Path(${JSON.stringify(OUT)}))`], { cwd: ROOT });
fs.cpSync(path.join(ROOT, "tests/firefox"), path.join(OUT, "test"), { recursive: true });
const manifestFile = path.join(OUT, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
manifest.background.scripts.push("test/boot.js");
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

// 2. a local web server that plays every website, and receives the results
let failed = null, firefox;
const finish = (code) => { firefox?.kill("SIGINT"); server.close(); setTimeout(() => process.exit(code), 1500); };
const server = http.createServer((req, res) => {
  if (req.url === "/log") {
    let body = ""; req.on("data", (d) => (body += d));
    req.on("end", () => {
      res.writeHead(200, { "access-control-allow-origin": "*" }); res.end();
      const r = JSON.parse(body);
      if (r.done) {
        for (const e of r.errors) console.log(`ERROR in the test page: ${e}`);
        failed = r.failed + r.errors.length;
        console.log(`\n${failed ? "FAILED" : "all passed"} (${r.failed} failed)`);
        finish(failed ? 1 : 0);
      } else console.log(r.pass ? `PASS  ${r.name}  (${r.ms} ms)` : `FAIL  ${r.name}\n      ${r.error}`);
    });
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  // /spa: a page that changes its own address without loading anything, like YouTube does
  const spa = req.url === "/spa" ? `<script>setTimeout(() => history.pushState({}, "", "/shorts/from-spa"), 700)</script>` : "";
  res.end(`<title>OK ${req.headers.host}</title><h1>real page</h1>${spa}`);
}).listen(PORT, "127.0.0.1");

// 3. Firefox, headless, with a throwaway profile
firefox = spawn(path.join(ROOT, "node_modules/.bin/web-ext"), ["run", "--source-dir", OUT, "--firefox", FIREFOX, "--no-reload", "--no-input",
  "--pref", `network.dns.localDomains=${HOSTS.join(",")}`], { cwd: ROOT, env: { ...process.env, MOZ_HEADLESS: "1" }, stdio: ["ignore", "pipe", "pipe"] });
let out = ""; firefox.stdout.on("data", (d) => (out += d)); firefox.stderr.on("data", (d) => (out += d));
firefox.on("exit", (code) => { if (failed === null) { console.log(`Firefox stopped before the tests finished (code ${code})\n${out.slice(-800)}`); process.exit(2); } });
setTimeout(() => { if (failed === null) { console.log(`timed out\n${out.slice(-800)}`); failed = 1; finish(2); } }, 180000);
