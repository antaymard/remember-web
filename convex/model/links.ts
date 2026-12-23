import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { getItem, type Ctx } from "./access";
import type { ItemRef, ItemType, LinkKind } from "./validators";

export async function linksFrom(ctx: Ctx, fromId: string, kind?: LinkKind) {
  return await ctx.db
    .query("links")
    .withIndex("by_from", (q) =>
      kind ? q.eq("from_id", fromId).eq("kind", kind) : q.eq("from_id", fromId),
    )
    .collect();
}

export async function linksTo(ctx: Ctx, toId: string, kind?: LinkKind) {
  return await ctx.db
    .query("links")
    .withIndex("by_to", (q) =>
      kind ? q.eq("to_id", toId).eq("kind", kind) : q.eq("to_id", toId),
    )
    .collect();
}

/** Remplace les liens d'un type donné, sans toucher à ceux qui restent. */
export async function setLinks(
  ctx: MutationCtx,
  args: {
    ownerId: Id<"users">;
    from: ItemRef;
    kind: LinkKind;
    to: ItemRef[];
    createdAt?: number;
  },
) {
  const existing = await linksFrom(ctx, args.from._id, args.kind);
  const wanted = new Map(args.to.map((ref) => [ref._id as string, ref]));
  for (const link of existing) {
    if (!wanted.delete(link.to_id)) await ctx.db.delete(link._id);
  }
  for (const ref of wanted.values()) {
    await ctx.db.insert("links", {
      owner_id: args.ownerId,
      kind: args.kind,
      from_type: args.from.type,
      from_id: args.from._id,
      to_type: ref.type,
      to_id: ref._id,
      created_at: args.createdAt ?? Date.now(),
    });
  }
}

/** Tout ce qui touche cette fiche, dans les deux sens, sans doublon. */
export async function connectionsOf(ctx: Ctx, id: string) {
  const [out, back] = await Promise.all([linksFrom(ctx, id), linksTo(ctx, id)]);
  const connections = new Map<
    string,
    { type: ItemType; id: string; kinds: LinkKind[] }
  >();
  const add = (type: ItemType, otherId: string, kind: LinkKind) => {
    const known = connections.get(otherId);
    if (known) known.kinds.push(kind);
    else connections.set(otherId, { type, id: otherId, kinds: [kind] });
  };
  for (const link of out) add(link.to_type, link.to_id, link.kind);
  for (const link of back) add(link.from_type, link.from_id, link.kind);
  return [...connections.values()];
}

export async function presentPersons(
  ctx: Ctx,
  momentId: Id<"moments">,
): Promise<{ link: Doc<"links">; person: Doc<"persons"> }[]> {
  const links = await linksFrom(ctx, momentId, "present");
  const result = [];
  for (const link of links) {
    const person = await getItem(ctx, "person", link.to_id);
    if (person) result.push({ link, person: person as Doc<"persons"> });
  }
  return result;
}
