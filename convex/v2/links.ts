import { ConvexError } from "convex/values";
import { mutation, type MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { requireOwnItems, requireUser } from "../model/access";
import { linksFrom } from "../model/links";
import { itemRefValidator, type ItemRef } from "../model/validators";

// Liens libres : n'importe quelle fiche avec n'importe quelle autre.

async function dropRelated(ctx: MutationCtx, from: string, to: string) {
  for (const link of await linksFrom(ctx, from, "related"))
    if (link.to_id === to) await ctx.db.delete(link._id);
}

async function check(
  ctx: MutationCtx,
  userId: Id<"users">,
  a: ItemRef,
  b: ItemRef,
) {
  if (a._id === b._id)
    throw new ConvexError("Une fiche ne peut pas être reliée à elle-même.");
  await requireOwnItems(ctx, userId, [a, b]);
}

export const connect = mutation({
  args: { a: itemRefValidator, b: itemRefValidator },
  handler: async (ctx, { a, b }) => {
    const userId = await requireUser(ctx);
    await check(ctx, userId, a, b);
    // Le lien vaut dans les deux sens : on n'en garde qu'un.
    await dropRelated(ctx, a._id, b._id);
    await dropRelated(ctx, b._id, a._id);
    await ctx.db.insert("links", {
      owner_id: userId,
      kind: "related",
      from_type: a.type,
      from_id: a._id,
      to_type: b.type,
      to_id: b._id,
      created_at: Date.now(),
    });
  },
});

export const disconnect = mutation({
  args: { a: itemRefValidator, b: itemRefValidator },
  handler: async (ctx, { a, b }) => {
    const userId = await requireUser(ctx);
    await check(ctx, userId, a, b);
    await dropRelated(ctx, a._id, b._id);
    await dropRelated(ctx, b._id, a._id);
  },
});
