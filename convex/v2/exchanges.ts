import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import {
  audienceOf,
  notFound,
  readMoment,
  requireUser,
  type Ctx,
} from "../model/access";
import { notify } from "../model/news";
import { nameFor, profileOf } from "../model/people";

// Ce qui se vit autour d'un souvenir : anecdotes, part personnelle, clin d'œil.

const MAX_TEXT = 10_000;

function cleanText(text: string) {
  const clean = text.trim();
  if (clean.length > MAX_TEXT) throw new ConvexError("Texte trop long.");
  return clean;
}

export const listComments = query({
  args: { moment_id: v.id("moments") },
  handler: async (ctx, { moment_id }) => {
    const userId = await requireUser(ctx);
    const { role } = await readMoment(ctx, userId, moment_id);
    const comments = await ctx.db
      .query("comments")
      .withIndex("by_moment", (q) => q.eq("moment_id", moment_id))
      .take(1000);
    return await Promise.all(
      comments.map(async (comment) => {
        const isMine = comment.author_id === userId;
        return {
          _id: comment._id,
          text: comment.text,
          created_at: comment._creationTime,
          edited_at: comment.edited_at ?? null,
          author: await profileOf(ctx, comment.author_id),
          author_name: isMine
            ? null
            : await nameFor(ctx, userId, comment.author_id),
          is_mine: isMine,
          can_remove: isMine || role === "owner",
        };
      }),
    );
  },
});

export const addComment = mutation({
  args: { moment_id: v.id("moments"), text: v.string() },
  handler: async (ctx, { moment_id, text }) => {
    const userId = await requireUser(ctx);
    const { moment } = await readMoment(ctx, userId, moment_id);
    const clean = cleanText(text);
    if (!clean) throw new ConvexError("L’anecdote est vide.");
    const commentId = await ctx.db.insert("comments", {
      moment_id,
      author_id: userId,
      text: clean,
    });
    for (const user_id of await audienceOf(ctx, moment)) {
      if (user_id === userId) continue;
      await notify(ctx, {
        user_id,
        kind: "comment",
        actor_id: userId,
        moment_id,
        comment_id: commentId,
      });
    }
    return commentId;
  },
});

async function readComment(ctx: Ctx, userId: Id<"users">, id: Id<"comments">) {
  const comment = await ctx.db.get(id);
  if (!comment) return notFound();
  const { role } = await readMoment(ctx, userId, comment.moment_id);
  return { comment, role };
}

export const editComment = mutation({
  args: { _id: v.id("comments"), text: v.string() },
  handler: async (ctx, { _id, text }) => {
    const userId = await requireUser(ctx);
    const { comment } = await readComment(ctx, userId, _id);
    if (comment.author_id !== userId) return notFound();
    const clean = cleanText(text);
    if (!clean) throw new ConvexError("L’anecdote est vide.");
    await ctx.db.patch(_id, { text: clean, edited_at: Date.now() });
  },
});

export const removeComment = mutation({
  args: { _id: v.id("comments") },
  handler: async (ctx, { _id }) => {
    const userId = await requireUser(ctx);
    const { comment, role } = await readComment(ctx, userId, _id);
    if (comment.author_id !== userId && role !== "owner") return notFound();
    const news = await ctx.db
      .query("news")
      .withIndex("by_moment", (q) => q.eq("moment_id", comment.moment_id))
      .collect();
    for (const item of news)
      if (item.comment_id === _id) await ctx.db.delete(item._id);
    await ctx.db.delete(_id);
  },
});

/** Ma part personnelle, et celles que d'autres m'ont confiées. */
export const getNotes = query({
  args: { moment_id: v.id("moments") },
  handler: async (ctx, { moment_id }) => {
    const userId = await requireUser(ctx);
    const { moment } = await readMoment(ctx, userId, moment_id);
    const audience = await audienceOf(ctx, moment);
    const notes = await ctx.db
      .query("personal_notes")
      .withIndex("by_moment_author", (q) => q.eq("moment_id", moment_id))
      .collect();
    const mine = notes.find((n) => n.author_id === userId);
    const confided = notes.filter(
      (n) =>
        n.author_id !== userId &&
        n.shared_with.includes(userId) &&
        audience.includes(n.author_id),
    );
    return {
      mine: mine
        ? {
            text: mine.text,
            shared_with: mine.shared_with,
            updated_at: mine.updated_at,
          }
        : null,
      confided: await Promise.all(
        confided.map(async (n) => ({
          text: n.text,
          updated_at: n.updated_at,
          author: await profileOf(ctx, n.author_id),
          author_name: await nameFor(ctx, userId, n.author_id),
        })),
      ),
      // Seuls ceux qui ont accès au souvenir peuvent recevoir ma part.
      can_confide_to: await Promise.all(
        audience
          .filter((id) => id !== userId)
          .map(async (id) => ({
            user_id: id,
            name: await nameFor(ctx, userId, id),
          })),
      ),
    };
  },
});

/** Un texte vide efface la part personnelle. */
export const saveNote = mutation({
  args: {
    moment_id: v.id("moments"),
    text: v.string(),
    shared_with: v.optional(v.array(v.id("users"))),
  },
  handler: async (ctx, { moment_id, text, shared_with }) => {
    const userId = await requireUser(ctx);
    const { moment } = await readMoment(ctx, userId, moment_id);
    const existing = await ctx.db
      .query("personal_notes")
      .withIndex("by_moment_author", (q) =>
        q.eq("moment_id", moment_id).eq("author_id", userId),
      )
      .unique();
    const clean = cleanText(text);
    if (!clean) {
      if (existing) await ctx.db.delete(existing._id);
      return;
    }
    if (shared_with) {
      const audience = await audienceOf(ctx, moment);
      if (!shared_with.every((id) => id !== userId && audience.includes(id)))
        throw new ConvexError("Cette personne n’a pas accès au souvenir.");
    }
    const note: Omit<Doc<"personal_notes">, "_id" | "_creationTime"> = {
      moment_id,
      author_id: userId,
      text: clean,
      shared_with: shared_with ?? existing?.shared_with ?? [],
      updated_at: Date.now(),
    };
    if (existing) await ctx.db.replace(existing._id, note);
    else await ctx.db.insert("personal_notes", note);
  },
});

/** À qui je peux faire signe pour ce souvenir. */
export const winkRecipients = query({
  args: { moment_id: v.id("moments") },
  handler: async (ctx, { moment_id }) => {
    const userId = await requireUser(ctx);
    const { moment } = await readMoment(ctx, userId, moment_id);
    const audience = await audienceOf(ctx, moment);
    return await Promise.all(
      audience
        .filter((id) => id !== userId)
        .map(async (id) => ({
          ...(await profileOf(ctx, id)),
          name: await nameFor(ctx, userId, id),
        })),
    );
  },
});

/** « Je m'y suis replongé ». Une liste vide le garde pour soi. */
export const wink = mutation({
  args: { moment_id: v.id("moments"), to: v.array(v.id("users")) },
  handler: async (ctx, { moment_id, to }) => {
    const userId = await requireUser(ctx);
    const { moment } = await readMoment(ctx, userId, moment_id);
    const audience = await audienceOf(ctx, moment);
    const recipients = [...new Set(to)].filter((id) => id !== userId);
    if (!recipients.every((id) => audience.includes(id)))
      throw new ConvexError("Cette personne n’a pas accès au souvenir.");
    await ctx.db.insert("winks", {
      moment_id,
      user_id: userId,
      sent_to: recipients,
    });
    for (const user_id of recipients)
      await notify(ctx, {
        user_id,
        kind: "wink",
        actor_id: userId,
        moment_id,
      });
  },
});
