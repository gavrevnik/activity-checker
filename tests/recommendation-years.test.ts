import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Store } from "../server/store.js";
import { Recommendations } from "../server/recommendations.js";
import { recommendationPeriod } from "../shared/recommendations.js";

let store: Store;
beforeEach(() => {
  store = new Store(":memory:");
});
afterEach(() => store.close());

const now = new Date("2026-12-12T10:00:00Z");
const input = (year: 2026 | 2027) => ({
  id: randomUUID(),
  scopeId: "belgrade",
  kind: `concerts-${year}` as const,
  startDate: `${year}-01-01`,
  endDate: `${year}-12-31`,
  requestSummary: "Годовой календарь",
  expectedSnapshotId: null,
  settingsRevision: 0,
  items: [
    {
      title: `Фестиваль ${year}`,
      group: "concerts" as const,
      startAt: `${year}-12-31`,
      endAt: "",
      description: "Открытая сцена в центре.",
      sourceName: "Афиша",
      sourceUrl: `https://example.org/${year}`,
      eventUrl: "",
      aiScore: 8,
      tags: ["фестиваль", "по-профилю"],
    },
  ],
});

it("preserves existing snapshots on the year migration and isolates updates", () => {
  const service = new Recommendations(store);
  const old = input(2026);
  service.publish(old, now);
  const before = service.latest(old.scopeId, old.kind);
  store.db.exec(
    readFileSync(
      new URL(
        "../migrations/042_recommendation_concerts_2027.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const next = input(2027);
  service.publish(next, now);
  expect(service.latest(old.scopeId, old.kind)).toEqual(before);
  expect(service.view(next.scopeId, next.kind, now).snapshot?.items).toEqual(
    next.items,
  );
  expect(
    service.view(old.scopeId, old.kind, new Date("2027-01-01T01:00Z")).snapshot
      ?.items,
  ).toEqual([]);
  service.hide({ scopeId: next.scopeId, item: next.items[0] }, now);
  expect(service.view(next.scopeId, next.kind, now).snapshot?.items).toEqual(
    [],
  );
  expect(service.view(old.scopeId, old.kind, now).snapshot?.items).toEqual(
    old.items,
  );
});

it("uses local start dates on New Year's Eve and rejects incorrect annual periods or groups", () => {
  const service = new Recommendations(store);
  const next = input(2027),
    card = next.items[0];
  expect(recommendationPeriod(next.kind, "2026-12-12")).toEqual({
    startDate: "2027-01-01",
    endDate: "2027-12-31",
  });
  expect(() =>
    service.publish({ ...next, startDate: "2026-01-01" }, now),
  ).toThrow(/Период/);
  for (const startAt of ["2026-12-31T22:59:00Z", "2027-12-31T23:00:00Z"])
    expect(() =>
      service.publish({ ...next, items: [{ ...card, startAt }] }, now),
    ).toThrow(/вне периода/);
  const other = { ...card, group: "sport" };
  const { aiScore, tags, description, ...pending } = other;
  for (const lists of [
    { items: [other] },
    { rejectedItems: [{ ...other, rejectionReason: "Спорт" }] },
    { pendingItems: [{ ...pending, question: "Нужна запись?" }] },
  ])
    expect(() =>
      service.publish({ ...next, items: [], ...lists }, now),
    ).toThrow(/вне периода/);
  service.publish(
    { ...next, items: [{ ...card, startAt: "2026-12-31T23:00:00Z" }] },
    now,
  );
  expect(
    service.view(next.scopeId, next.kind, now).snapshot?.items,
  ).toHaveLength(1);
});
