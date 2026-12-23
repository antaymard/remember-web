import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Ctx } from "./access";

export function personName(person: Doc<"persons">) {
  return `${person.firstname} ${person.lastname}`.trim();
}

/** Ce que les autres voient d'un compte. Jamais l'e-mail ni les contacts. */
export async function profileOf(ctx: Ctx, userId: Id<"users">) {
  const user = await ctx.db.get(userId);
  return {
    _id: userId,
    firstname: user?.firstname ?? "",
    lastname: user?.lastname ?? "",
    avatar_media_id: user?.avatar_media_id ?? null,
  };
}

/** Le nom que JE donne à ce compte (ma fiche), sinon son prénom. */
export async function nameFor(
  ctx: Ctx,
  viewerId: Id<"users">,
  userId: Id<"users">,
) {
  const person = await myPersonFor(ctx, viewerId, userId);
  if (person) return personName(person);
  const user = await ctx.db.get(userId);
  return user?.firstname || "Quelqu’un";
}

export async function myPersonFor(
  ctx: Ctx,
  ownerId: Id<"users">,
  userId: Id<"users">,
) {
  return await ctx.db
    .query("persons")
    .withIndex("by_creator_and_linked_user", (q) =>
      q.eq("creator_id", ownerId).eq("linked_user_id", userId),
    )
    .first();
}

export async function isContact(
  ctx: Ctx,
  userId: Id<"users">,
  otherId: Id<"users">,
) {
  const user = await ctx.db.get(userId);
  return user?.friends?.includes(otherId) ?? false;
}

export async function requireContacts(
  ctx: Ctx,
  userId: Id<"users">,
  ids: Id<"users">[],
) {
  const user = await ctx.db.get(userId);
  if (!ids.every((id) => user?.friends?.includes(id)))
    throw new ConvexError("Cette personne ne fait pas partie de tes contacts.");
}

export async function addContact(
  ctx: MutationCtx,
  userId: Id<"users">,
  otherId: Id<"users">,
) {
  const user = await ctx.db.get(userId);
  if (!user || user.friends?.includes(otherId)) return;
  await ctx.db.patch(userId, { friends: [...(user.friends ?? []), otherId] });
}

export async function dropContact(
  ctx: MutationCtx,
  userId: Id<"users">,
  otherId: Id<"users">,
) {
  const user = await ctx.db.get(userId);
  if (!user?.friends?.includes(otherId)) return;
  await ctx.db.patch(userId, {
    friends: user.friends.filter((id) => id !== otherId),
  });
}
