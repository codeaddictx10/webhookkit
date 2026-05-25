import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import { GithubWebhookController } from "./webhook.controller.js";

@Module({})
export class GithubWebhookModule {
  static register(): DynamicModule {
    return {
      module: GithubWebhookModule,
      controllers: [GithubWebhookController],
    };
  }
}
