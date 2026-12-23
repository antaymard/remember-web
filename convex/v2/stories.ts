import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import {
  isOpenToGuests,
  momentRole,
  ownMoment,
  readMoment,
  requireUser,
  sharedMoments,
  type Ctx,
} from "../model/access";
import { momentCard } from "../model/cards";
import { leaveStory } from "../model/remove";
import { findTwins, looksLikeSameMoment } from "../model/twins";

// Un moment, plusieurs récits : chacun garde le sien, on les met en relation.
// On ne voit que les récits auxquels on a déjà accès, et rien ne signale les
// autres.

async function storyOf(ctx: Ctx, momentId: Id<"moments">) {
  return await ctx.db
    .query("story_members")
    .withIndex("by_moment", (q) => q.eq("moment_id", momentId))
    .unique();
}

async function membersOf(ctx: Ctx, storyId: Id<"stories">) {
  return await ctx.db
    .query("story_members")
    .withIndex("by_story", (q) => q.eq("story_id", storyId))
    .collect();
}

/** Les autres récits du même moment. */
export const get = query({
  args: { moment_id: v.id("moments") },
  handler: async (ctx, { moment_id }) => {
    const userId = await requireUser(ctx);
    await readMoment(ctx, userId, moment_id);
    const story = await storyOf(ctx, moment_id);
    if (!story) return [];
    const cards = [];
    for (const member of await membersOf(ctx, story.story_id)) {
      if (member.moment_id === moment_id) continue;
      const moment = await ctx.db.get(member.moment_id);
      if (!moment || !isOpenToGuests(moment)) continue;
      if (await momentRole(ctx, userId, moment))
        cards.push(await momentCard(ctx, userId, moment));
    }
    return cards;
  },
});

/** Les récits, à moi ou ouverts à moi, qui semblent raconter le même moment. */
export const suggest = query({
  args: { moment_id: v.id("moments") },
  handler: async (ctx, { moment_id }) => {
    const userId = await requireUser(ctx);
    const moment = await ownMoment(ctx, userId, moment_id);
    const story = await storyOf(ctx, moment_id);
    const known = new Set(
      story
        ? (await membersOf(ctx, story.story_id)).map((m) => m.moment_id)
        : [],
    );
    const candidates = [
      ...(await sharedMoments(ctx, userId)).filter((m) =>
        looksLikeSameMoment(m, moment),
      ),
      ...(await findTwins(ctx, userId, moment)),
    ].filter((m) => !known.has(m._id));
    return await Promise.all(
      candidates.slice(0, 20).map((m) => momentCard(ctx, userId, m)),
    );
  },
});

/** Relie un de mes récits à un autre que je peux ouvrir. */
export const connect = mutation({
  args: { mine: v.id("moments"), other: v.id("moments") },
  handler: async (ctx, { mine, other }) => {
    const userId = await requireUser(ctx);
    if (mine === other) throw new ConvexError("C’est le même récit.");
    await ownMoment(ctx, userId, mine);
    await readMoment(ctx, userId, other);

    const [a, b] = [await storyOf(ctx, mine), await storyOf(ctx, other)];
    if (a && a.story_id === b?.story_id) return;
    // Mon récit rejoint le groupe de l'autre, sans entraîner ses voisins :
    // je ne décide pas pour les récits des autres.
    if (a) await leaveStory(ctx, mine);
    const story_id =
      b?.story_id ?? (await ctx.db.insert("stories", { created_by: userId }));
    if (!b) await ctx.db.insert("story_members", { story_id, moment_id: other });
    await ctx.db.insert("story_members", { story_id, moment_id: mine });
  },
});

export const disconnect = mutation({
  args: { moment_id: v.id("moments") },
  handler: async (ctx, { moment_id }) => {
    const userId = await requireUser(ctx);
    await ownMoment(ctx, userId, moment_id);
    await leaveStory(ctx, moment_id);
  },
});
