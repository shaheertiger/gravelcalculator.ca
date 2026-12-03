#!/usr/bin/env node
/* Submit all site URLs to IndexNow (Bing, Yandex, etc.) in one batch.
   Usage: node indexnow-submit.js                       every URL in sitemap.xml (as before)
          node indexnow-submit.js --since <sha>         pages changed since <sha> + URLs removed since <sha>
          node indexnow-submit.js --urls-file <file>    one-off list of paths/URLs (e.g. removed URLs)
          add --dry-run to list the URLs without submitting
   Notifies search engines instantly when pages are added or updated.
   Removed URLs (Dec 3, 2026, Bing Webmaster: "Notify IndexNow of dead links"): a deleted page or a new
   redirect is never in sitemap.xml, so Bing keeps recrawling it until told. --since adds every .html page
   deleted since <sha> and every new concrete redirect source in vercel.json, once production answers
   301/308/404/410 for it (never a live 200 page). */
const https = require("https");
const fs = require("fs");
const { execFileSync } = require("child_process");

const HOST = "www.gravelcalculator.ca";
const KEY = "5388d65ed7ed42d5ac6bb2b63fd1abfb";
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const SITE = `https://${HOST}`;
const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
const since = opt("--since");
const urlsFile = opt("--urls-file");

// .html file in the repo -> its URL (index.html is the folder URL).
const fileUrl = (f) => SITE + "/" + f.replace(/(^|\/)index\.html$/, "$1");

// Read every URL from sitemap.xml so this stays in sync as pages are added.
const sitemap = fs.readFileSync(__dirname + "/sitemap.xml", "utf8");
let urlList = since || urlsFile ? [] : [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);

const removed = new Set();
if (urlsFile) {
  for (const l of fs.readFileSync(urlsFile, "utf8").split("\n")) {
    const p = l.trim().replace(/^https?:\/\/[^/]+/, "");
    if (p.startsWith("/")) removed.add(SITE + p);
  }
}
if (since) {
  const git = (...a) => execFileSync("git", a, { cwd: __dirname, encoding: "utf8", maxBuffer: 64 << 20 });
  for (const l of git("diff", "--name-status", since, "HEAD").split("\n")) {
    const [st, f] = l.split("\t");
    if (!f || !f.endsWith(".html") || /^(404|google[^/]*)\.html$/.test(f)) continue;
    if (st === "D") removed.add(fileUrl(f));
    else urlList.push(fileUrl(f));
  }
  for (const l of git("diff", since, "HEAD", "--", "vercel.json").split("\n")) {
    const m = l.startsWith("+") && !l.startsWith("+++") && l.match(/"source"\s*:\s*"(\/[^"]*)"/);
    if (m && !/[:*()[\]\\$^|?{}]/.test(m[1])) removed.add(SITE + m[1]);
  }
}

(async () => {
  for (const u of removed) {
    const r = await fetch(u, { redirect: "manual" }).catch(() => ({ status: 0 }));
    if ([301, 302, 307, 308, 404, 410].includes(r.status)) urlList.push(u);
    else console.log(`Skipped removed ${u}: production answers ${r.status}`);
  }
  urlList = [...new Set(urlList)].slice(0, 10000);
  if (!urlList.length) return console.log("Nothing to submit.");
  if (dryRun) { urlList.forEach(u => console.log("  " + u)); return console.log(`${urlList.length} URLs (dry run)`); }

  const body = JSON.stringify({
    host: HOST,
    key: KEY,
    keyLocation: KEY_LOCATION,
    urlList
  });

  const req = https.request({
    hostname: "api.indexnow.org",
    path: "/indexnow",
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body) }
  }, res => {
    let data = "";
    res.on("data", c => data += c);
    res.on("end", () => console.log(`IndexNow responded ${res.statusCode}. ${data || "(200/202 = accepted)"}`));
  });
  req.on("error", e => console.error("IndexNow error:", e.message));
  req.write(body);
  req.end();
  console.log(`Submitting ${urlList.length} URLs to IndexNow…`);
})();
