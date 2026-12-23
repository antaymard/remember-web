import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import {
  isOpenToGuests,
  momentRole,
  myVisibleMoments,
  notFound,
  ownMoment,
  requireUser,
} from "../model/access";
import { momentCard } from "../model/cards";
import { DAY_MS } from "../model/dates";
import { distanceKm, pointOf } from "../model/geo";
import { linksFrom } from "../model/links";

// Les regroupements se déduisent des dates et des lieux (« Le mariage :
// trois jours, un lieu »). On n'enregistre que la décision de garder ou séparer.

const MIN_MOMENTS = 3;
const MAX_GAP_MS = 1.5 * DAY_MS;
const SAME_AREA_KM = 30;

export const suggest = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const decided = new Set(
      (
        await ctx.db
          .query("collections")
          .withIndex("by_owner", (q) => q.eq("owner_id", userId))
          .collect()
      ).flatMap((c) => c.moment_ids as string[]),
    );
    const moments = (await myVisibleMoments(ctx, userId))
      .filter((m) => m.month_day && !decided.has(m._id))
      .reverse();

    const groups: { moments: Doc<"moments">[]; places: Set<string> }[] = [];
    for (const moment of moments) {
      const places = new Set(
        (await linksFrom(ctx, moment._id, "located")).map((l) => l.to_id),
      );
      const point = pointOf(moment.location);
      const group = groups.at(-1);
      const last = group?.moments.at(-1);
      const close =
        group &&
        last &&
        (moment.happened_at ?? 0) - (last.happened_at ?? 0) <= MAX_GAP_MS &&
        ([...places].some((p) => group.places.has(p)) ||
          group.moments.some((m) => {
            const other = pointOf(m.location);
            return point && other && distanceKm(point, other) <= SAME_AREA_KM;
          }));
      if (close) {
        group.moments.push(moment);
        places.forEach((p) => group.places.add(p));
      } else groups.push({ moments: [moment], places });
    }
    return await Promise.all(
      groups
        .filter((g) => g.moments.length >= MIN_MOMENTS)
        .reverse()
        .slice(0, 20)
        .map((g) =>
          Promise.all(g.moments.map((m) => momentCard(ctx, userId, m))),
        ),
    );
  },
});

/** Garder groupé (kept) ou séparer (dismissed) : on ne le reproposera plus. */
export const decide = mutation({
  args: {
    moment_ids: v.array(v.id("moments")),
    status: v.union(v.literal("kept"), v.literal("dismissed")),
    title: v.optional(v.string()),
  },
  handler: async (ctx, { moment_ids, status, title }) => {
    const userId = await requireUser(ctx);
    const ids = [...new Set(moment_ids)];
    if (ids.length === 0) throw new ConvexError("Aucun souvenir à regrouper.");
    for (const id of ids) await ownMoment(ctx, userId, id);
    return await ctx.db.insert("collections", {
      owner_id: userId,
      moment_ids: ids,
      status,
      title: title?.trim() || undefined,
    });
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const collections = await ctx.db
      .query("collections")
      .withIndex("by_owner", (q) => q.eq("owner_id", userId))
      .collect();
    const result = [];
    for (const collection of collections) {
      if (collection.status !== "kept") continue;
      const moments = [];
      for (const id of collection.moment_ids) {
        const moment = await ctx.db.get(id);
        if (!moment || !isOpenToGuests(moment)) continue;
        if (await momentRole(ctx, userId, moment))
          moments.push(await momentCard(ctx, userId, moment));
      }
      if (moments.length > 0)
        result.push({
          _id: collection._id,
          title: collection.title ?? null,
          moments,
        });
    }
    return result;
  },
});

export const rename = mutation({
  args: { _id: v.id("collections"), title: v.string() },
  handler: async (ctx, { _id, title }) => {
    const userId = await requireUser(ctx);
    const collection = await ctx.db.get(_id);
    if (collection?.owner_id !== userId) return notFound();
    await ctx.db.patch(_id, { title: title.trim() || undefined });
  },
});

/** Séparer un regroupement gardé. Les souvenirs restent. */
export const separate = mutation({
  args: { _id: v.id("collections") },
  handler: async (ctx, { _id }) => {
    const userId = await requireUser(ctx);
    const collection = await ctx.db.get(_id);
    if (collection?.owner_id !== userId) return notFound();
    await ctx.db.patch(_id, { status: "dismissed" });
  },
});
