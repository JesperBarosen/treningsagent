// Did a Python check fail only because Windows (Smart App Control) blocked a file? Used by runChecks in pr.mjs.
// Every failure is looked at alone: one that has another cause is a real failure, and what can't be read counts as one.
import fs from "node:fs";

// Error 4551, as Python prints it in English and in Norwegian, or with its number.
const BLOCK = /An Application Control policy has blocked this file|En programkontrollpolicy har blokkert denne filen|\[WinError 4551\]/;
const LOAD = /^(?:ImportError|OSError|PermissionError)\b/;

const plain = (s) => s.replace(/&#10;/g, "\n").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attribute = (tag, key) => plain(new RegExp("\\s" + key + '="([^"]*)"').exec(tag)?.[1] ?? "");
const many = (n, word) => n + " " + word + (n === 1 ? "" : "s");

// pytest prints the exception on lines with "E" in front. The last block is what the test died of.
function diedOfBlock(text) {
  const lines = text.split(/\r?\n/);
  const end = lines.findLastIndex((l) => /^E\s/.test(l));
  let start = end;
  while (start > 0 && /^E\s/.test(lines[start - 1])) start--;
  const said = lines.slice(Math.max(start, 0), end + 1).map((l) => l.replace(/^E\s+/, ""));
  return said.length > 0 && LOAD.test(said[0]) && BLOCK.test(said.join("\n"));
}

// pytest's JUnit report: { real: [names], files: [test files that can't start], tests: [single tests] }.
// null when it does not hold each failure that pytest counted.
export function readReport(xml) {
  const suite = /<testsuite\s[^>]*>/.exec(xml)?.[0] ?? "";
  const total = Number(attribute(suite, "errors") || NaN) + Number(attribute(suite, "failures") || NaN);
  const out = { real: [], files: [], tests: [] };
  let seen = 0;
  for (const [, head, body] of xml.matchAll(/<testcase(\s[^>]*[^/>])>([\s\S]*?)<\/testcase>/g)) {
    const file = (attribute(head, "classname") || attribute(head, "name")).replaceAll(".", "/") + ".py";
    for (const [, tag, text] of body.matchAll(/<(?:failure|error)(\s[^>]*)>([\s\S]*?)<\/(?:failure|error)>/g)) {
      seen++;
      const whole = attribute(tag, "message") === "collection failure";
      const name = whole ? file : file + "::" + attribute(head, "name");
      if (!diedOfBlock(plain(text))) out.real.push(name);
      else (whole ? out.files : out.tests).push(name);
    }
  }
  return total > 0 && seen === total ? out : null;
}

// A program that never started: nothing is printed before the traceback, and the block is what ended it.
export function neverStarted(output) {
  const text = output.replaceAll("\r", "").trim();
  if (!text.startsWith("Traceback (most recent call last):")) return false;
  const last = text.split(/^Traceback \(most recent call last\):$/m).at(-1);
  const at = last.search(/^[\w.]+(?:Error|Exception|Exit|Interrupt)\b/m);
  return at >= 0 && LOAD.test(last.slice(at)) && BLOCK.test(last.slice(at));
}

// What Windows blocked in the check c, which failed: { line } for the PR, { real: [names] } when something else failed
// too, or null when it is a failure like any other. Only a check with c.jobs, the jobs on GitHub that run it, can be blocked.
export function blocked(c, status, output, report) {
  if (!c.jobs || status !== 1) return null; // another code: it was stopped, or pytest itself broke
  const why = "ot run here**, because Windows blocked a file";
  if (!c.report) return neverStarted(output) ? { line: "**n" + why + ". On GitHub: " + c.jobs + "." } : null;
  const found = fs.existsSync(report) ? readReport(fs.readFileSync(report, "utf8")) : null;
  const names = found ? [...found.files, ...found.tests] : [];
  if (!names.length) return null;
  if (found.real.length) return { real: found.real };
  const what = [found.files.length && many(found.files.length, "test file"), found.tests.length && many(found.tests.length, "single test")].filter(Boolean).join(" and ");
  const passed = /\d+ passed/.exec(output)?.[0] ?? "0 passed";
  return { line: passed + " here. **N" + why + ": " + what + ". On GitHub: " + c.jobs + ".\n  <details><summary>Not run here</summary>\n\n  " + names.join(", ") + "\n\n  </details>" };
}
