import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type PackageManager = "pnpm" | "npm" | "yarn" | "bun";
export type SupportedFramework = "express" | "nestjs";
export type SupportedStorage = "prisma" | "mongoose" | "memory";

const SUPPORTED_SOURCE_EXTENSIONS = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"] as const;

type PackageJson = Record<string, any>;

function readPackageJson(cwd: string): PackageJson | null {
  const packageJsonPath = path.join(cwd, "package.json");
  if (!existsSync(packageJsonPath)) {
    return null;
  }

  try {
    return JSON.parse(readFileSync(packageJsonPath, "utf8")) as PackageJson;
  } catch {
    return null;
  }
}

export function packageHasDependency(cwd: string, dependencyName: string): boolean {
  const packageJson = readPackageJson(cwd);
  if (!packageJson) {
    return false;
  }

  return Boolean(
    packageJson.dependencies?.[dependencyName] ||
      packageJson.devDependencies?.[dependencyName] ||
      packageJson.peerDependencies?.[dependencyName] ||
      packageJson.optionalDependencies?.[dependencyName],
  );
}

export function detectPackageManager(cwd = process.cwd()): PackageManager {
  if (existsSync(path.join(cwd, "pnpm-lock.yaml"))) {
    return "pnpm";
  }

  if (existsSync(path.join(cwd, "package-lock.json"))) {
    return "npm";
  }

  if (existsSync(path.join(cwd, "yarn.lock"))) {
    return "yarn";
  }

  if (existsSync(path.join(cwd, "bun.lockb")) || existsSync(path.join(cwd, "bun.lock"))) {
    return "bun";
  }

  return "pnpm";
}

export function detectFramework(cwd = process.cwd()): SupportedFramework | null {
  if (packageHasDependency(cwd, "@nestjs/core") || packageHasDependency(cwd, "@nestjs/common")) {
    return "nestjs";
  }

  if (packageHasDependency(cwd, "express")) {
    return "express";
  }

  return null;
}

export function detectStorage(cwd = process.cwd()): SupportedStorage | null {
  if (packageHasDependency(cwd, "@prisma/client") || existsSync(path.join(cwd, "prisma", "schema.prisma"))) {
    return "prisma";
  }

  if (packageHasDependency(cwd, "mongoose")) {
    return "mongoose";
  }

  return null;
}

export function detectTypeScript(cwd = process.cwd()): boolean {
  return existsSync(path.join(cwd, "tsconfig.json"));
}

export function detectSrcDir(cwd = process.cwd()): string {
  return existsSync(path.join(cwd, "src")) ? "src" : ".";
}

function toImportSpecifier(fromDir: string, targetPath: string): string {
  const extension = path.extname(targetPath);
  const runtimePath = extension ? `${targetPath.slice(0, -extension.length)}.js` : targetPath;
  let specifier = path.relative(fromDir, runtimePath).replace(/\\/g, "/");
  if (!specifier.startsWith(".")) {
    specifier = `./${specifier}`;
  }

  return specifier;
}

export function detectPrismaClientImportPath(cwd = process.cwd(), srcDir = detectSrcDir(cwd)): string | null {
  const sourceRoot = srcDir === "." ? "" : `${srcDir}/`;
  const candidateBases = [
    `${sourceRoot}lib/prisma`,
    `${sourceRoot}db/prisma`,
    `${sourceRoot}prisma`,
    "lib/prisma",
    "db/prisma",
    "prisma",
  ];

  const integrationDir = path.join(cwd, srcDir, "webhookkit");

  for (const base of candidateBases) {
    for (const extension of SUPPORTED_SOURCE_EXTENSIONS) {
      const candidate = path.join(cwd, `${base}${extension}`);
      if (existsSync(candidate)) {
        return toImportSpecifier(integrationDir, candidate);
      }
    }

    for (const extension of SUPPORTED_SOURCE_EXTENSIONS) {
      const candidate = path.join(cwd, base, `index${extension}`);
      if (existsSync(candidate)) {
        return toImportSpecifier(integrationDir, candidate);
      }
    }
  }

  return null;
}

export function detectProject(cwd = process.cwd()): {
  framework: SupportedFramework | null;
  storage: SupportedStorage | null;
  packageManager: PackageManager;
  typescript: boolean;
  srcDir: string;
} {
  return {
    framework: detectFramework(cwd),
    storage: detectStorage(cwd),
    packageManager: detectPackageManager(cwd),
    typescript: detectTypeScript(cwd),
    srcDir: detectSrcDir(cwd),
  };
}
