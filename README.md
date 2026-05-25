# webhookkit

`webhookkit` is a package family for receiving, validating, persisting, replaying, and processing webhooks in Node.js applications.

It is split by concern:

- `@webhookkit/webhook-client`: core engine and CLI
- `@webhookkit/webhook-client-express`: Express adapter
- `@webhookkit/webhook-client-nestjs`: NestJS adapter
- `@webhookkit/webhook-client-prisma`: Prisma store adapter
- `@webhookkit/webhook-client-mongoose`: Mongoose store adapter
- `@webhookkit/webhook-types`: shared utility types

## What It Solves

- verifies webhook signatures against raw request bodies
- persists webhook calls before processing
- supports `sync`, `async`, and custom queue drivers
- replays stored webhook calls by id
- prunes old webhook calls
- scaffolds framework-specific setup with a built-in CLI

## Install

Core only:

```bash
pnpm add @webhookkit/webhook-client
```

Express + Prisma:

```bash
pnpm add @webhookkit/webhook-client @webhookkit/webhook-client-express @webhookkit/webhook-client-prisma @prisma/client express
```

NestJS + Prisma:

```bash
pnpm add @webhookkit/webhook-client @webhookkit/webhook-client-nestjs @webhookkit/webhook-client-prisma @prisma/client @nestjs/common @nestjs/core @nestjs/platform-express
```

## Quick Start

Generate integration files:

```bash
pnpm exec webhook init --framework express --source github --storage prisma
```

Minimal core config:

```ts
import { defineQueue, defineWebhookConfig, defineWebhookSource } from "@webhookkit/webhook-client";

export default defineWebhookConfig({
  sources: [
    defineWebhookSource({
      name: "github",
      signingSecret: process.env.GITHUB_WEBHOOK_SECRET ?? "",
      signatureHeaderName: "x-signature",
      store,
      processor,
      queue: defineQueue({ driver: "async" }),
    }),
  ],
});
```

## Queue Model

Built-in queue semantics live in core:

- `sync`
- `async`
- custom user drivers

Custom queues receive a queue-safe payload, not runtime objects:

```ts
type WebhookJobPayload = {
  callId: string;
  source: string;
  attempt: number;
};
```

## Recommended API Surface

- core: `defineWebhookConfig`, `defineWebhookSource`, `defineQueue`, `createWebhookEngine`
- express: `createExpressWebhookRoute`, `captureExpressRawBody`
- nestjs: `NestWebhookHandler`, `createNestWebhookHandler`, `captureNestRawBody`
- prisma: `createPrismaWebhookStore`
- mongoose: `createMongooseWebhookStore`

The older names remain available where aliases were added, so this release stays non-breaking.

## Examples

- [examples/express-prisma/README.md](examples/express-prisma/README.md)
- [examples/nestjs-prisma/README.md](examples/nestjs-prisma/README.md)
- [examples/custom-queue/README.md](examples/custom-queue/README.md)

## Release

- release notes: [CHANGELOG.md](CHANGELOG.md)
- publishing guide: [PUBLISHING.md](PUBLISHING.md)

Workspace verification:

```bash
pnpm test
```

Package publish dry run:

```bash
pnpm release:check
```
