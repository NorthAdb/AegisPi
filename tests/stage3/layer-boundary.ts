import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const LAYER_INDEX: Readonly<Record<string, number>> = {
  governance: 0,
  capabilities: 1,
  runtime: 2,
  web: 3,
  cli: 3,
};

const FRONTEND_DESIGN_PACKAGES = new Set([
  "@earendil-works/design-tokens",
  "@earendil-works/elanor-fonts",
  "@earendil-works/elanor-icons-react",
  "@earendil-works/elanor-react",
]);

function* collectSourceFiles(dir: string): Iterable<string> {
  if (!existsSync(dir)) return;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) yield* collectSourceFiles(full);
    else if (ent.isFile() && /\.[cm]?[jt]sx?$/.test(ent.name)) yield full;
  }
}

function isWithinDir(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function layerOf(relFromSrc: string): number {
  const top = relFromSrc.split("/")[0];
  if (!top || !Object.hasOwn(LAYER_INDEX, top)) return -1;
  return LAYER_INDEX[top]!;
}

export function checkLayerBoundary(options?: {
  srcRoot?: string;
  webSrcRoot?: string | null;
}): { ok: boolean; violations: string[] } {
  const violations = new Set<string>();
  const srcRoot = path.resolve(options?.srcRoot ?? "src");
  const webRoot = options?.webSrcRoot === null ? null : path.resolve(options?.webSrcRoot ?? "web/src");
  const files = [
    ...collectSourceFiles(srcRoot),
    ...(webRoot ? [...collectSourceFiles(webRoot)] : []),
  ];

  for (const file of files) {
    const rel = path.relative(srcRoot, file).replaceAll(path.sep, "/");
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const frontend = webRoot !== null && isWithinDir(webRoot, file);
    const fromLayer = frontend ? 3 : layerOf(rel);

    function inspectImport(specifier: ts.Node | undefined) {
      if (!specifier || !ts.isStringLiteralLike(specifier)) return;
      const spec = specifier.text;
      const packageName = spec.split("/").slice(0, 2).join("/");
      if (spec.startsWith("@earendil-works/") && fromLayer !== 2 &&
          !(frontend && FRONTEND_DESIGN_PACKAGES.has(packageName))) {
        violations.add("pi-sdk-outside-runtime:" + rel);
      }
      if (!spec.startsWith(".")) return;
      if (!frontend && !spec.endsWith(".ts")) {
        violations.add("backend-import-without-ts-extension:" + rel);
      }
      const targetRel = path.relative(srcRoot, path.resolve(path.dirname(file), spec)).replaceAll(path.sep, "/");
      const targetLayer = layerOf(targetRel);
      if (fromLayer >= 0 && targetLayer > fromLayer) {
        violations.add("l" + (fromLayer + 1) + "-upward-import:" + rel);
      }
      if (fromLayer === 3 && targetLayer === 1) {
        violations.add("l4-bypass-runtime-import-capabilities:" + rel);
      }
    }

    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        inspectImport(node.moduleSpecifier);
      } else if (ts.isExternalModuleReference(node)) {
        inspectImport(node.expression);
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        inspectImport(node.argument.literal);
      } else if (ts.isCallExpression(node) && (
        node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require")
      )) {
        inspectImport(node.arguments[0]);
      }
      ts.forEachChild(node, visit);
    }

    visit(source);
  }

  return { ok: violations.size === 0, violations: [...violations].sort() };
}
