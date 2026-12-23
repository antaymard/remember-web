import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { getMoment, type Item } from "./access";
import { linksFrom, linksTo } from "./links";
import { deleteMedias, mediasOf } from "./medias";
import { sharesOf, syncAutoShares } from "./shares";
import type { Block, ItemType } from "./validators";

/** Supprime une fiche et tout ce qui n'existe que par elle. */
export async function removeItem(ctx: MutationCtx, type: ItemType, item: Item) {
  const inbound = await linksTo(ctx, item._id);
  for (const link of [...(await linksFrom(ctx, item._id)), ...inbound])
    await ctx.db.delete(link._id);
  for (const share of await sharesOf(ctx, item._id))
    await ctx.db.delete(share._id);
  await deleteMedias(ctx, await mediasOf(ctx, item._id));

  if (type === "moment") await removeMomentData(ctx, item._id as Id<"moments">);
  else await cleanMoments(ctx, item, inbound);
  if (type === "person") await removePersonData(ctx, item as Doc<"persons">);

  await ctx.db.delete(item._id);
}

async function removeMomentData(ctx: MutationCtx, momentId: Id<"moments">) {
  const comments = await ctx.db
    .query("comments")
    .withIndex("by_moment", (q) => q.eq("moment_id", momentId))
    .collect();
  const notes = await ctx.db
    .query("personal_notes")
    .withIndex("by_moment_author", (q) => q.eq("moment_id", momentId))
    .collect();
  const winks = await ctx.db
    .query("winks")
    .withIndex("by_moment", (q) => q.eq("moment_id", momentId))
    .collect();
  const news = await ctx.db
    .query("news")
    .withIndex("by_moment", (q) => q.eq("moment_id", momentId))
    .collect();
  for (const row of [...comments, ...notes, ...winks, ...news])
    await ctx.db.delete(row._id);
  await leaveStory(ctx, momentId);
}

/** Retire un souvenir de son groupe de récits ; un récit seul n'est pas un groupe. */
export async function leaveStory(ctx: MutationCtx, momentId: Id<"moments">) {
  const member = await ctx.db
    .query("story_members")
    .withIndex("by_moment", (q) => q.eq("moment_id", momentId))
    .unique();
  if (!member) return;
  await ctx.db.delete(member._id);
  const rest = await ctx.db
    .query("story_members")
    .withIndex("by_story", (q) => q.eq("story_id", member.story_id))
    .collect();
  if (rest.length > 1) return;
  for (const row of rest) await ctx.db.delete(row._id);
  await ctx.db.delete(member.story_id);
}

/** Les souvenirs qui citaient la fiche gardent leur texte, sans le lien. */
async function cleanMoments(
  ctx: MutationCtx,
  item: Item,
  inbound: Doc<"links">[],
) {
  const momentIds = new Set(
    inbound.filter((l) => l.from_type === "moment").map((l) => l.from_id),
  );
  for (const id of momentIds) {
    const moment = await getMoment(ctx, id);
    if (!moment) continue;
    await ctx.db.patch(moment._id, {
      blocks: moment.blocks?.map((b) => unref(b, item._id)),
      present_persons: moment.present_persons?.filter((p) => p !== item._id),
    });
    const updated = await ctx.db.get(moment._id);
    if (updated) await syncAutoShares(ctx, updated);
  }
}

function unref(block: Block, id: string): Block {
  if (block.type !== "text") return block;
  return {
    ...block,
    spans: block.spans.map((span) =>
      span.ref?._id === id ? { text: span.text } : span,
    ),
  };
}

async function removePersonData(ctx: MutationCtx, person: Doc<"persons">) {
  const contexts = await ctx.db
    .query("life_contexts")
    .withIndex("by_owner_person", (q) =>
      q.eq("owner_id", person.creator_id).eq("person_id", person._id),
    )
    .collect();
  for (const context of contexts) await ctx.db.delete(context._id);
}

/** Referme à quelqu'un tout ce que je lui avais ouvert. */
export async function closeEverythingTo(
  ctx: MutationCtx,
  ownerId: Id<"users">,
  userId: Id<"users">,
) {
  const shares = await ctx.db
    .query("shares")
    .withIndex("by_owner_user", (q) =>
      q.eq("owner_id", ownerId).eq("user_id", userId),
    )
    .collect();
  for (const share of shares) {
    await ctx.db.delete(share._id);
    await dropLegacyShare(ctx, share.item_type, share.item_id, userId);
  }
}

/** Le POC lit encore shared_with_users : un accès retiré doit l'être aussi là. */
export async function dropLegacyShare(
  ctx: MutationCtx,
  type: ItemType,
  itemId: string,
  userId: Id<"users">,
) {
  const table = { moment: "moments", person: "persons", place: "places", thing: "things" } as const;
  const _id = ctx.db.normalizeId(table[type], itemId);
  const item = _id && (await ctx.db.get(_id));
  if (!item?.shared_with_users?.includes(userId)) return;
  await ctx.db.patch(item._id, {
    shared_with_users: item.shared_with_users.filter((id) => id !== userId),
  });
}

