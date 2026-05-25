import ora from "ora";
import { loadEngineFromConfig } from "../utils/runtime.js";

export async function runReplay(options: { config?: string; source?: string; id: string }): Promise<void> {
  const spinner = ora(`Replaying ${options.id}...`).start();
  const { engine } = await loadEngineFromConfig(process.cwd(), options.config);
  const call = await engine.replay({
    id: options.id,
    source: options.source,
  });
  spinner.succeed(`Replayed ${call.id}.`);
}
