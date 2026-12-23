import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { notFound, readMoment, requireUser, type Ctx } from "../model/access";
import { ageAt, endOf, startOf } from "../model/dates";
import { presentPersons } from "../model/links";
import { nameFor, personName } from "../model/people";
import { flexibleDateTime } from "../schema";

// Contextes de vie : des périodes (emploi, études) ou des jalons (naissance).

async function contextsOf(
  ctx: Ctx,
  ownerId: Id<"users">,
  personId: Id<"persons"> | undefined,
) {
  return await ctx.db
    .query("life_contexts")
    .withIndex("by_owner_person", (q) =>
      q.eq("owner_id", ownerId).eq("person_id", personId),
    )
    .collect();
}

/** Ceux d'une de mes fiches personne, ou les miens sans person_id. */
export const list = query({
  args: { person_id: v.optional(v.id("persons")) },
  handler: async (ctx, { person_id }) => {
    const userId = await requireUser(ctx);
    return await contextsOf(ctx, userId, person_id);
  },
});

export const save = mutation({
  args: {
    _id: v.optional(v.id("life_contexts")),
    person_id: v.optional(v.id("persons")),
    kind: v.union(v.literal("period"), v.literal("milestone")),
    label: v.string(),
    start: flexibleDateTime,
    end: v.optional(flexibleDateTime),
    is_private: v.optional(v.boolean()), // Privé tant qu'on ne dit rien
  },
  handler: async (ctx, { _id, ...args }): Promise<Id<"life_contexts">> => {
    const userId = await requireUser(ctx);
    if (args.person_id) {
      const person = await ctx.db.get(args.person_id);
      if (person?.creator_id !== userId) return notFound();
    }
    const label = args.label.trim();
    if (!label) throw new ConvexError("Il manque un intitulé.");
    const start_at = startOf(args.start);
    if (start_at === undefined)
      throw new ConvexError("Il manque l’année de début.");
    const end = args.kind === "period" ? args.end : undefined;
    const end_at = endOf(args.kind === "period" ? end : args.start);
    if (end_at !== undefined && end_at < start_at)
      throw new ConvexError("La fin précède le début.");

    const existing = _id ? await ctx.db.get(_id) : null;
    if (_id && existing?.owner_id !== userId) return notFound();
    const context = {
      owner_id: userId,
      person_id: args.person_id,
      kind: args.kind,
      label,
      start: args.start,
      end,
      start_at,
      end_at,
      is_private: args.is_private ?? existing?.is_private ?? true,
    };
    if (!existing) return await ctx.db.insert("life_contexts", context);
    await ctx.db.replace(existing._id, context);
    return existing._id;
  },
});

export const remove = mutation({
  args: { _id: v.id("life_contexts") },
  handler: async (ctx, { _id }) => {
    const userId = await requireUser(ctx);
    const context = await ctx.db.get(_id);
    if (context?.owner_id !== userId) return notFound();
    await ctx.db.delete(_id);
  },
});

type Context = Doc<"life_contexts">;

/** Ce qui était en cours, et le jalon le plus proche avant et après. */
function situate(contexts: Context[], at: number, viewerId: Id<"users">) {
  const visible = contexts.filter(
    (c) => !c.is_private || c.owner_id === viewerId,
  );
  const show = (c: Context | undefined) =>
    c
      ? {
          _id: c._id,
          kind: c.kind,
          label: c.label,
          start: c.start,
          end: c.end ?? null,
          is_private: c.is_private,
          // Négatif : avant le souvenir.
          offset_ms: c.start_at - at,
        }
      : null;
  const milestones = visible
    .filter((c) => c.kind === "milestone")
    .sort((a, b) => a.start_at - b.start_at);
  return {
    current: visible
      .filter(
        (c) =>
          c.kind === "period" && c.start_at <= at && (c.end_at ?? at) >= at,
      )
      .map(show),
    previous: show(milestones.filter((c) => c.start_at <= at).at(-1)),
    next: show(milestones.find((c) => c.start_at > at)),
  };
}

/** Où en était chacun à la date du souvenir. */
export const atMoment = query({
  args: { moment_id: v.id("moments") },
  handler: async (ctx, { moment_id }) => {
    const userId = await requireUser(ctx);
    const { moment, role } = await readMoment(ctx, userId, moment_id);
    const at = moment.happened_at;
    if (at === undefined) return [];
    const authorId = moment.creator_id;
    const isOwner = role === "owner";

    const author = await ctx.db.get(authorId);
    const people = [
      {
        is_me: isOwner,
        name: isOwner ? null : await nameFor(ctx, userId, authorId),
        age: isOwner ? (ageAt(author?.birth_date, at) ?? null) : null,
        ...situate(await contextsOf(ctx, authorId, undefined), at, userId),
      },
    ];
    for (const { person } of await presentPersons(ctx, moment_id)) {
      const account = person.linked_user_id;
      const contexts = await contextsOf(ctx, authorId, person._id);
      // S'il a un compte, ce qu'il dit publiquement de lui-même compte aussi.
      if (account && account !== authorId)
        contexts.push(...(await contextsOf(ctx, account, undefined)));
      people.push({
        is_me: account === userId,
        name: personName(person),
        age: isOwner ? (ageAt(person.birth_date, at) ?? null) : null,
        ...situate(contexts, at, userId),
      });
    }
    return people;
  },
});
