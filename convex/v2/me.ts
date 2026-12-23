import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query } from "../_generated/server";
import { getMoment, momentRole, requireUser } from "../model/access";
import { momentCard } from "../model/cards";
import { setMedias } from "../model/medias";
import { nameFor, profileOf } from "../model/people";
import { settingsOf } from "../model/settings";
import { requireAuth } from "../utils/requireAuth";
import { flexibleDateTime } from "../schema";

/** null si personne n'est connecté. */
export const get = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuth(ctx, false);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user) return null;
    const unread = await ctx.db
      .query("news")
      .withIndex("by_user_read", (q) => q.eq("user_id", userId).eq("read", false))
      .take(100);
    return {
      ...(await profileOf(ctx, userId)),
      email: user.email ?? null,
      birth_date: user.birth_date ?? null,
      settings: await settingsOf(ctx, userId),
      unread_news: unread.length,
    };
  },
});

export const update = mutation({
  args: {
    firstname: v.optional(v.string()),
    lastname: v.optional(v.string()),
    birth_date: v.optional(v.union(flexibleDateTime, v.null())),
    avatar_media_id: v.optional(v.union(v.id("medias"), v.null())),
  },
  handler: async (ctx, { birth_date, avatar_media_id, ...names }) => {
    const userId = await requireUser(ctx);
    if (avatar_media_id !== undefined) {
      await setMedias(ctx, {
        ownerId: userId,
        type: "user",
        id: userId,
        mediaIds: avatar_media_id ? [avatar_media_id] : [],
      });
      await ctx.db.patch(userId, {
        avatar_media_id: avatar_media_id ?? undefined,
      });
    }
    if (birth_date !== undefined)
      await ctx.db.patch(userId, { birth_date: birth_date ?? undefined });
    await ctx.db.patch(userId, { ...names, v2_edited_at: Date.now() });
  },
});

export const updateSettings = mutation({
  args: {
    notify_anniversaries: v.optional(v.boolean()),
    notify_comments: v.optional(v.boolean()),
    notify_winks: v.optional(v.boolean()),
    share_with_present_by_default: v.optional(v.boolean()),
    ai_analysis: v.optional(v.boolean()),
  },
  handler: async (ctx, changes) => {
    const userId = await requireUser(ctx);
    const settings = { ...(await settingsOf(ctx, userId)), ...changes };
    const row = await ctx.db
      .query("user_settings")
      .withIndex("by_user", (q) => q.eq("user_id", userId))
      .unique();
    if (row) await ctx.db.patch(row._id, settings);
    else await ctx.db.insert("user_settings", { user_id: userId, ...settings });
  },
});

/** Les nouvelles. Celles d'un souvenir qui s'est refermé disparaissent. */
export const listNews = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const userId = await requireUser(ctx);
    const result = await ctx.db
      .query("news")
      .withIndex("by_user", (q) => q.eq("user_id", userId))
      .order("desc")
      .paginate(paginationOpts);
    const page = [];
    for (const item of result.page) {
      let moment = null;
      if (item.moment_id) {
        const doc = await getMoment(ctx, item.moment_id);
        if (!doc || !(await momentRole(ctx, userId, doc))) continue;
        moment = await momentCard(ctx, userId, doc);
      }
      const comment = item.comment_id && (await ctx.db.get(item.comment_id));
      page.push({
        _id: item._id,
        kind: item.kind,
        created_at: item._creationTime,
        read: item.read,
        actor: item.actor_id
          ? {
              ...(await profileOf(ctx, item.actor_id)),
              name: await nameFor(ctx, userId, item.actor_id),
            }
          : null,
        moment,
        // Mon propre récit du même jour (kind : same_day).
        other_moment_id: item.other_moment_id ?? null,
        // La fiche que je peux relier (kind : joined).
        person_id: item.person_id ?? null,
        comment_text: comment ? comment.text : null,
        count: item.count ?? null,
      });
    }
    return { ...result, page };
  },
});

export const markNewsRead = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const unread = await ctx.db
      .query("news")
      .withIndex("by_user_read", (q) => q.eq("user_id", userId).eq("read", false))
      .take(1000);
    for (const item of unread) await ctx.db.patch(item._id, { read: true });
  },
});
