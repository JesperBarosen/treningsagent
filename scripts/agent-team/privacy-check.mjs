// Checks text before it goes into the public repo.
//   node scripts/agent-team/privacy-check.mjs [--source .dream/input/digest.md] file1 file2 ...
// Exit 1 when a file holds a personal path, an email, a secret-like string, a transcript
// file name, or 12 or more words copied word for word from the source (the transcript digest).
import fs from "node:fs";
import { parseArgs } from "./lib.mjs";

const PATTERNS = [
  ["personal path", /(?:[A-Za-z]:)?[\\/]+Users[\\/]+\w+|\/home\/\w+|\b[A-Za-z]--Users-\w+|%(?:5C|2F)Users%(?:5C|2F)\w+/],
  ["email address", /[\w.+-]+@[\w-]+\.[\w.-]+/],
  ["secret-like string", /\bsk-[A-Za-z0-9_-]{16,}|\beyJ[A-Za-z0-9_-]{20,}|\b(api[_-]?key|secret|token|password)\s*[:=]\s*["']?[A-Za-z0-9_\-./+]{12,}/i],
  ["access key", /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bsb_secret_[\w-]{10,}|\bsbp_[a-f0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY|\bpostgres(?:ql)?:\/\/[^\s:@/]+:[^\s@]+@/],
  ["transcript file", /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl|\.claude[\\/]projects[\\/][A-Za-z]--/],
];
const SHINGLE = 12;

const words = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

// A Set of every 12-word window in the source, for a fast copy test.
export function shingles(source) {
  const w = words(source);
  const set = new Set();
  for (let i = 0; i + SHINGLE <= w.length; i++) set.add(w.slice(i, i + SHINGLE).join(" "));
  return set;
}

// Characters that nobody sees, but that would split an address or a word (quietRefs adds one, too).
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

// What is wrong with a text: the kind, and for a pattern only the start of what was found. The answer
// goes into the dream's report, and the report is committed.
export function checkText(raw, sourceShingles = null) {
  const text = raw.replace(INVISIBLE, "");
  const findings = [];
  for (const [name, re] of PATTERNS) {
    const m = re.exec(text);
    if (m) findings.push(`${name}: "${m[0].slice(0, 4)}…"`);
  }
  if (sourceShingles?.size) {
    const w = words(text);
    for (let i = 0; i + SHINGLE <= w.length; i++) {
      if (sourceShingles.has(w.slice(i, i + SHINGLE).join(" "))) {
        findings.push("copied from the transcript digest");
        break;
      }
    }
  }
  return findings;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.source !== undefined && !(typeof a.source === "string" && fs.existsSync(a.source))) {
    console.error("privacy-check: the --source file does not exist, so copied text cannot be found");
    process.exit(2);
  }
  const source = a.source ? shingles(fs.readFileSync(a.source, "utf8")) : null;
  let bad = 0;
  for (const file of a._) {
    const findings = checkText(fs.readFileSync(file, "utf8"), source);
    for (const f of findings) console.error(`${file}: ${f}`);
    bad += findings.length;
  }
  if (bad) process.exit(1);
  console.log(`privacy-check: ${a._.length} file(s) clean`);
}

if (import.meta.main) main();
