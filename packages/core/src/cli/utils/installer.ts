import { execa } from "execa";
import process from "node:process";
import type { PackageManager } from "./detect.js";

export async function installPackages(
  packages: string[],
  packageManager: PackageManager,
  cwd = process.cwd(),
): Promise<void> {
  const commands: Record<PackageManager, [string, string[]]> = {
    pnpm: ["pnpm", ["add", ...packages]],
    npm: ["npm", ["install", "--save", ...packages]],
    yarn: ["yarn", ["add", ...packages]],
    bun: ["bun", ["add", ...packages]],
  };

  const [command, args] = commands[packageManager];
  await execa(command, args, {
    cwd,
    stdio: "inherit",
  });
}
