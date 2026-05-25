export class GithubWebhookProcessor {
  async handle(input) {
    console.log("processed github webhook", input.call.id, input.call.status);
  }
}

export function createGithubWebhookProcessor() {
  return new GithubWebhookProcessor();
}
