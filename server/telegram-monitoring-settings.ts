import type { DatabaseSync } from "node:sqlite";
import { telegramUsername } from "../shared/telegram-monitoring.js";
import {
  defaultTelegramMonitoringSettings,
  telegramMonitoringSettingsSchema,
  type TelegramMonitoringSettings,
} from "../shared/telegram-monitoring.js";

const key = "telegram-monitoring-settings";
export function readTelegramMonitoringSettings(
  db: DatabaseSync,
): TelegramMonitoringSettings {
  const row = db.prepare("SELECT value FROM settings WHERE key=?").get(key) as
    { value: string } | undefined;
  return row
    ? telegramMonitoringSettingsSchema.parse(JSON.parse(row.value))
    : defaultTelegramMonitoringSettings();
}
// A Telegram source can reappear in a web calendar or in Knowledge under
// its public link. Keep local exclusions, including edited and archived cards.
export function unavailableTelegramSources(db: DatabaseSync) {
  const usernames = new Set(
    readTelegramMonitoringSettings(db).excludedChannels,
  );
  const peers = new Set<string>();
  const rows = db
    .prepare(
      "SELECT data,overrides FROM entities WHERE type='Community' AND (archived=1 OR filtered=1)",
    )
    .all() as { data: string; overrides: string }[];
  for (const row of rows) {
    for (const card of [JSON.parse(row.data), JSON.parse(row.overrides)]) {
      const ids = card.knownIds || {};
      if (typeof ids.telegram === "string") peers.add(ids.telegram);
      if (typeof ids.telegram_username === "string")
        usernames.add(telegramUsername(ids.telegram_username));
      if (
        typeof card.url === "string" &&
        /^https?:\/\/(?:www\.)?t\.me\//i.test(card.url)
      )
        usernames.add(telegramUsername(card.url));
    }
  }
  return { usernames, peers };
}
export function saveTelegramMonitoringSettings(
  db: DatabaseSync,
  input: unknown,
) {
  const settings = telegramMonitoringSettingsSchema.parse(input);
  db.prepare(
    "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run(key, JSON.stringify(settings));
  return settings;
}
