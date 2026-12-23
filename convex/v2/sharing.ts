import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import {
  getItem,
  itemRole,
  notFound,
  ownMoment,
  requireUser,
  type Ctx,
} from "../model/access";
import { presentPersons } from "../model/links";
import { personName, profileOf, requireContacts } from "../model/people";
import { dropLegacyShare } from "../model/remove";
import {
  announceShares,
  setShares,
  sharesOf,
  syncAutoShares,
} from "../model/shares";

const shareableRefValidator = v.union(
  v.object({ type: v.literal("moment"), _id: v.id("moments") }),
  v.object({ type: v.literal("place"), _id: v.id("places") }),
  v.object({ type: v.literal("thing"), _id: v.id("things") }),
);

async function ownItem(
  ctx: Ctx,
  userId: Id<"users">,
  type: "moment" | "place" | "thing",
  id: string,
) {
  const item = await getItem(ctx, type, id);
  if (!item || (await itemRole(ctx, userId, type, item)) !== "owner")
    return notFound();
  return item;
}

/** Qui peut entrer dans ce souvenir, et qui pourrait. */
export const get = query({
  args: { ref: shareableRefValidator },
  handler: async (ctx, { ref }) => {
    const userId = await requireUser(ctx);
    const item = await ownItem(ctx, userId, ref.type, ref._id);
    const shares = await sharesOf(ctx, ref._id);
    const access = (id: Id<"users">) => ({
      direct: shares.some((s) => s.user_id === id && s.via === "direct"),
      auto: shares.some((s) => s.user_id === id && s.via === "auto"),
    });

    const present = [];
    if (ref.type === "moment") {
      for (const { person } of await presentPersons(ctx, ref._id)) {
        const account = person.linked_user_id ?? null;
        present.push({
          person_id: person._id,
          name: personName(person),
          user_id: account, // null : pas de compte
          ...(account ? access(account) : { direct: false, auto: false }),
        });
      }
    }
    const presentAccounts = new Set(present.map((p) => p.user_id));
    const me = await ctx.db.get(userId);
    const others = [];
    // Les contacts, et ceux à qui c'était déjà ouvert avant.
    const candidates = new Set([
      ...(me?.friends ?? []),
      ...shares.map((s) => s.user_id),
    ]);
    for (const id of candidates) {
      if (presentAccounts.has(id)) continue;
      others.push({ ...(await profileOf(ctx, id)), ...access(id) });
    }
    return {
      share_with_present:
        ref.type === "moment" &&
        ((item as Doc<"moments">).is_shared_with_present_persons ?? false),
      present,
      others,
    };
  },
});

/** Fixe la liste nominative, et l'ouverture automatique aux présents. */
export const set = mutation({
  args: {
    ref: shareableRefValidator,
    user_ids: v.array(v.id("users")),
    share_with_present: v.optional(v.boolean()),
  },
  handler: async (ctx, { ref, user_ids, share_with_present }) => {
    const userId = await requireUser(ctx);
    const item = await ownItem(ctx, userId, ref.type, ref._id);
    const before = (await sharesOf(ctx, ref._id)).map((s) => s.user_id);
    // On peut garder un partage existant, mais pas en ouvrir à un inconnu.
    await requireContacts(
      ctx,
      userId,
      user_ids.filter((id) => !before.includes(id)),
    );
    await setShares(ctx, {
      ownerId: userId,
      type: ref.type,
      itemId: ref._id,
      via: "direct",
      userIds: user_ids,
    });

    const now = Date.now();
    await ctx.db.patch(ref._id, { v2_edited_at: now, updated_at: now });
    if (ref.type === "moment") {
      const flagged = (item as Doc<"moments">).is_shared_with_present_persons;
      if (
        share_with_present !== undefined &&
        share_with_present !== (flagged ?? false)
      )
        await ctx.db.patch(ref._id, {
          is_shared_with_present_persons: share_with_present,
          share_with_present_at: share_with_present ? now : undefined,
        });
      const moment = await ownMoment(ctx, userId, ref._id);
      await syncAutoShares(ctx, moment);
      await announceShares(ctx, ref._id);
    }
    const after = new Set((await sharesOf(ctx, ref._id)).map((s) => s.user_id));
    for (const id of item.shared_with_users ?? [])
      if (!after.has(id)) await dropLegacyShare(ctx, ref.type, ref._id, id);
  },
});
