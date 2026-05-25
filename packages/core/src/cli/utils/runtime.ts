import { createWebhookEngine } from "../../engine.js";
import { loadWebhookConfig } from "../../config-loader.js";

export async function loadEngineFromConfig(cwd: string, configPath?: string) {
  const loaded = await loadWebhookConfig(cwd, configPath);
  return {
    engine: createWebhookEngine(loaded.config),
    configPath: loaded.path,
  };
}
