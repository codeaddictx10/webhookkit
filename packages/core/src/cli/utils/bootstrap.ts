import path from "node:path";
import ts from "typescript";
import { fileExists, readFile, writeFile } from "./generator.js";
import type { SupportedFramework } from "./detect.js";

interface BootstrapPatchOptions {
  cwd: string;
  framework: SupportedFramework;
  srcDir: string;
  ext: string;
  moduleExt: string;
  processorClass: string;
  dryRun?: boolean;
}

interface TextReplacement {
  start: number;
  end: number;
  text: string;
}

type PatchStatus = "patched" | "skipped" | "manual";

export interface BootstrapPatchResult {
  status: PatchStatus;
  message: string;
}

export async function patchBootstrap(options: BootstrapPatchOptions): Promise<BootstrapPatchResult[]> {
  if (options.framework === "express") {
    return patchExpressBootstrap(options);
  }

  return patchNestBootstrap(options);
}

async function patchExpressBootstrap(options: BootstrapPatchOptions): Promise<BootstrapPatchResult[]> {
  const entryFile = await findFirstExisting(
    options.cwd,
    buildCandidates(options.srcDir, options.ext, ["main", "index", "app", "server"]),
  );

  if (!entryFile) {
    return [
      {
        status: "manual",
        message: "manual wire Express bootstrap: no main/index/app/server entry file was detected",
      },
    ];
  }

  let source = await readFile(entryFile);
  let changed = false;
  const entryDir = path.dirname(entryFile);
  const integrationPath = path.join(options.cwd, options.srcDir, "webhookkit", `index.${options.ext}`);
  const integrationImport = `import { registerWebhookRoutes } from "${toModuleSpecifier(entryDir, integrationPath, options.moduleExt)}";`;
  const rawBodyImport = `import { captureExpressRawBody } from "@webhookkit/webhook-client-express";`;

  if (!source.includes(integrationImport)) {
    source = insertImport(source, integrationImport);
    changed = true;
  }

  const hasCaptureImport = source.includes(rawBodyImport);
  const hasCaptureUsage = source.includes("captureExpressRawBody()");

  if (!hasCaptureImport && !hasCaptureUsage) {
    source = insertImport(source, rawBodyImport);
    changed = true;
  }

  const appVariable = detectExpressAppVariable(source);

  if (!source.includes("captureExpressRawBody()")) {
    const jsonPatched = patchExpressJsonMiddleware(source, appVariable);
    if (jsonPatched !== source) {
      source = jsonPatched;
      changed = true;
    } else {
      if (appVariable) {
        source = insertAfterPattern(
          source,
          new RegExp(`\\b${appVariable}\\.use\\([^\\n]*express\\.urlencoded\\([^\\n]*\\);?`),
          `${appVariable}.use(express.json({\n  verify: captureExpressRawBody(),\n}));`,
        );

        if (!source.includes("captureExpressRawBody()")) {
          source = insertAfterPattern(
            source,
            new RegExp(`\\b(?:const|let|var)\\s+${appVariable}\\s*=\\s*express\\s*\\(\\s*\\)\\s*;?`),
            `${appVariable}.use(express.json({\n  verify: captureExpressRawBody(),\n}));`,
          );
        }

        changed = changed || source.includes("captureExpressRawBody()");
      }
    }
  }

  if (!source.includes("registerWebhookRoutes(")) {
    if (!appVariable) {
      return [
        {
          status: "manual",
          message: `manual wire Express bootstrap in ${path.relative(options.cwd, entryFile)}: could not detect the Express app variable`,
        },
      ];
    }

    const updated = insertBeforeListen(source, appVariable, `registerWebhookRoutes(${appVariable});`);
    if (updated !== source) {
      source = updated;
    } else {
      source = insertAfterPattern(
        source,
        new RegExp(`\\b(?:const|let|var)\\s+${appVariable}\\s*=\\s*express\\s*\\(\\s*\\)\\s*;?`),
        `registerWebhookRoutes(${appVariable});`,
      );
    }
    changed = true;
  }

  if (changed && !options.dryRun) {
    await writeFile(entryFile, source);
  }

  return [
    {
      status: changed ? "patched" : "skipped",
      message: `${changed ? "patched" : "skip"} ${path.relative(options.cwd, entryFile)}`,
    },
  ];
}

async function patchNestBootstrap(options: BootstrapPatchOptions): Promise<BootstrapPatchResult[]> {
  const mainFile = await findFirstExisting(options.cwd, buildCandidates(options.srcDir, options.ext, ["main"]));
  const appModuleFile = await findFirstExisting(options.cwd, buildCandidates(options.srcDir, options.ext, ["app.module"]));
  const results: BootstrapPatchResult[] = [];

  if (!mainFile) {
    results.push({
      status: "manual",
      message: "manual wire Nest bootstrap: no src/main entry file was detected",
    });
  } else {
    let source = await readFile(mainFile);
    const updated = patchNestRawBody(source);
    const changed = updated !== source;
    if (changed && !options.dryRun) {
      await writeFile(mainFile, updated);
    }

    results.push({
      status: changed ? "patched" : "skipped",
      message: `${changed ? "patched" : "skip"} ${path.relative(options.cwd, mainFile)}`,
    });
  }

  if (!appModuleFile) {
    results.push({
      status: "manual",
      message: "manual wire Nest module: no src/app.module file was detected",
    });
    return results;
  }

  let source = await readFile(appModuleFile);
  const appModuleDir = path.dirname(appModuleFile);
  const integrationPath = path.join(options.cwd, options.srcDir, "webhookkit", `index.${options.ext}`);
  const moduleClassName = `${options.processorClass}Module`;
  const moduleImport = `import { ${moduleClassName} } from "${toModuleSpecifier(appModuleDir, integrationPath, options.moduleExt)}";`;
  let changed = false;

  if (!source.includes(moduleImport)) {
    source = insertImport(source, moduleImport);
    changed = true;
  }

  const registration = `${moduleClassName}.register()`;
  if (!source.includes(registration)) {
    const patchedModule = patchNestModuleImports(source, registration);
    if (patchedModule !== source) {
      source = patchedModule;
      changed = true;
    } else {
      results.push({
        status: "manual",
        message: `manual wire Nest module in ${path.relative(options.cwd, appModuleFile)}: could not patch @Module imports`,
      });
      if (changed && !options.dryRun) {
        await writeFile(appModuleFile, source);
      }
      return results;
    }
  }

  if (changed && !options.dryRun) {
    await writeFile(appModuleFile, source);
  }

  results.push({
    status: changed ? "patched" : "skipped",
    message: `${changed ? "patched" : "skip"} ${path.relative(options.cwd, appModuleFile)}`,
  });

  return results;
}

function buildCandidates(srcDir: string, ext: string, names: string[]): string[] {
  const sourceRoot = srcDir === "." ? "" : `${srcDir}/`;
  return names.flatMap((name) => [
    `${sourceRoot}${name}.${ext}`,
    `${name}.${ext}`,
  ]);
}

async function findFirstExisting(cwd: string, candidates: string[]): Promise<string | null> {
  for (const candidate of candidates) {
    const absolute = path.join(cwd, candidate);
    if (await fileExists(absolute)) {
      return absolute;
    }
  }

  return null;
}

function toModuleSpecifier(fromDir: string, targetPath: string, moduleExt: string): string {
  const extension = path.extname(targetPath);
  const runtimePath = extension ? `${targetPath.slice(0, -extension.length)}.${moduleExt}` : targetPath;
  let specifier = path.relative(fromDir, runtimePath).replace(/\\/g, "/");
  if (!specifier.startsWith(".")) {
    specifier = `./${specifier}`;
  }

  return specifier;
}

function insertImport(source: string, statement: string): string {
  if (source.includes(statement)) {
    return source;
  }

  const matches = source.match(/^(?:import[\s\S]*?;\n)+/);
  if (matches?.[0]) {
    return `${matches[0]}${statement}\n${source.slice(matches[0].length)}`;
  }

  return `${statement}\n${source}`;
}

function detectExpressAppVariable(source: string): string | null {
  const sourceFile = parseSourceFile(source);
  let detected: string | null = null;

  walkAst(sourceFile, (node) => {
    if (detected || !ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) {
      return;
    }

    if (!ts.isCallExpression(node.initializer)) {
      return;
    }

    if (!ts.isIdentifier(node.initializer.expression) || node.initializer.expression.text !== "express") {
      return;
    }

    detected = node.name.text;
  });

  if (detected) {
    return detected;
  }

  const match = source.match(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*express\s*\(\s*\)\s*;?/);
  return match?.[1] ?? null;
}

function patchExpressJsonMiddleware(source: string, appVariable: string | null): string {
  if (source.includes("captureExpressRawBody()")) {
    return source;
  }

  if (appVariable) {
    const sourceFile = parseSourceFile(source);
    let replacement: TextReplacement | null = null;

    walkAst(sourceFile, (node) => {
      if (replacement || !ts.isExpressionStatement(node)) {
        return;
      }

      const call = unwrapExpression(node.expression);
      if (!call || !ts.isCallExpression(call) || !isAppUseJsonCall(call, appVariable)) {
        return;
      }

      const jsonCall = call.arguments[0];
      if (!jsonCall || !ts.isCallExpression(jsonCall) || jsonCall.arguments.length > 1) {
        return;
      }

      if (jsonCall.arguments.length === 0) {
        replacement = {
          start: jsonCall.getStart(sourceFile),
          end: jsonCall.getEnd(),
          text: "express.json({\n  verify: captureExpressRawBody(),\n})",
        };
        return;
      }

      const firstArg = jsonCall.arguments[0];
      if (!firstArg || !ts.isObjectLiteralExpression(firstArg)) {
        return;
      }

      if (firstArg.properties.some((property) => ts.isPropertyAssignment(property) && property.name.getText(sourceFile) === "verify")) {
        return;
      }

      const objectText = firstArg.getText(sourceFile);
      const inner = objectText.slice(1, -1).trim();
      const body = inner ? `${inner},\n  verify: captureExpressRawBody(),\n` : "\n  verify: captureExpressRawBody(),\n";
      replacement = {
        start: firstArg.getStart(sourceFile),
        end: firstArg.getEnd(),
        text: `{${body}}`,
      };
    });

    if (replacement) {
      const currentReplacement = replacement as TextReplacement;
      return `${source.slice(0, currentReplacement.start)}${currentReplacement.text}${source.slice(currentReplacement.end)}`;
    }
  }

  const exactPattern = /(\b\w+\.use\(\s*express\.json\()\s*\)(\)\s*;?)/;
  if (exactPattern.test(source)) {
    return source.replace(exactPattern, `$1{\n  verify: captureExpressRawBody(),\n}$2`);
  }

  const objectPattern = /(\b\w+\.use\(\s*express\.json\(\s*\{)([\s\S]*?)(\}\s*\)\s*\)\s*;?)/;
  if (objectPattern.test(source) && !source.includes("verify:")) {
    return source.replace(objectPattern, (_match, start, body, end) => {
      const normalizedBody = String(body).trim();
      const prefix = normalizedBody ? `\n${normalizedBody},\n` : "\n";
      return `${start}${prefix}  verify: captureExpressRawBody(),\n${end}`;
    });
  }

  return source;
}

function insertBeforeListen(source: string, appVariable: string, statement: string): string {
  const sourceFile = parseSourceFile(source);
  let listenStatement: ts.Statement | null = null;

  walkAst(sourceFile, (node) => {
    if (listenStatement || !ts.isExpressionStatement(node)) {
      return;
    }

    const call = unwrapExpression(node.expression);
    if (!call || !ts.isCallExpression(call)) {
      return;
    }

    if (!ts.isPropertyAccessExpression(call.expression)) {
      return;
    }

    if (!ts.isIdentifier(call.expression.expression) || call.expression.expression.text !== appVariable) {
      return;
    }

    if (call.expression.name.text !== "listen") {
      return;
    }

    listenStatement = node;
  });

  if (listenStatement) {
    const statementNode = listenStatement as ts.Statement;
    const start = statementNode.getFullStart();
    return `${source.slice(0, start)}${statement}\n\n${source.slice(start)}`;
  }

  const listenPattern = new RegExp(`(^\\s*${appVariable}\\.listen\\([\\s\\S]*?\\);?)`, "m");
  if (!listenPattern.test(source)) {
    return source;
  }

  return source.replace(listenPattern, `${statement}\n\n$1`);
}

function insertAfterPattern(source: string, pattern: RegExp, statement: string): string {
  const match = source.match(pattern);
  if (!match || match.index === undefined) {
    return source;
  }

  const insertAt = match.index + match[0].length;
  return `${source.slice(0, insertAt)}\n${statement}${source.slice(insertAt)}`;
}

function patchNestRawBody(source: string): string {
  if (source.includes("rawBody: true")) {
    return source;
  }

  const sourceFile = parseSourceFile(source);
  let replacement: TextReplacement | null = null;

  walkAst(sourceFile, (node) => {
    if (replacement || !ts.isCallExpression(node)) {
      return;
    }

    if (!ts.isPropertyAccessExpression(node.expression)) {
      return;
    }

    if (!ts.isIdentifier(node.expression.expression) || node.expression.expression.text !== "NestFactory") {
      return;
    }

    if (node.expression.name.text !== "create") {
      return;
    }

    if (node.arguments.length < 1) {
      return;
    }

    if (node.arguments.length === 1) {
      const appModuleArg = node.arguments[0];
      if (!appModuleArg) {
        return;
      }

      replacement = {
        start: node.getStart(sourceFile),
        end: node.getEnd(),
        text: `NestFactory.create(${appModuleArg.getText(sourceFile)}, { rawBody: true })`,
      };
      return;
    }

    const optionsArg = node.arguments[1];
    if (!optionsArg || !ts.isObjectLiteralExpression(optionsArg)) {
      return;
    }

    if (optionsArg.properties.some((property) => ts.isPropertyAssignment(property) && property.name.getText(sourceFile) === "rawBody")) {
      return;
    }

    const objectText = optionsArg.getText(sourceFile);
    const inner = objectText.slice(1, -1).trim();
    const body = inner ? `${inner},\n  rawBody: true,\n` : "\n  rawBody: true,\n";
    replacement = {
      start: optionsArg.getStart(sourceFile),
      end: optionsArg.getEnd(),
      text: `{${body}}`,
    };
  });

  if (replacement) {
    const currentReplacement = replacement as TextReplacement;
    return `${source.slice(0, currentReplacement.start)}${currentReplacement.text}${source.slice(currentReplacement.end)}`;
  }

  const createWithOptions = source.match(/NestFactory\.create\(([^,]+),\s*\{([\s\S]*?)\}\s*\)/);
  if (createWithOptions) {
    const fullMatch = createWithOptions[0];
    const appModuleExpr = createWithOptions[1] ?? "";
    const optionsBody = createWithOptions[2] ?? "";

    if (optionsBody.includes("rawBody:")) {
      return source;
    }

    return source.replace(
      fullMatch,
      `NestFactory.create(${appModuleExpr}, {\n${optionsBody.trim() ? `  ${optionsBody.trim()},\n` : ""}  rawBody: true,\n})`,
    );
  }

  return source.replace(/NestFactory\.create\(([^)]+)\)/, "NestFactory.create($1, { rawBody: true })");
}

function patchNestModuleImports(source: string, registration: string): string {
  const sourceFile = parseSourceFile(source);
  let replacement: TextReplacement | null = null;

  walkAst(sourceFile, (node) => {
    if (replacement || !ts.isDecorator(node)) {
      return;
    }

    const expression = unwrapExpression(node.expression);
    if (!expression || !ts.isCallExpression(expression) || !ts.isIdentifier(expression.expression) || expression.expression.text !== "Module") {
      return;
    }

    const arg = expression.arguments[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) {
      return;
    }

    const importsProp = arg.properties.find(
      (property) =>
        ts.isPropertyAssignment(property) &&
        property.name.getText(sourceFile) === "imports" &&
        ts.isArrayLiteralExpression(property.initializer),
    );

    if (importsProp && ts.isPropertyAssignment(importsProp) && ts.isArrayLiteralExpression(importsProp.initializer)) {
      const values = importsProp.initializer.elements.map((element) => element.getText(sourceFile));
      if (values.includes(registration)) {
        return;
      }

      const nextValues = values.length === 0 ? registration : `${values.join(", ")}, ${registration}`;
      replacement = {
        start: importsProp.initializer.getStart(sourceFile),
        end: importsProp.initializer.getEnd(),
        text: `[${nextValues}]`,
      };
      return;
    }

    const objectText = arg.getText(sourceFile);
    const inner = objectText.slice(1, -1).trim();
    const body = inner ? `${inner},\n  imports: [${registration}],\n` : `\n  imports: [${registration}],\n`;
    replacement = {
      start: arg.getStart(sourceFile),
      end: arg.getEnd(),
      text: `{${body}}`,
    };
  });

  if (replacement) {
    const currentReplacement = replacement as TextReplacement;
    return `${source.slice(0, currentReplacement.start)}${currentReplacement.text}${source.slice(currentReplacement.end)}`;
  }

  const importsPattern = /imports\s*:\s*\[([\s\S]*?)\]/m;
  if (importsPattern.test(source)) {
    return source.replace(importsPattern, (_match, body) => {
      const trimmed = String(body).trim();
      if (!trimmed) {
        return `imports: [${registration}]`;
      }

      const normalized = trimmed.endsWith(",") ? trimmed : `${trimmed},`;
      return `imports: [${normalized}\n    ${registration},\n  ]`;
    });
  }

  const modulePattern = /@Module\(\s*\{([\s\S]*?)\}\s*\)/m;
  if (!modulePattern.test(source)) {
    return source;
  }

  return source.replace(modulePattern, (_match, body) => {
    const trimmed = String(body).trim();
    const prefix = trimmed ? `\n  ${trimmed},\n` : "\n";
    return `@Module({${prefix}  imports: [${registration}],\n})`;
  });
}

function parseSourceFile(source: string): ts.SourceFile {
  return ts.createSourceFile("bootstrap.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function walkAst(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walkAst(child, visit));
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  if (ts.isParenthesizedExpression(node)) {
    return unwrapExpression(node.expression);
  }

  if (ts.isAwaitExpression(node)) {
    return unwrapExpression(node.expression);
  }

  return node;
}

function isAppUseJsonCall(call: ts.CallExpression, appVariable: string): boolean {
  if (!ts.isPropertyAccessExpression(call.expression)) {
    return false;
  }

  if (!ts.isIdentifier(call.expression.expression) || call.expression.expression.text !== appVariable) {
    return false;
  }

  if (call.expression.name.text !== "use") {
    return false;
  }

  const firstArg = call.arguments[0];
  if (!firstArg || !ts.isCallExpression(firstArg)) {
    return false;
  }

  return ts.isPropertyAccessExpression(firstArg.expression)
    && ts.isIdentifier(firstArg.expression.expression)
    && firstArg.expression.expression.text === "express"
    && firstArg.expression.name.text === "json";
}
