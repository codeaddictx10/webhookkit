# NestJS + Prisma Example

This example is a runnable NestJS app that uses the core engine, the Nest adapter, and the Prisma store.

Setup:

```bash
pnpm install
pnpm --filter @webhookkit/example-nestjs-prisma prisma:generate
pnpm --filter @webhookkit/example-nestjs-prisma db:setup
GITHUB_WEBHOOK_SECRET=dev-secret pnpm --filter @webhookkit/example-nestjs-prisma compile
GITHUB_WEBHOOK_SECRET=dev-secret pnpm --filter @webhookkit/example-nestjs-prisma start
```

The example expects Nest raw body support through `NestFactory.create(AppModule, { rawBody: true })`.
