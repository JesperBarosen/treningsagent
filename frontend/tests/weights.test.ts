// @vitest-environment node
// DESIGN.md, "Type": the font loads 400, 500, 700 and 800 only, so a 600 would
// be faked or fall to 700 depending on the browser. Nothing sets font-semibold.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const root = join(__dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

it("no file under app/, components/ or lib/ uses font-semibold (use font-bold)", () => {
  const found = ["app", "components", "lib"]
    .flatMap((dir) => files(join(root, dir)))
    .flatMap((file) =>
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .flatMap((line, i) => (/font-semibold/.test(line) ? [`${file.slice(root.length + 1)}:${i + 1}`] : [])),
    );
  expect(found, "font-semibold is not in the font; use font-bold").toEqual([]);
});
