import path from "node:path";
import prompts from "prompts";
import ora from "ora";
import { fileExists, generateFile } from "../utils/generator.js";
import {
  detectPrismaClientImportPath,
  packageHasDependency,
  detectProject,
  type SupportedFramework,
  type SupportedStorage,
} from "../utils/detect.js";
import { patchBootstrap } from "../utils/bootstrap.js";
import { getTemplatesDir } from "../utils/template-path.js";
import { installPackages } from "../utils/installer.js";
import { logger } from "../utils/logger.js";

const TEMPLATES_DIR = getTemplatesDir();

export interface InitCommandOptions {
  framework?: string;
  source?: string;
  storage?: string;
  prismaClientImport?: string;
  install?: boolean;
  patch?: boolean;
  force?: boolean;
  dryRun?: boolean;
}

export function toPascalCase(value: string): string {
  return value
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function toImportSpecifier(fromDir: string, targetPath: string, moduleExt: string): string {
  const extension = path.extname(targetPath);
  const runtimePath = extension ? `${targetPath.slice(0, -extension.length)}.${moduleExt}` : targetPath;
  let specifier = path.relative(fromDir, runtimePath).replace(/\\/g, "/");
  if (!specifier.startsWith(".")) {
    specifier = `./${specifier}`;
  }

  return specifier;
}

async function resolveAnswers(options: InitCommandOptions, cwd: string): Promise<{
  framework: SupportedFramework;
  source: string;
  storage: SupportedStorage;
  prismaClientImport?: string;
  install: boolean;
}> {
  const detection = detectProject(cwd);
  const detectedPrismaClientImportPath = detectPrismaClientImportPath(cwd, detection.srcDir);

  if (options.framework && options.source && options.storage && typeof options.install === "boolean") {
    return {
      framework: options.framework as SupportedFramework,
      source: options.source,
      storage: options.storage as SupportedStorage,
      prismaClientImport: options.prismaClientImport,
      install: options.install,
    };
  }

  const answer = await prompts(
    [
      {
        type: options.framework ? null : "select",
        name: "framework",
        message: "Which framework are you using?",
        choices: [
          { title: "Express", value: "express" },
          { title: "NestJS", value: "nestjs" },
        ],
        initial: detection.framework === "nestjs" ? 1 : 0,
      },
      {
        type: options.source ? null : "text",
        name: "source",
        message: "What is the webhook source name?",
        initial: "default",
      },
      {
        type: options.storage ? null : "select",
        name: "storage",
        message: "Which storage should the scaffold target?",
        choices: [
          { title: "Prisma", value: "prisma" },
          { title: "Mongoose", value: "mongoose" },
          { title: "In-memory placeholder", value: "memory" },
        ],
        initial: detection.storage === "prisma" ? 0 : detection.storage === "mongoose" ? 1 : 2,
      },
      {
        type: typeof options.install === "boolean" ? null : "confirm",
        name: "install",
        message: "Install the required packages now?",
        initial: true,
      },
      {
        type: (_previous, values) =>
          (options.prismaClientImport || values.storage === "prisma" || options.storage === "prisma") ? "text" : null,
        name: "prismaClientImport",
        message: "Import path to your Prisma client instance (relative to src/webhookkit)",
        initial: detectedPrismaClientImportPath ?? "../lib/prisma",
        validate: (value: string) => {
          if (!value || !value.trim()) {
            return "Prisma client import path is required";
          }

          return true;
        },
      },
    ],
    {
      onCancel: () => {
        logger.error("Setup cancelled.");
        process.exit(1);
      },
    },
  );

  const framework = (options.framework ?? answer.framework ?? detection.framework ?? "express") as SupportedFramework;
  const source = String(options.source ?? answer.source ?? "default").trim();
  const storage = (options.storage ?? answer.storage ?? detection.storage ?? "memory") as SupportedStorage;
  const prismaClientImport = (options.prismaClientImport ?? answer.prismaClientImport ?? detectedPrismaClientImportPath ?? "../lib/prisma").trim();
  const install = Boolean(options.install ?? answer.install ?? false);

  if (framework !== "express" && framework !== "nestjs") {
    throw new Error(`Unsupported framework: ${framework}`);
  }

  if (storage !== "prisma" && storage !== "mongoose" && storage !== "memory") {
    throw new Error(`Unsupported storage: ${storage}`);
  }

  return {
    framework,
    source,
    storage,
    prismaClientImport: storage === "prisma" ? prismaClientImport : undefined,
    install,
  };
}

function buildTemplateData(
  cwd: string,
  framework: SupportedFramework,
  source: string,
  storage: SupportedStorage,
  prismaClientImport?: string,
) {
  const detection = detectProject(cwd);
  const ext = detection.typescript ? "ts" : "js";
  const moduleExt = "js";
  const srcDir = detection.srcDir;
  const integrationDir = path.join(cwd, srcDir, "webhookkit");
  const sourceClass = `${toPascalCase(source)}Webhook`;
  const processorClass = `${toPascalCase(source)}WebhookProcessor`;
  const sourceEnvKey = `${source.replace(/[^a-zA-Z0-9]+/g, "_").toUpperCase()}_WEBHOOK_SECRET`;
  const configPath = path.join(cwd, `webhookkit.config.${ext}`);

  return {
    ext,
    moduleExt,
    framework,
    source,
    storage,
    srcDir,
    sourceRootDir: srcDir === "." ? "" : `${srcDir}/`,
    integrationDir,
    sourceClass,
    processorClass,
    sourceEnvKey,
    configImportPath: toImportSpecifier(integrationDir, configPath, moduleExt),
    usesPrisma: storage === "prisma",
    usesMongoose: storage === "mongoose",
    prismaClientImport,
    storagePackageInstall:
      storage === "prisma"
        ? " @webhookkit/webhook-client-prisma"
        : storage === "mongoose"
          ? " @webhookkit/webhook-client-mongoose mongoose"
          : "",
    packageManager: detection.packageManager,
  };
}

async function createFileFromTemplate(
  templatePath: string,
  outputPath: string,
  data: Record<string, unknown>,
  options: { dryRun?: boolean; force?: boolean },
): Promise<"created" | "skipped"> {
  if (!options.force && (await fileExists(outputPath))) {
    return "skipped";
  }

  if (options.dryRun) {
    return "created";
  }

  await generateFile(templatePath, outputPath, data);
  return "created";
}

export async function runInit(options: InitCommandOptions): Promise<void> {
  const cwd = process.cwd();
  const answers = await resolveAnswers(options, cwd);
  const data = buildTemplateData(cwd, answers.framework, answers.source, answers.storage, answers.prismaClientImport);

  logger.blank();
  logger.title("Webhookkit setup");
  logger.blank();

  if (answers.install && !options.dryRun) {
    const spinner = ora("Installing packages...").start();
    const detection = detectProject(cwd);
    const packages = [
      "@webhookkit/webhook-client",
      `@webhookkit/webhook-client-${answers.framework}`,
    ];

    if (answers.storage === "prisma") {
      packages.push("@webhookkit/webhook-client-prisma");
    } else if (answers.storage === "mongoose") {
      packages.push("@webhookkit/webhook-client-mongoose");
      if (!packageHasDependency(cwd, "mongoose")) {
        packages.push("mongoose");
      }
    }

    try {
      await installPackages(packages, detection.packageManager, cwd);
      spinner.succeed(`Installed ${packages.join(", ")}`);
    } catch (error) {
      spinner.fail("Failed to install packages");
      throw error;
    }
  }

  const ext = data.ext as string;
  const srcDir = data.srcDir as string;
  const integrationDir = data.integrationDir as string;
  const outputs =
    answers.framework === "express"
      ? [
          {
            template: path.join(TEMPLATES_DIR, "config.hbs"),
            output: path.join(cwd, `webhookkit.config.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "common", "processor.hbs"),
            output: path.join(integrationDir, "processors", `${answers.source}.processor.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "express", "index.hbs"),
            output: path.join(integrationDir, `index.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "express", "register-routes.hbs"),
            output: path.join(integrationDir, `register-routes.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "common", "env.hbs"),
            output: path.join(cwd, ".env.webhook.example"),
          },
          {
            template: path.join(TEMPLATES_DIR, "express", "README.hbs"),
            output: path.join(integrationDir, "README.md"),
          },
        ]
      : [
          {
            template: path.join(TEMPLATES_DIR, "config.hbs"),
            output: path.join(cwd, `webhookkit.config.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "common", "processor.hbs"),
            output: path.join(integrationDir, "processors", `${answers.source}.processor.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "nestjs", "index.hbs"),
            output: path.join(integrationDir, `index.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "nestjs", "controller.hbs"),
            output: path.join(integrationDir, `webhook.controller.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "nestjs", "module.hbs"),
            output: path.join(integrationDir, `webhook.module.${ext}`),
          },
          {
            template: path.join(TEMPLATES_DIR, "common", "env.hbs"),
            output: path.join(cwd, ".env.webhook.example"),
          },
          {
            template: path.join(TEMPLATES_DIR, "nestjs", "README.hbs"),
            output: path.join(integrationDir, "README.md"),
          },
        ];

  if (answers.storage === "prisma") {
    outputs.push(
      {
        template: path.join(TEMPLATES_DIR, "persistence", "prisma", "schema.prisma.hbs"),
        output: path.join(cwd, "prisma", "webhookkit.schema.prisma"),
      },
      {
        template: path.join(TEMPLATES_DIR, "persistence", "README.hbs"),
        output: path.join(integrationDir, "persistence", "README.md"),
      },
    );
  }

  if (answers.storage === "mongoose") {
    outputs.push(
      {
        template: path.join(TEMPLATES_DIR, "persistence", "mongoose", "webhook-call.model.hbs"),
        output: path.join(integrationDir, "persistence", `webhook-call.model.${ext}`),
      },
      {
        template: path.join(TEMPLATES_DIR, "persistence", "README.hbs"),
        output: path.join(integrationDir, "persistence", "README.md"),
      },
    );
  }

  const summary: string[] = [];
  for (const item of outputs) {
    const status = await createFileFromTemplate(item.template, item.output, data, options);
    summary.push(`${status === "created" ? "create" : "skip"} ${path.relative(cwd, item.output)}`);
  }

  const shouldPatchBootstrap = options.patch ?? true;
  if (shouldPatchBootstrap) {
    const bootstrapResults = await patchBootstrap({
      cwd,
      framework: answers.framework,
      srcDir: data.srcDir as string,
      ext: data.ext as string,
      moduleExt: data.moduleExt as string,
      processorClass: data.sourceClass as string,
      dryRun: options.dryRun,
    });

    for (const result of bootstrapResults) {
      summary.push(result.message);
    }
  }

  logger.blank();
  logger.title(`Scaffold summary (${answers.framework})`);
  for (const line of summary) {
    logger.step(line);
  }

  logger.blank();
  logger.info("Next steps:");
  logger.step(`1. Review generated files in ${path.join(srcDir, "webhookkit")}`);
  logger.step(`2. Register the generated ${answers.framework} integration in your app bootstrap`);
  if (answers.storage === "prisma") {
    logger.step("3. Merge prisma/webhookkit.schema.prisma into your Prisma schema before running migrations");
  }
  if (answers.storage === "mongoose") {
    logger.step("3. Ensure your app connects to MongoDB before the webhook routes or controllers start handling requests");
  }
}
