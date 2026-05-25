import { logger } from "../utils/logger.js";
import { detectProject } from "../utils/detect.js";

export async function runDoctor(): Promise<void> {
  const detection = detectProject(process.cwd());

  logger.title("Webhookkit doctor");
  logger.blank();
  logger.info(`cwd: ${process.cwd()}`);
  logger.info(`framework: ${detection.framework ?? "unknown"}`);
  logger.info(`storage: ${detection.storage ?? "unknown"}`);
  logger.info(`package manager: ${detection.packageManager}`);
  logger.info(`typescript: ${String(detection.typescript)}`);
  logger.info(`source dir: ${detection.srcDir}`);
}
