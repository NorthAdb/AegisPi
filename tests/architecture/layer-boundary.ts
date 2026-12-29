import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const LAYER_INDEX: Readonly<Record<string, number>> = {
  governance: 0,
  capabilities: 1,
  runtime: 2,
  web: 3,
  cli: 3,
};

// Pin the reviewed public entry points, including the only Chord subpath in use.
const RUNTIME_PI_IMPORTS = new Set([
  "@earendil-works/chord/context",
  "@earendil-works/pi-ai",
  "@earendil-works/pi-ai/api/openai-completions",
  "@earendil-works/pi-ai/providers/all",
  "@earendil-works/pi-ai/utils/estimate",
  "@earendil-works/pi-codemode",
  "@earendil-works/pi-codemode/discovery",
  "@earendil-works/pi-durable",
  "@earendil-works/pi-durable/codemode",
  "@earendil-works/pi-durable/images/fit",
  "@earendil-works/pi-durable/storage/sqlite/node",
  "@earendil-works/pi-durable/tool-search",
  "@earendil-works/pi-durable/tools",
  "@earendil-works/pi-mcp",
  "@earendil-works/pi-telemetry",
]);

const FRONTEND_DESIGN_PACKAGES = new Set([
  "@earendil-works/design-tokens",
  "@earendil-works/elanor-fonts",
  "@earendil-works/elanor-icons-react",
  "@earendil-works/elanor-react",
]);

function collectRootFiles(root: string, label: "src" | "web/src", violations: Set<string>): string[] {
  let rootStat;
  try {
    rootStat = statSync(root);
  } catch {
    violations.add(`missing-source-root:${label}`);
    return [];
  }
  if (!rootStat.isDirectory()) {
    violations.add(`invalid-source-root:${label}`);
    return [];
  }
  const files: string[] = [];
  function walk(dir: string): void {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      const rel = path.relative(root, dir).replaceAll(path.sep, "/");
      violations.add(`unreadable-source-dir:${label}${rel ? "/" + rel : ""}`);
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && /\.[cm]?[jt]sx?$/.test(ent.name)) files.push(full);
    }
  }
  walk(root);
  if (files.length === 0) violations.add(`empty-source-root:${label}`);
  return files;
}

function isWithinDir(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function topDirOf(relFromSrc: string): string | null {
  const top = relFromSrc.split("/")[0];
  if (!top || !Object.hasOwn(LAYER_INDEX, top)) return null;
  return top;
}

function layerOf(relFromSrc: string): number {
  const top = topDirOf(relFromSrc);
  return top === null ? -1 : LAYER_INDEX[top]!;
}

export function checkLayerBoundary(options?: {
  srcRoot?: string;
  webSrcRoot?: string | null;
}): { ok: boolean; violations: string[] } {
  const violations = new Set<string>();
  const srcRoot = path.resolve(options?.srcRoot ?? "src");
  const webRoot = options?.webSrcRoot === null ? null : path.resolve(options?.webSrcRoot ?? "web/src");
  const srcFiles = collectRootFiles(srcRoot, "src", violations);
  const webFiles = webRoot === null ? [] : collectRootFiles(webRoot, "web/src", violations);
  const files = [...srcFiles, ...webFiles];

  for (const file of files) {
    const rel = path.relative(srcRoot, file).replaceAll(path.sep, "/");
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const frontend = webRoot !== null && isWithinDir(webRoot, file);
    const fromTop = frontend ? null : topDirOf(rel);
    const fromLayer = frontend ? 3 : layerOf(rel);

    function inspectImport(specifier: ts.Node | undefined) {
      if (!specifier || !ts.isStringLiteralLike(specifier)) return;
      const spec = specifier.text;
      const packageName = spec.split("/").slice(0, 2).join("/");
      if (spec.startsWith("@earendil-works/") && fromLayer !== 2 &&
          !(frontend && FRONTEND_DESIGN_PACKAGES.has(packageName))) {
        violations.add("pi-sdk-outside-runtime:" + rel);
      }
      // ADR-0027/0029 reserve direct execution for the guarded command adapter.
      const foregroundExec = rel === "runtime/foreground/exec.ts" && spec === "@earendil-works/pi-durable/env/node";
      if (fromLayer === 2 && spec.startsWith("@earendil-works/") && !RUNTIME_PI_IMPORTS.has(spec) && !foregroundExec) {
        violations.add("unreviewed-pi-import:" + rel);
      }
      if (!spec.startsWith(".")) return;
      if (!frontend && !spec.endsWith(".ts")) {
        violations.add("backend-import-without-ts-extension:" + rel);
      }
      const targetAbs = path.resolve(path.dirname(file), spec);
      const targetIsFrontend = webRoot !== null && isWithinDir(webRoot, targetAbs);
      const targetRel = path.relative(srcRoot, targetAbs).replaceAll(path.sep, "/");
      const targetTop = targetIsFrontend ? null : topDirOf(targetRel);
      const targetLayer = targetIsFrontend ? 3 : layerOf(targetRel);
      if (fromLayer >= 0 && targetLayer > fromLayer) {
        violations.add("l" + (fromLayer + 1) + "-upward-import:" + rel);
      }
      if (fromLayer === 3 && targetLayer === 1) {
        violations.add("l4-bypass-runtime-import-capabilities:" + rel);
      }
      if ((frontend || fromTop === "web") && targetTop === "cli") {
        violations.add("l4-entry-cross-import-web-cli:" + rel);
      }
      if (fromTop === "cli" && (targetTop === "web" || targetIsFrontend)) {
        violations.add("l4-entry-cross-import-cli-web:" + rel);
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
