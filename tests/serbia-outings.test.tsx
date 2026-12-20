import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { Store } from "../server/store";
import { entitySchema } from "../shared/model";
import { SyncService } from "../server/sync";
import { Recommendations } from "../server/recommendations";
import { DigestWeekly } from "../server/digest-weekly";
import { AiEventsReview } from "../server/ai-events-review";
import { inActivityScope } from "../shared/outing-scope";
import {
  allowPrimary,
  outingItem,
} from "../server/providers/websites/serbia-outings";
import { RecommendationCard } from "../src/Recommendations";
import {
  activityTraits,
  matchesActivityFilters,
  type RecommendationItem,
} from "../shared/recommendations";
import { defaultTelegramMonitoringSettings } from "../shared/telegram-monitoring";
import { saveTelegramMonitoringSettings } from "../server/telegram-monitoring-settings";
import * as connector from "@personal-radar/connectors/serbia-outings";
const zone = "Europe/Belgrade";
let store: Store;
beforeEach(() => {
  store = new Store(":memory:");
});
afterEach(() => {
  vi.restoreAllMocks();
  store.close();
});
const outing = {
  title: "Hike",
  url: "https://explore-serbia.rs/en/tours/mount/",
  description: "Return to Belgrade",
  time: "06:00",
  start: "2027-03-28",
};

it("uses scoped origins, local summer time, preserves unknown hours and rejects explicit foreign routes", () => {
  const excluded = new Set(["secret"]);
  for (const url of [
    "https://t.me/s/Secret/77",
    "https://telegram.me/SECRET/42",
    "https://t.me/c/12/13",
    "https://t.me.evil.org/club/3",
    "javascript:alert(1)",
  ])
    expect(allowPrimary("frka", url, excluded)).toBe(false);
  expect(allowPrimary("frka", "https://t.me/club/3", excluded)).toBe(true);
  const item = outingItem("explore-serbia", outing, zone)!;
  expect(item.payload).toMatchObject({
    normalized: {
      startAt: "2027-03-28T04:00:00.000Z",
      price: "",
      category: "Прогулки",
    },
  });
  expect(
    outingItem("kuddalje", { ...outing, time: undefined }, zone)?.payload,
  ).toMatchObject({ normalized: { startAt: outing.start } });
  expect(outingItem("kuddalje", { ...outing, country: "ME" }, zone)).toBeNull();
});
it("preserves a timed FRKA start with a date-only finish on the same local day", () => {
  const event = {
    ...outing,
    time: undefined,
    start: "2026-12-12T23:30:00Z",
    end: "2026-12-13",
  };
  const convert = (end: string) =>
    outingItem("frka", { ...event, end }, zone)?.payload;
  expect(convert(event.end)).toMatchObject({
    original: { end: event.end },
    normalized: { startAt: "2026-12-12T23:30:00.000Z", endAt: "" },
  });
  expect(convert("2026-12-14")).toMatchObject({
    normalized: { endAt: "2026-12-14" },
  });
  expect(convert("2026-12-13T02:00:00+01:00")).toMatchObject({
    normalized: { endAt: "2026-12-13T01:00:00.000Z" },
  });
  expect(() => convert("2026-12-12")).toThrow(/Конец события раньше начала/);
});
it("syncs the shared adapter into Activity Checker without losing the primary source or bypassing local exclusions", async () => {
  saveTelegramMonitoringSettings(store.db, {
    ...defaultTelegramMonitoringSettings(),
    excludedChannels: ["blocked"],
  });
  const read = vi
    .spyOn(connector, "readOutings")
    .mockImplementation(async (site, options) => {
      expect(site).toBe("frka");
      expect(options.startDate).toBe(outing.start);
      expect(options.allowOriginal!("https://t.me/blocked/6")).toBe(false);
      return {
        entries: [
          {
            ...outing,
            title: "Прогулка",
            url: "https://www.frka.top/ru/event/aa",
            original: "https://t.me/group/2",
          },
        ],
        warnings: [],
        coverage: {
          complete: true,
          discoveryComplete: true,
          processed: 1,
          total: 1,
          remaining: 0,
          unresolved: 0,
          requests: 4,
          resumed: false,
        },
      };
    });
  const sync = new SyncService(store);
  const result = await sync.run("source-frka", false, {
    startDate: outing.start,
    endDate: outing.start,
  });
  expect(read).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ created: 1, errors: 0 });
  const item = store.entities({ includeFiltered: true })[0];
  expect(item).toMatchObject({
    website: "https://t.me/group/2",
    url: "https://www.frka.top/ru/event/aa",
    languages: [],
  });
});
const card: RecommendationItem = {
  title: "Зарисовки в парке",
  description: "Можно по одному, есть общие задания и кофе после встречи.",
  group: "social",
  aiScore: 8,
  sourceUrl: "https://t.me/testclub/1",
  sourceName: "Клуб",
  eventUrl: "",
  startAt: "2026-12-13T15:00:00+01:00",
  endAt: "",
  tags: [
    "фотопрогулка",
    "можно-одному",
    "общее-дело",
    "время-для-общения",
    "без-языка",
  ],
};
it("keeps nearby hikes in Belgrade discovery without relabelling their meeting city or including unrelated events", () => {
  const weekly = new DigestWeekly(store);
  const when = new Date("2027-03-27T08:00:00Z");
  const runId = randomUUID();
  weekly.begin({ runId }, when);
  const raw = outingItem("kuddalje", { ...outing, city: "Novi Sad" }, zone)!;
  const entity = entitySchema.parse(
    (raw.payload as { normalized: unknown }).normalized,
  );
  store.ingest(store.source("source-kuddalje"), [{ raw, entity }]);
  store.db
    .prepare("UPDATE entities SET createdAt=? WHERE type='Event'")
    .run(when.toISOString());
  expect(weekly.candidates({ runId }).candidates[0]).toMatchObject({
    freshness: "first_api_discovery",
    event: { city: "Novi Sad" },
  });
  expect(new AiEventsReview(store).candidates("belgrade", when)).toHaveLength(
    1,
  );
  const event = store.entities()[0];
  expect(
    inActivityScope({ ...event, category: "Кино" }, store.scope("belgrade")),
  ).toBe(false);
  expect(inActivityScope(event, store.scope("chisinau"))).toBe(false);
});
it("shows one card across walk and social filters, with evidence, without changing scores", () => {
  expect(matchesActivityFilters(card, ["walks"], true, true)).toBe(true);
  expect(matchesActivityFilters(card, ["social"], true, true)).toBe(true);
  expect(matchesActivityFilters(card, ["sport"], false, false)).toBe(false);
  expect(activityTraits(card).social).toBe("high");
  const trial = { ...card, tags: ["регулярно", "общее-дело", "можно-одному"] };
  expect(activityTraits(trial).social).toBe("possible");
  expect(matchesActivityFilters(trial, ["social"], true, true)).toBe(false);
  expect(
    matchesActivityFilters(
      { ...card, tags: ["русский", "регулярно"] },
      ["social"],
      true,
      false,
    ),
  ).toBe(false);
  expect(
    matchesActivityFilters({ ...card, tags: [] }, ["social"], false, false),
  ).toBe(true);
  const html = renderToStaticMarkup(
    <RecommendationCard item={card} timeZone={zone} />,
  );
  expect(html).toContain("Удобно познакомиться");
  expect(html).toContain("Язык не важен");
});
it("keeps pending logistics separate, prevents duplicates, expires old entries and preserves hidden choices", () => {
  const now = new Date("2026-12-12T11:00:00Z");
  const recommendations = new Recommendations(store);
  const { aiScore, description, tags, ...identity } = card;
  const input = {
    id: randomUUID(),
    scopeId: "belgrade",
    kind: "week",
    startDate: "2026-12-12",
    endDate: "2026-12-13",
    requestSummary: "Проверка",
    settingsRevision: 0,
    expectedSnapshotId: null,
    items: [],
    pendingItems: [{ ...identity, question: "Есть ли обратный трансфер?" }],
  };
  expect(() =>
    recommendations.publish({ ...input, items: [card] }, now),
  ).toThrow(/повторные/);
  expect(() =>
    recommendations.publish(
      { ...input, pendingItems: [{ ...input.pendingItems[0], aiScore: 0 }] },
      now,
    ),
  ).toThrow();
  const result = recommendations.publish(input, now);
  expect(result.items).toEqual([]);
  expect(result.rejectedItems).toEqual([]);
  expect(result.pendingItems).toEqual(input.pendingItems);
  expect(
    recommendations.view("belgrade", "week", new Date("2026-12-13T16:00:00Z"))
      .snapshot?.pendingItems,
  ).toEqual([]);
  recommendations.hide({ scopeId: "belgrade", item: card }, now);
  expect(
    recommendations.view("belgrade", "week", now).snapshot?.pendingItems,
  ).toEqual([]);
});
