import type { Doc, Id } from "../_generated/dataModel";
import { isOpenToGuests, type Ctx } from "./access";
import { DAY_MS } from "./dates";
import { distanceKm, pointOf } from "./geo";

const NEAR_KM = 20;

/** Deux souvenirs datés au jour près, proches dans le temps et l'espace. */
export function looksLikeSameMoment(a: Doc<"moments">, b: Doc<"moments">) {
  if (!a.month_day || !b.month_day) return false;
  if (Math.abs((a.happened_at ?? 0) - (b.happened_at ?? 0)) > DAY_MS)
    return false;
  const [pa, pb] = [pointOf(a.location), pointOf(b.location)];
  if (pa && pb) return distanceKm(pa, pb) <= NEAR_KM;
  return a.month_day === b.month_day;
}

/** Parmi MES souvenirs visibles, ceux qui racontent peut-être le même moment. */
export async function findTwins(
  ctx: Ctx,
  userId: Id<"users">,
  moment: Doc<"moments">,
) {
  const at = moment.happened_at;
  if (at === undefined || !moment.month_day) return [];
  const around = await ctx.db
    .query("moments")
    .withIndex("by_creator_happened", (q) =>
      q
        .eq("creator_id", userId)
        .gte("happened_at", at - DAY_MS)
        .lte("happened_at", at + DAY_MS),
    )
    .collect();
  return around.filter(
    (m) =>
      m._id !== moment._id && isOpenToGuests(m) && looksLikeSameMoment(m, moment),
  );
}
