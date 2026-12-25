// @vitest-environment node
// DESIGN.md, "Type": Figtree is loaded from 300 to 700, and the app uses 300 for
// large numbers and titles, 400, 500 and 600. Nothing is heavier.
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

it("no file under app/, components/ or lib/ is heavier than 600 (use font-semibold)", () => {
  const found = ["app", "components", "lib"]
    .flatMap((dir) => files(join(root, dir)))
    .flatMap((file) =>
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .flatMap((line, i) => (/font-(bold|extrabold|black)/.test(line) ? [`${file.slice(root.length + 1)}:${i + 1}`] : [])),
    );
  expect(found, "use font-semibold").toEqual([]);
});
