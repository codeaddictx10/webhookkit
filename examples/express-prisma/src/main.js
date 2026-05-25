import express from "express";
import { captureExpressRawBody } from "@webhookkit/webhook-client-express";
import { registerWebhookRoutes } from "./webhookkit/index.js";

const app = express();
const port = Number(process.env.PORT ?? "3001");

app.use(
  express.json({
    verify: captureExpressRawBody(),
  }),
);

registerWebhookRoutes(app);

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    service: "express-prisma-example",
  });
});

app.listen(port, () => {
  console.log(`express-prisma example listening on http://localhost:${port}`);
});
