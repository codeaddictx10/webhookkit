import type { JsonObject, StringMap } from "@webhookkit/webhook-types";
import type { RawBodyInput } from "./types.js";

export function ensureBuffer(input: RawBodyInput): Buffer {
  if (Buffer.isBuffer(input)) {
    return input;
  }

  if (typeof input === "string") {
    return Buffer.from(input, "utf8");
  }

  return Buffer.from(input);
}

export function serializeBody(rawBody: Buffer): {
  rawBody: string;
  rawBodyEncoding: "utf8" | "base64";
} {
  const text = rawBody.toString("utf8");
  const roundTrip = Buffer.from(text, "utf8");

  if (roundTrip.equals(rawBody)) {
    return {
      rawBody: text,
      rawBodyEncoding: "utf8",
    };
  }

  return {
    rawBody: rawBody.toString("base64"),
    rawBodyEncoding: "base64",
  };
}

export function normalizeHeaders(headers: StringMap): JsonObject {
  const normalized: JsonObject = {};

  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }

    normalized[key.toLowerCase()] = Array.isArray(value) ? value.join(",") : value;
  }

  return normalized;
}

export function getHeader(headers: StringMap, name: string): string | undefined {
  const direct = headers[name];

  if (Array.isArray(direct)) {
    return direct[0];
  }

  if (typeof direct === "string") {
    return direct;
  }

  const lowerName = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lowerName) {
      continue;
    }

    return Array.isArray(value) ? value[0] : value;
  }

  return undefined;
}
