import ora from "ora";
import { loadEngineFromConfig } from "../utils/runtime.js";

export async function runPrune(options: { config?: string; source?: string; days?: string }): Promise<void> {
  const days = Number(options.days ?? "30");
  const olderThan = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const spinner = ora("Pruning stored webhook calls...").start();
  const { engine } = await loadEngineFromConfig(process.cwd(), options.config);
  const removed = await engine.prune({
    source: options.source,
    olderThan,
  });
  spinner.succeed(`Pruned ${removed} webhook call(s).`);
}
