const SECRET_KEYS = new Set([
  "apikey",
  "api_key",
  "authorization",
  "secret",
  "desksecret",
  "xdesksecret",
  "typesafe_api_key",
  "password",
  "token",
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/-/g, "");
}

/** Drop secret-shaped fields before anything is written to a log. */
export function redact(value: unknown, secrets: readonly string[] = []): unknown {
  if (Array.isArray(value)) return value.map((item) => redact(item, secrets));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (SECRET_KEYS.has(normalizeKey(key))) out[key] = "[redacted]";
      else out[key] = redact(inner, secrets);
    }
    return out;
  }
  if (typeof value === "string" && secrets.some((secret) => secret.length > 0 && value.includes(secret))) {
    let next = value;
    for (const secret of secrets) {
      if (secret.length > 0) next = next.split(secret).join("[redacted]");
    }
    return next;
  }
  return value;
}
