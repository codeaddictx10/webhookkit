# Express + Prisma Example

This example is a runnable Express app that uses the core engine, the Express adapter, and the Prisma store.

Setup:

```bash
pnpm install
pnpm --filter @webhookkit/example-express-prisma prisma:generate
pnpm --filter @webhookkit/example-express-prisma db:setup
GITHUB_WEBHOOK_SECRET=dev-secret pnpm --filter @webhookkit/example-express-prisma dev
```

Send a test request:

```bash
node -e 'const { createHmac } = require("node:crypto"); const body = JSON.stringify({ ok: true }); const sig = createHmac("sha256", "dev-secret").update(body).digest("hex"); fetch("http://localhost:3001/webhooks/github", { method: "POST", headers: { "content-type": "application/json", "x-signature": sig }, body }).then(async (res) => console.log(res.status, await res.text()));'
```
