import { All, Controller, Req, Res } from "@nestjs/common";
import webhookConfig from "../../webhookkit.config.js";
import { NestWebhookHandler } from "@webhookkit/webhook-client-nestjs";

@Controller("webhooks/github")
export class GithubWebhookController {
  private readonly handler = new NestWebhookHandler(webhookConfig);

  @All()
  async handle(@Req() req: any, @Res() res: any): Promise<void> {
    return this.handler.handle({
      req,
      res,
      source: "github",
    });
  }
}
