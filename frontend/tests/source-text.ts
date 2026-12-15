// The app's own source as a syntax tree, for tests on what it shows: the text
// in strings and JSX, without comments, class names or imports.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const root = join(__dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

export function parse(name: string, text: string): ts.SourceFile {
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

export const sources = ["app", "components", "lib"]
  .flatMap((dir) => files(join(root, dir)))
  .map((path) => ({ file: path.slice(root.length + 1).replaceAll("\\", "/"), text: readFileSync(path, "utf8") }))
  .map(({ file, text }) => ({ file, text, tree: parse(file, text) }));

export function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

export const lineOf = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;

/** Every piece of text in the file: strings, templates' literal parts and JSX text. */
export function texts(tree: ts.SourceFile): { text: string; node: ts.Node }[] {
  const out: { text: string; node: ts.Node }[] = [];
  walk(tree, (n) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) || ts.isJsxText(n)) {
      if (!inClassNameOrImport(n)) out.push({ text: n.text, node: n });
    }
  });
  return out;
}

function inClassNameOrImport(node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if (ts.isImportDeclaration(n)) return true;
    if (ts.isJsxAttribute(n)) return /className$/i.test(n.name.getText());
    if (ts.isJsxElement(n) || ts.isBlock(n)) return false;
  }
  return false;
}

/** Every opening tag whose name matches, e.g. /^h[1-3]$/. */
export function tags(tree: ts.SourceFile, name: RegExp): (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[] {
  const out: (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[] = [];
  walk(tree, (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && name.test(n.tagName.getText())) out.push(n);
  });
  return out;
}

/** An attribute's source, quotes or braces included; "" when it isn't set. */
export function attribute(tag: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string): string {
  const found = tag.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
  return found && ts.isJsxAttribute(found) ? (found.initializer?.getText() ?? "") : "";
}
