import { Module } from "@nestjs/common";
import { GithubWebhookModule } from "./webhookkit/index.js";

@Module({
  imports: [GithubWebhookModule.register()],
})
export class AppModule {}
