import {
  calendars,
  readOutings,
  outdoor,
  parseList,
  type Outing,
  type Site,
} from "@personal-radar/connectors/serbia-outings";
import { fetchText } from "@personal-radar/connectors/http";
import { localDay, parseCalendarInput } from "../../../shared/dates.js";
import { entitySchema, type SyncOptions } from "../../../shared/model.js";
import { outingIds } from "../../../shared/outing-scope.js";
import {
  telegramUsername,
  defaultTelegramMonitoringSettings,
} from "../../../shared/telegram-monitoring.js";
import { unavailableTelegramSources } from "../../telegram-monitoring-settings.js";
import { normalize } from "../../normalize.js";
import {
  defineProvider,
  type ProviderContext,
  type RawItem,
} from "../types.js";

const sites: Record<Site, [string, string, string]> = {
  frka: [
    "FRKA",
    "Прогулки, встречи и совместные занятия в русскоязычной афише с проверкой первоисточника.",
    "Видимые карточки ближайших дней. Для выездов дополнительно проверяются главная страница и Нови-Сад. Сверяйте дату и изменения у организатора.",
  ],
  kuddalje: [
    "KudDalje",
    "Планинарские клубы и пешие выезды из Белграда.",
    "Страна отправления может отличаться от страны маршрута. Проверьте условия PSS, обратный транспорт и цену у организатора.",
  ],
  "explore-serbia": [
    "Explore Serbia",
    "Датированные выезды и пешие маршруты с отправлением из Белграда.",
    "Только туры с однозначной датой. Требуется проверка набора группы, языка и условий отмены.",
  ],
  "trinity-wine": [
    "Trinity · Hike and Wine",
    "Пешие маршруты с дегустацией и организованным транспортом.",
    "Только доступный тариф с трансфером. Место сбора и возвращение сверяйте в программе.",
  ],
};

function range(ctx: ProviderContext, opts?: SyncOptions) {
  const startDate = opts?.startDate || localDay(new Date(), ctx.scope.timezone);
  const last = new Date(startDate + "T00:00:00Z");
  last.setUTCDate(last.getUTCDate() + 13);
  return {
    startDate,
    endDate: opts?.endDate || last.toISOString().slice(0, 10),
  };
}
export function allowPrimary(
  site: Site,
  value: string,
  excluded: ReadonlySet<string>,
) {
  try {
    const u = new URL(value);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return false;
    if (!/^(www\.)?(t\.me|telegram\.me)$/i.test(u.hostname))
      return site !== "frka";
    const channel = /^\/(?:s\/)?([A-Za-z0-9_]+)\/\d+\/?$/.exec(u.pathname)?.[1];
    return (
      !!channel && channel !== "c" && !excluded.has(telegramUsername(channel))
    );
  } catch {
    return false;
  }
}
export function outingItem(
  site: Site,
  entry: Outing,
  zone: string,
): RawItem | null {
  if (entry.country && !/^(RS|Serbia|Srbija|Сербия)$/i.test(entry.country))
    return null;
  const text = entry.title + " " + entry.description;
  if (site === "explore-serbia" && !/Belgrade/i.test(text)) return null;
  const walk = site !== "frka" || outdoor.test(text);
  const startAt = entry.time
    ? parseCalendarInput(entry.start, entry.time, zone)
    : entry.start;
  // FRKA can give an exact start but only the inclusive calendar day
  // for the end. On the same local day the finish time is unknown.
  const endAt =
    entry.end?.length === 10 &&
    startAt.includes("T") &&
    entry.end === localDay(startAt, zone)
      ? ""
      : entry.end || "";
  const category = walk ? "Прогулки" : "Общение";
  const normalized = normalize({
    type: "Event",
    title: entry.title.slice(0, 400),
    description: entry.description.slice(0, 20000),
    country: "RS",
    city: (entry.city || "Belgrade").slice(0, 160),
    url: entry.url,
    website: entry.original || "",
    category,
    rawCategory: sites[site][0],
    venue: entry.venue || "",
    address: entry.address || "",
    price: entry.price || "",
    startAt,
    endAt,
  });
  return {
    externalId: new URL(entry.url).pathname + ":" + entry.start.slice(0, 10),
    url: entry.url,
    rawText: [
      entry.title,
      entry.start,
      entry.time,
      entry.venue,
      entry.address,
      entry.price,
      entry.original,
      entry.description,
    ]
      .filter(Boolean)
      .join("\n"),
    payload: { original: entry, normalized },
  };
}
export const outingProviders = outingIds.map((site) => {
  const [name, description, limitations] = sites[site],
    url = calendars[site];
  return defineProvider(
    {
      id: site,
      name,
      description,
      limitations,
      group: "API Агрегаторы",
      providerType: "Website/Aggregator",
      supportedScopes: ["belgrade"],
      supportedEntityTypes: ["Event"],
      implemented: true,
      mode: "ingestion",
      configFields: ["scope"],
      credentials: [],
      defaultUrl: url,
      docs: [{ label: name, url }],
      steps: [
        "Публичный календарь без ключа. По умолчанию проверяются ближайшие 14 дней, до 40 карточек.",
        "Для рекомендации проверьте маршрут, язык, обязательные расходы и возможность вернуться без своей машины.",
      ],
    },
    {
      async testConnection(ctx) {
        const list = parseList(
          site,
          await fetchText(url, { headers: { Accept: "text/html" } }),
          range(ctx),
        );
        return (
          name +
          " доступен. Ссылок для проверки за две недели — " +
          list.entries.length +
          "."
        );
      },
      async sync(ctx, options) {
        const excluded = ctx.store
          ? unavailableTelegramSources(ctx.store.db).usernames
          : new Set(defaultTelegramMonitoringSettings().excludedChannels);
        const { entries, warnings, coverage } = await readOutings(site, {
          ...range(ctx, options),
          maxItems: options?.maxItems,
          allowOriginal: (value) => allowPrimary(site, value, excluded),
        });
        const items: RawItem[] = [];
        for (const entry of entries) {
          try {
            const item = outingItem(site, entry, ctx.scope.timezone);
            if (item) items.push(item);
          } catch {
            coverage.complete = false;
            coverage.unresolved++;
            warnings.push("Не удалось разобрать данные события " + entry.url);
          }
        }
        return { items, warnings, coverage };
      },
      normalize(item) {
        return entitySchema.parse(
          (item.payload as { normalized: unknown }).normalized,
        );
      },
    },
  );
});
