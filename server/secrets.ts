import { readFileSync } from "node:fs";
import { parse } from "dotenv";
const keys = [
  "TELEGRAM_API_ID",
  "TELEGRAM_API_HASH",
  "TELEGRAM_PYTHON",
  "TELEGRAM_SESSION_PATH",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_BOT_USERNAME",
  "TELEGRAM_BOT_OWNER_CHAT_ID",
  "TELEGRAM_BOT_KEYCHAIN_SERVICE",
  "TELEGRAM_BOT_KEYCHAIN_ACCOUNT",
  "TELEGRAM_JOBS_DIGEST_BOT_TOKEN",
  "TELEGRAM_JOBS_DIGEST_BOT_USERNAME",
  "APIFY_TOKEN",
  "TICKETMASTER_API_KEY",
  "FOURSQUARE_API_KEY",
  "GOOGLE_PLACES_API_KEY",
];
export function readSecrets(): Record<string, string | undefined> {
  let file: Record<string, string> = {};
  try {
    file = parse(readFileSync(".env.local"));
  } catch {}
  return Object.fromEntries(
    keys.map((k) => [k, process.env[k] || file[k] || undefined]),
  );
}
export function safeError(err: unknown): string {
  let message = err instanceof Error ? err.message : "Неизвестная ошибка";
  for (const value of Object.values(readSecrets()))
    if (value && value.length > 3)
      message = message.split(value).join("[скрыто]");
  return message
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot[скрыто]")
    .replace(/([?&](?:key|apikey|token|access_token)=)[^&\s]+/gi, "$1[скрыто]")
    .slice(0, 800);
}
