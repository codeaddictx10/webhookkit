import chalk from "chalk";

export const logger = {
  info(message: string): void {
    console.log(chalk.cyan("info"), message);
  },
  success(message: string): void {
    console.log(chalk.green("done"), message);
  },
  warn(message: string): void {
    console.log(chalk.yellow("warn"), message);
  },
  error(message: string): void {
    console.log(chalk.red("fail"), message);
  },
  step(message: string): void {
    console.log(chalk.blue("->"), message);
  },
  title(message: string): void {
    console.log(chalk.bold.white(message));
  },
  blank(): void {
    console.log();
  },
};
