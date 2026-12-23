import { getAuthSessionId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { requireAuth } from "../utils/requireAuth";
import type { ItemRef, ItemType } from "./validators";

export type Ctx = QueryCtx | MutationCtx;
export type Role = "owner" | "guest";

/** Au-delà, on ne parcourt plus tout en mémoire (limite Convex : 16 Mio). */
export const MAX_SCAN = 2000;

export const TABLES = {
  moment: "moments",
  person: "persons",
  place: "places",
  thing: "things",
} as const;

export type Item =
  | Doc<"moments">
  | Doc<"persons">
  | Doc<"places">
  | Doc<"things">;

export async function requireUser(ctx: Ctx): Promise<Id<"users">> {
  return await requireAuth(ctx, true);
}

/** Même message que la fiche existe ou non, pour ne rien révéler. */
export function notFound(): never {
  throw new ConvexError("Introuvable.");
}

/** Relit une fiche depuis un id stocké sous forme de texte. */
export async function getItem(
  ctx: Ctx,
  type: ItemType,
  id: string,
): Promise<Item | null> {
  const _id = ctx.db.normalizeId(TABLES[type], id);
  return _id ? await ctx.db.get(_id) : null;
}

export async function getMoment(ctx: Ctx, id: string) {
  const _id = ctx.db.normalizeId("moments", id);
  return _id ? await ctx.db.get(_id) : null;
}

/** Les souvenirs masqués sont-ils déverrouillés dans cette session ? */
export async function isUnlocked(ctx: Ctx, userId: Id<"users">) {
  const sessionId = await getAuthSessionId(ctx);
  if (!sessionId) return false;
  const unlocks = await ctx.db
    .query("masked_unlocks")
    .withIndex("by_session", (q) => q.eq("session_id", sessionId))
    .collect();
  return unlocks.some((u) => u.user_id === userId && u.expires_at > Date.now());
}

export async function hasShare(ctx: Ctx, userId: Id<"users">, itemId: string) {
  const share = await ctx.db
    .query("shares")
    .withIndex("by_item_user", (q) =>
      q.eq("item_id", itemId).eq("user_id", userId),
    )
    .first();
  return share !== null;
}

/** Un brouillon ou un souvenir masqué ne s'ouvre à personne d'autre. */
export function isOpenToGuests(moment: Doc<"moments">) {
  return moment.status === "completed" && !moment.is_secret;
}

export async function momentRole(
  ctx: Ctx,
  userId: Id<"users">,
  moment: Doc<"moments">,
): Promise<Role | null> {
  if (moment.creator_id === userId) {
    if (moment.is_secret && !(await isUnlocked(ctx, userId))) return null;
    return "owner";
  }
  if (!isOpenToGuests(moment)) return null;
  return (await hasShare(ctx, userId, moment._id)) ? "guest" : null;
}

export async function readMoment(
  ctx: Ctx,
  userId: Id<"users">,
  id: Id<"moments">,
): Promise<{ moment: Doc<"moments">; role: Role }> {
  const moment = await ctx.db.get(id);
  const role = moment && (await momentRole(ctx, userId, moment));
  if (!moment || !role) return notFound();
  return { moment, role };
}

export async function ownMoment(
  ctx: Ctx,
  userId: Id<"users">,
  id: Id<"moments">,
): Promise<Doc<"moments">> {
  const { moment, role } = await readMoment(ctx, userId, id);
  if (role !== "owner") return notFound();
  return moment;
}

export async function itemRole(
  ctx: Ctx,
  userId: Id<"users">,
  type: ItemType,
  item: Item,
): Promise<Role | null> {
  if (type === "moment")
    return await momentRole(ctx, userId, item as Doc<"moments">);
  if (item.creator_id === userId) return "owner";
  // Une fiche personne ne se partage jamais.
  if (type === "person" || item.status !== "completed") return null;
  return (await hasShare(ctx, userId, item._id)) ? "guest" : null;
}

/** Vérifie que chaque fiche citée existe et m'appartient. */
export async function requireOwnItems(
  ctx: Ctx,
  userId: Id<"users">,
  refs: ItemRef[],
) {
  for (const ref of refs) {
    const item = await getItem(ctx, ref.type, ref._id);
    if (!item || (await itemRole(ctx, userId, ref.type, item)) !== "owner")
      notFound();
  }
}

/** Mes souvenirs visibles : ni brouillons, ni masqués. Du plus récent au plus ancien. */
export async function myVisibleMoments(ctx: Ctx, userId: Id<"users">) {
  const moments = await ctx.db
    .query("moments")
    .withIndex("by_creator_happened", (q) => q.eq("creator_id", userId))
    .order("desc")
    .take(MAX_SCAN);
  return moments.filter(isOpenToGuests);
}

/** Les souvenirs que d'autres m'ont ouverts. */
export async function sharedMoments(ctx: Ctx, userId: Id<"users">) {
  const shares = await ctx.db
    .query("shares")
    .withIndex("by_user", (q) =>
      q.eq("user_id", userId).eq("item_type", "moment"),
    )
    .order("desc")
    .take(MAX_SCAN);
  const ids = [...new Set(shares.map((s) => s.item_id))];
  const moments = await Promise.all(ids.map((id) => getMoment(ctx, id)));
  return moments.filter((m) => m !== null).filter(isOpenToGuests);
}

/** Les comptes qui peuvent ouvrir ce souvenir, propriétaire compris. */
export async function audienceOf(
  ctx: Ctx,
  moment: Doc<"moments">,
): Promise<Id<"users">[]> {
  if (!isOpenToGuests(moment)) return [moment.creator_id];
  const shares = await ctx.db
    .query("shares")
    .withIndex("by_item_user", (q) => q.eq("item_id", moment._id))
    .collect();
  return [...new Set([moment.creator_id, ...shares.map((s) => s.user_id)])];
}
