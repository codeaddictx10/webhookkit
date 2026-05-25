import ora from "ora";
import { loadEngineFromConfig } from "../utils/runtime.js";

export async function runWorker(options: { config?: string }): Promise<void> {
  const spinner = ora("Starting webhook workers...").start();
  const { engine } = await loadEngineFromConfig(process.cwd(), options.config);
  await engine.startWorker();
  spinner.succeed("Workers started.");
}
