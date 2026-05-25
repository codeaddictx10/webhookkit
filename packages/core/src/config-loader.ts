import { access, readFile } from "node:fs/promises";
import { constants as fsConstants, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { WebhookConfig } from "./types.js";

const DEFAULT_CONFIG_NAMES = [
  "webhookkit.config.ts",
  "webhookkit.config.cts",
  "webhookkit.config.mjs",
  "webhookkit.config.js",
  "webhookkit.config.cjs",
  "webhookkit.config.json",
  "webhook.config.ts",
  "webhook.config.cts",
  "webhook.config.mjs",
  "webhook.config.js",
  "webhook.config.cjs",
  "webhook.config.json",
] as const;

const DEFAULT_ENV_FILES = [".env", ".env.local", ".env.development", ".env.development.local"] as const;

const loadedEnvCwds = new Set<string>();
const localRequire = createRequire(import.meta.url);

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function resolveWebhookConfigPath(cwd: string, explicitPath?: string): Promise<string> {
  if (explicitPath) {
    const absolute = path.resolve(cwd, explicitPath);
    if (!(await fileExists(absolute))) {
      throw new Error(`Config file was not found at ${absolute}.`);
    }

    return absolute;
  }

  for (const candidate of DEFAULT_CONFIG_NAMES) {
    const absolute = path.join(cwd, candidate);
    if (await fileExists(absolute)) {
      return absolute;
    }
  }

  throw new Error(
    "No webhook config file was found. Create webhookkit.config.js, webhookkit.config.mjs, webhookkit.config.cjs, webhookkit.config.json, or the legacy webhook.config.* variant.",
  );
}

export async function loadWebhookConfig(cwd: string, explicitPath?: string): Promise<{ config: WebhookConfig; path: string }> {
  const configPath = await resolveWebhookConfigPath(cwd, explicitPath);
  loadProjectEnv(cwd);

  if (configPath.endsWith(".json")) {
    const raw = await readFile(configPath, "utf8");
    return {
      config: JSON.parse(raw) as WebhookConfig,
      path: configPath,
    };
  }

  const imported = await loadProjectModule<Record<string, unknown>>(configPath, cwd);
  const config = (imported.default ?? imported.config) as WebhookConfig | undefined;

  if (!config || !Array.isArray(config.sources)) {
    throw new Error(`Config file ${configPath} does not export a valid webhook config.`);
  }

  return {
    config,
    path: configPath,
  };
}

async function loadProjectModule<T = Record<string, unknown>>(modulePath: string, cwd = process.cwd()): Promise<T> {
  const extension = path.extname(modulePath);

  if (extension === ".ts" || extension === ".cts") {
    return loadCommonJsModule<T>(modulePath, cwd);
  }

  if (extension === ".cjs") {
    return loadCommonJsModule<T>(modulePath, cwd);
  }

  try {
    const moduleUrl = pathToFileURL(modulePath).href;
    return (await import(moduleUrl)) as T;
  } catch {
    return loadCommonJsModule<T>(modulePath, cwd);
  }
}

function loadCommonJsModule<T = Record<string, unknown>>(modulePath: string, cwd = process.cwd()): T {
  const projectRequire = getProjectRequire(cwd);
  const restoreTypeScriptHook =
    modulePath.endsWith(".ts") || modulePath.endsWith(".cts") ? registerTypeScriptHook(projectRequire) : null;

  try {
    return projectRequire(modulePath) as T;
  } finally {
    restoreTypeScriptHook?.();
  }
}

function getProjectRequire(cwd = process.cwd()): NodeRequire {
  const packageJsonPath = path.join(cwd, "package.json");
  const basePath = existsSync(packageJsonPath) ? packageJsonPath : path.join(cwd, "index.js");
  return createRequire(basePath);
}

function registerTypeScriptHook(projectRequire: NodeRequire): (() => void) | null {
  const extensions = projectRequire.extensions as Record<string, any>;
  if (extensions[".ts"]) {
    return null;
  }

  let ts: typeof import("typescript");

  try {
    ts = projectRequire("typescript") as typeof import("typescript");
  } catch {
    ts = localRequire("typescript") as typeof import("typescript");
  }

  const previous = new Map<string, any>();
  const handledExtensions = [".ts", ".cts"];

  for (const extension of handledExtensions) {
    previous.set(extension, extensions[extension]);
    extensions[extension] = (mod: { _compile(code: string, filename: string): void }, filename: string) => {
      const source = readFileSync(filename, "utf8");
      const output = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          moduleResolution: ts.ModuleResolutionKind.NodeJs,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
        fileName: filename,
      });

      mod._compile(output.outputText, filename);
    };
  }

  return () => {
    for (const [extension, handler] of previous.entries()) {
      if (handler) {
        extensions[extension] = handler;
      } else {
        delete extensions[extension];
      }
    }
  };
}

function loadProjectEnv(cwd: string): void {
  if (loadedEnvCwds.has(cwd)) {
    return;
  }

  for (const envFile of DEFAULT_ENV_FILES) {
    const envPath = path.join(cwd, envFile);
    if (!existsSync(envPath)) {
      continue;
    }

    applyEnvFile(readFileSync(envPath, "utf8"));
  }

  loadedEnvCwds.add(cwd);
}

function applyEnvFile(source: string): void {
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const assignment = line.startsWith("export ") ? line.slice("export ".length) : line;
    const separatorIndex = assignment.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = assignment.slice(0, separatorIndex).trim();
    if (!key || process.env[key] !== undefined) {
      continue;
    }

    let value = assignment.slice(separatorIndex + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }

    process.env[key] = value
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t");
  }
}
