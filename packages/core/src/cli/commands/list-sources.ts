import { logger } from "../utils/logger.js";
import { loadEngineFromConfig } from "../utils/runtime.js";

export async function runListSources(options: { config?: string }): Promise<void> {
  const { engine } = await loadEngineFromConfig(process.cwd(), options.config);
  for (const source of engine.listSources()) {
    logger.info(source);
  }
}
