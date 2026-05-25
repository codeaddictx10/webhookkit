import Handlebars from "handlebars";
import fs from "fs-extra";
import path from "node:path";

Handlebars.registerHelper("eq", (left: unknown, right: unknown) => left === right);

export async function renderTemplate(
  templatePath: string,
  data: Record<string, unknown>,
): Promise<string> {
  const template = await fs.readFile(templatePath, "utf8");
  return Handlebars.compile(template)(data);
}

export async function generateFile(
  templatePath: string,
  outputPath: string,
  data: Record<string, unknown>,
): Promise<void> {
  const output = await renderTemplate(templatePath, data);
  await fs.ensureDir(path.dirname(outputPath));
  await fs.writeFile(outputPath, output, "utf8");
}

export async function writeFile(outputPath: string, content: string): Promise<void> {
  await fs.ensureDir(path.dirname(outputPath));
  await fs.writeFile(outputPath, content, "utf8");
}

export async function appendToFile(outputPath: string, content: string): Promise<void> {
  await fs.appendFile(outputPath, content, "utf8");
}

export async function readFile(filePath: string): Promise<string> {
  return fs.readFile(filePath, "utf8");
}

export async function fileExists(filePath: string): Promise<boolean> {
  return fs.pathExists(filePath);
}
