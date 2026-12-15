#!/usr/bin/env node
/**
 * Inspect emails captured by EMAIL_MODE=mock (local development only).
 *
 *   npm run mail:outbox                 list captured emails (newest first)
 *   npm run mail:outbox -- --show 1     print email #1 from the list
 *   npm run mail:outbox -- --clear      delete all captured emails
 *
 * Each email is stored as .json (metadata + text), .txt and .html in
 * EMAIL_MOCK_DIR (default .mail-outbox/). Open the .html file in a browser to
 * see the formatted email.
 */
import { readdirSync, readFileSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { resolveMockDir } from "../server/lib/mailer.mjs";
import { readEnv } from "../server/lib/env.mjs";

const dir = resolveMockDir(readEnv());
const args = process.argv.slice(2);

if (!existsSync(dir)) {
  console.log(`No captured emails yet (${dir} does not exist).`);
  process.exit(0);
}

const files = readdirSync(dir).filter((f) => /_mock_[0-9a-f-]+\.json$/.test(f)).sort().reverse();

if (args.includes("--clear")) {
  let n = 0;
  for (const f of readdirSync(dir)) {
    if (/_mock_[0-9a-f-]+\.(json|txt|html)$/.test(f)) {
      rmSync(path.join(dir, f));
      n += 1;
    }
  }
  console.log(`Deleted ${n} file(s) from ${dir}.`);
  process.exit(0);
}

const showIdx = args.indexOf("--show");
if (showIdx !== -1) {
  const n = Number(args[showIdx + 1]);
  const f = files[n - 1];
  if (!f) {
    console.error(`No email #${args[showIdx + 1]} (there are ${files.length}).`);
    process.exit(1);
  }
  const m = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
  console.log(`${m.note}\n\nType:    ${m.email_type}\nFrom:    ${m.from}\nTo:      ${m.to.join(", ")}\nSubject: ${m.subject}\nAt:      ${m.created_at}\nHTML:    ${path.join(dir, f.replace(/\.json$/, ".html"))}\n\n${m.text}`);
  process.exit(0);
}

console.log(`${files.length} captured email(s) in ${dir} (NOT delivered):\n`);
files.forEach((f, i) => {
  const m = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
  console.log(`${String(i + 1).padStart(3)}. ${m.created_at.replace("T", " ").slice(0, 19)}  ${String(m.email_type || "").padEnd(19)} → ${m.to.join(", ")}\n     ${m.subject}`);
});
console.log("\nShow one: npm run mail:outbox -- --show <number>");
