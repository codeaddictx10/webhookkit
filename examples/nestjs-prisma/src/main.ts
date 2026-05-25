import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";

async function bootstrap(): Promise<void> {
  const port = Number(process.env.PORT ?? "3002");
  const app = await NestFactory.create(AppModule, { rawBody: true });
  await app.listen(port);
  console.log(`nestjs-prisma example listening on http://localhost:${port}`);
}

void bootstrap();
