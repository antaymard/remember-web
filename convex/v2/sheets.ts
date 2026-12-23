import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import {
  getItem,
  isOpenToGuests,
  itemRole,
  MAX_SCAN,
  notFound,
  requireUser,
  TABLES,
  type Item,
} from "../model/access";
import { momentCard, sheetCard } from "../model/cards";
import { connectionsOf } from "../model/links";
import { setMedias } from "../model/medias";
import { profileOf } from "../model/people";
import { removeItem } from "../model/remove";
import { searchTextOf } from "../model/text";
import { locationValidator } from "../model/validators";
import { flexibleDateTime } from "../schema";

// Les fiches : personnes, lieux et objets (« Mon monde »).

const sheetTypeValidator = v.union(
  v.literal("person"),
  v.literal("place"),
  v.literal("thing"),
);
type SheetType = "person" | "place" | "thing";

const sheetRefValidator = v.union(
  v.object({ type: v.literal("person"), _id: v.id("persons") }),
  v.object({ type: v.literal("place"), _id: v.id("places") }),
  v.object({ type: v.literal("thing"), _id: v.id("things") }),
);

const commonArgs = {
  description: v.optional(v.string()),
  media_ids: v.optional(v.array(v.id("medias"))),
  status: v.optional(v.union(v.literal("unfinished"), v.literal("completed"))),
};
const dateArg = v.optional(v.union(flexibleDateTime, v.null()));

/** null vide un champ ; undefined le laisse tel quel (il est retiré du patch). */
function cleared(fields: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, value === null ? undefined : value]),
  );
}

async function ownSheet(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: SheetType,
  id: string,
): Promise<Item> {
  const item = await getItem(ctx, type, id);
  if (!item || item.creator_id !== userId) return notFound();
  return item;
}

/** Après l'écriture d'une fiche : médias, texte de recherche, dates de suivi. */
async function finish(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: SheetType,
  id: Id<"persons"> | Id<"places"> | Id<"things">,
  mediaIds: Id<"medias">[] | undefined,
) {
  if (mediaIds) await setMedias(ctx, { ownerId: userId, type, id, mediaIds });
  const item = await ctx.db.get(id);
  if (!item) return;
  const now = Date.now();
  await ctx.db.patch(id, {
    ...(mediaIds && { media_ids: mediaIds }),
    search_text: searchTextOf(sheetCard(type, item).title, item.description),
    updated_at: now,
    v2_edited_at: now,
  });
}

export const savePerson = mutation({
  args: {
    _id: v.optional(v.id("persons")),
    firstname: v.string(), // Ou le nom qu'on lui donne : « Papy »
    lastname: v.optional(v.string()),
    type: v.optional(v.union(v.literal("human"), v.literal("animal"))),
    gender: v.optional(v.string()),
    relation_type: v.optional(v.string()),
    relation_name: v.optional(v.string()),
    birth_date: dateArg,
    death_date: dateArg,
    first_met: dateArg,
    last_seen: dateArg,
    ...commonArgs,
  },
  handler: async (ctx, { _id, media_ids, ...args }): Promise<Id<"persons">> => {
    const userId = await requireUser(ctx);
    if (!args.firstname.trim()) throw new ConvexError("Il manque un nom.");
    let id = _id;
    if (id) await ownSheet(ctx, userId, "person", id);
    else
      id = await ctx.db.insert("persons", {
        firstname: args.firstname,
        lastname: "",
        type: "human",
        status: "completed",
        creator_id: userId,
      });
    await ctx.db.patch(id, cleared(args));
    await finish(ctx, userId, "person", id, media_ids);
    return id;
  },
});

export const savePlace = mutation({
  args: {
    _id: v.optional(v.id("places")),
    title: v.string(),
    location: v.optional(v.union(locationValidator, v.null())),
    start_date: dateArg,
    end_date: dateArg,
    no_longer_exists: v.optional(v.boolean()),
    ...commonArgs,
  },
  handler: async (ctx, { _id, media_ids, ...args }): Promise<Id<"places">> => {
    const userId = await requireUser(ctx);
    if (!args.title.trim()) throw new ConvexError("Il manque un nom.");
    let id = _id;
    if (id) await ownSheet(ctx, userId, "place", id);
    else
      id = await ctx.db.insert("places", {
        title: args.title,
        status: "completed",
        creator_id: userId,
      });
    await ctx.db.patch(id, cleared(args));
    await finish(ctx, userId, "place", id, media_ids);
    return id;
  },
});

export const saveThing = mutation({
  args: {
    _id: v.optional(v.id("things")),
    title: v.string(),
    type: v.optional(
      v.union(
        v.literal("physical"),
        v.literal("music"),
        v.literal("film"),
        v.literal("book"),
        v.literal("game"),
        v.literal("interest"),
        v.literal("personality"),
        v.literal("exhibition"),
      ),
    ),
    first_met: dateArg,
    last_seen: dateArg,
    ...commonArgs,
  },
  handler: async (ctx, { _id, media_ids, ...args }): Promise<Id<"things">> => {
    const userId = await requireUser(ctx);
    if (!args.title.trim()) throw new ConvexError("Il manque un nom.");
    let id = _id;
    if (id) await ownSheet(ctx, userId, "thing", id);
    else
      id = await ctx.db.insert("things", {
        title: args.title,
        type: "physical",
        status: "completed",
        creator_id: userId,
      });
    await ctx.db.patch(id, cleared(args));
    await finish(ctx, userId, "thing", id, media_ids);
    return id;
  },
});

/** Mes fiches d'un type, brouillons compris (voir `status`). */
export const list = query({
  args: { type: sheetTypeValidator },
  handler: async (ctx, { type }) => {
    const userId = await requireUser(ctx);
    const items = await ctx.db
      .query(TABLES[type])
      .withIndex("by_creator", (q) => q.eq("creator_id", userId))
      .take(MAX_SCAN);
    return items
      .map((item) => sheetCard(type, item))
      .sort((a, b) => a.title.localeCompare(b.title, "fr"));
  },
});

/** Une fiche, ses souvenirs et ce à quoi elle est reliée. */
export const get = query({
  args: { ref: sheetRefValidator },
  handler: async (ctx, { ref }) => {
    const userId = await requireUser(ctx);
    const item = await getItem(ctx, ref.type, ref._id);
    const role = item && (await itemRole(ctx, userId, ref.type, item));
    if (!item || !role) return notFound();

    if (role === "guest") {
      return {
        role,
        card: sheetCard(ref.type, item),
        media_ids: item.media_ids ?? [],
        author: await profileOf(ctx, item.creator_id),
        details: null,
        account: null,
        moments: [],
        related: [],
      };
    }

    const moments: Doc<"moments">[] = [];
    const related = [];
    for (const connection of await connectionsOf(ctx, ref._id)) {
      const other = await getItem(ctx, connection.type, connection.id);
      if (!other) continue;
      if (connection.type === "moment") {
        const moment = other as Doc<"moments">;
        if (isOpenToGuests(moment)) moments.push(moment);
      } else related.push(sheetCard(connection.type, other));
    }
    moments.sort((a, b) => (b.happened_at ?? 0) - (a.happened_at ?? 0));

    const linkedUserId =
      ref.type === "person"
        ? (item as Doc<"persons">).linked_user_id
        : undefined;
    return {
      role,
      card: sheetCard(ref.type, item),
      media_ids: item.media_ids ?? [],
      author: await profileOf(ctx, item.creator_id),
      details: detailsOf(ref.type, item),
      account: linkedUserId ? await profileOf(ctx, linkedUserId) : null,
      moments: await Promise.all(
        moments.map((m) => momentCard(ctx, userId, m)),
      ),
      related,
    };
  },
});

/** Les champs propres à chaque type, pour l'affichage et la modification. */
function detailsOf(type: SheetType, item: Item) {
  if (type === "person") {
    const p = item as Doc<"persons">;
    return {
      type: "person" as const,
      firstname: p.firstname,
      lastname: p.lastname,
      kind: p.type,
      gender: p.gender,
      relation_type: p.relation_type,
      relation_name: p.relation_name,
      birth_date: p.birth_date,
      death_date: p.death_date,
      first_met: p.first_met,
      last_seen: p.last_seen,
      share_all_moments: p.share_all_moments ?? false,
    };
  }
  if (type === "place") {
    const p = item as Doc<"places">;
    return {
      type: "place" as const,
      location: p.location,
      start_date: p.start_date,
      end_date: p.end_date,
      no_longer_exists: p.no_longer_exists ?? false,
    };
  }
  const t = item as Doc<"things">;
  return {
    type: "thing" as const,
    kind: t.type,
    first_met: t.first_met,
    last_seen: t.last_seen,
  };
}

/** Définitif. Les souvenirs qui la citaient restent, sans le lien. */
export const remove = mutation({
  args: { ref: sheetRefValidator },
  handler: async (ctx, { ref }) => {
    const userId = await requireUser(ctx);
    const item = await ownSheet(ctx, userId, ref.type, ref._id);
    await removeItem(ctx, ref.type, item);
  },
});
