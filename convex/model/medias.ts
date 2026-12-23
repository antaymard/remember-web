import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Ctx } from "./access";
import type { ItemType } from "./validators";

/** « Peu de contenus » : le chiffre exact reste à trancher (3, 5 ou 10). */
export const MAX_MEDIAS = 10;

export const MAX_FILE_SIZE = 100 * 1024 * 1024;

type AttachedType = ItemType | "user";

export async function mediasOf(ctx: Ctx, attachedId: string) {
  return await ctx.db
    .query("medias")
    .withIndex("by_attached", (q) => q.eq("attached_id", attachedId))
    .collect();
}

/** Attache exactement ces médias à une fiche ; les autres sont supprimés. */
export async function setMedias(
  ctx: MutationCtx,
  args: {
    ownerId: Id<"users">;
    type: AttachedType;
    id: string;
    mediaIds: Id<"medias">[];
  },
) {
  const mediaIds = new Set(args.mediaIds);
  const current = await mediasOf(ctx, args.id);
  // Un souvenir du POC peut dépasser la limite : on n'interdit que d'ajouter.
  if (mediaIds.size > Math.max(MAX_MEDIAS, current.length))
    throw new ConvexError(`${MAX_MEDIAS} contenus au maximum.`);

  for (const id of mediaIds) {
    const media = await ctx.db.get(id);
    if (!media || media.owner_id !== args.ownerId)
      throw new ConvexError("Média introuvable.");
    if (media.attached_id === args.id) continue;
    if (media.attached_id !== undefined)
      throw new ConvexError("Ce média appartient déjà à une autre fiche.");
    await ctx.db.patch(id, { attached_type: args.type, attached_id: args.id });
  }
  await deleteMedias(
    ctx,
    current.filter((m) => !mediaIds.has(m._id)),
  );
}

/** Supprime des médias, et leurs fichiers si plus rien ne les utilise. */
export async function deleteMedias(ctx: MutationCtx, medias: Doc<"medias">[]) {
  const keys: string[] = [];
  for (const media of medias) {
    await ctx.db.delete(media._id);
    if (!media.key) continue;
    const other = await ctx.db
      .query("medias")
      .withIndex("by_key", (q) => q.eq("key", media.key))
      .first();
    if (!other) keys.push(media.key);
  }
  if (keys.length > 0)
    await ctx.scheduler.runAfter(0, internal.v2.files.deleteFiles, { keys });
}
