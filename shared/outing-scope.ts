import type { Scope } from "./model.js";
export const outingIds = [
  "frka",
  "kuddalje",
  "explore-serbia",
  "trinity-wine",
] as const;

// Keep the actual meeting city on a trip. A Belgrade departure calendar can
// legitimately include a trail outside the city. Travel still needs review.
export function inActivityScope(
  event: {
    country?: string;
    city?: string;
    category?: string;
    sources?: { providerId: string }[];
  },
  scope: Scope,
) {
  if (event.country !== scope.country) return false;
  if (!scope.city || event.city === scope.city) return true;
  return (
    scope.id === "belgrade" &&
    event.category === "Прогулки" &&
    !!event.sources?.some((s) => outingIds.some((id) => s.providerId === id))
  );
}
