import { Command } from "commander";
import { runDoctor } from "./commands/doctor.js";
import { runInit } from "./commands/init.js";
import { runListSources } from "./commands/list-sources.js";
import { runPrune } from "./commands/prune.js";
import { runReplay } from "./commands/replay.js";
import { runWorker } from "./commands/worker.js";

export function createProgram(): Command {
  const program = new Command();

  program
    .name("webhook")
    .description("webhookkit CLI")
    .version("0.1.0");

  program
    .command("init")
    .description("Set up webhookkit in your project")
    .option("-f, --framework <framework>", "Framework to scaffold: express or nestjs")
    .option("-s, --source <source>", "Webhook source name")
    .option("--storage <storage>", "Storage driver to scaffold: prisma, mongoose, or memory")
    .option("--prisma-client-import <path>", "Import path to your Prisma client instance")
    .option("--install", "Install packages after generation")
    .option("--no-install", "Skip package installation")
    .option("--no-patch", "Skip best-effort bootstrap patching")
    .option("--force", "Overwrite generated files")
    .option("--dry-run", "Show what would be generated")
    .action(runInit);

  program
    .command("doctor")
    .description("Inspect the current project and report detected webhook setup context")
    .action(runDoctor);

  program
    .command("list-sources")
    .description("List configured webhook sources")
    .option("-c, --config <path>", "Path to the webhook config file")
    .action(runListSources);

  program
    .command("worker")
    .description("Start any configured queue-backed workers")
    .option("-c, --config <path>", "Path to the webhook config file")
    .action(runWorker);

  program
    .command("prune")
    .description("Prune old stored webhook calls")
    .option("-c, --config <path>", "Path to the webhook config file")
    .option("-s, --source <source>", "Restrict pruning to one source")
    .option("--days <days>", "Prune records older than this many days", "30")
    .action(runPrune);

  program
    .command("replay")
    .description("Replay a stored webhook call by id")
    .requiredOption("--id <id>", "Stored webhook id")
    .option("-c, --config <path>", "Path to the webhook config file")
    .option("-s, --source <source>", "Restrict replay lookup to one source")
    .action(runReplay);

  return program;
}
