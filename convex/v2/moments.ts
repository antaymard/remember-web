import { ConvexError, v, type ObjectType } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
} from "../_generated/server";
import {
  getItem,
  itemRole,
  momentRole,
  ownMoment,
  readMoment,
  requireOwnItems,
  requireUser,
  sharedMoments,
  type Ctx,
} from "../model/access";
import { momentCard, sheetCard, type SheetCard } from "../model/cards";
import { monthDayOf, startOf } from "../model/dates";
import { connectionsOf, linksFrom, setLinks } from "../model/links";
import { setMedias } from "../model/medias";
import { nameFor, personName, profileOf } from "../model/people";
import { removeItem } from "../model/remove";
import { settingsOf } from "../model/settings";
import { announceShares, sharesOf, syncAutoShares } from "../model/shares";
import { blocksToText, cleanThemes, searchTextOf } from "../model/text";
import {
  blocksValidator,
  emotionValidator,
  locationValidator,
  weatherValidator,
  type Block,
  type ItemRef,
} from "../model/validators";
import { flexibleDateTime } from "../schema";

// Pour les champs effaçables : absent = inchangé, null = vidé.
const clearable = <T extends Parameters<typeof v.union>[0]>(validator: T) =>
  v.optional(v.union(validator, v.null()));

const contentArgs = {
  title: v.optional(v.string()),
  blocks: v.optional(blocksValidator),
  date_time_in: clearable(flexibleDateTime),
  location: clearable(locationValidator),
  emotion: clearable(emotionValidator),
  weather: clearable(weatherValidator),
  themes: v.optional(v.array(v.string())),
  person_ids: v.optional(v.array(v.id("persons"))),
  place_id: clearable(v.id("places")),
  thing_ids: v.optional(v.array(v.id("things"))),
  is_secret: v.optional(v.boolean()),
  share_with_present: v.optional(v.boolean()),
  status: v.optional(v.union(v.literal("unfinished"), v.literal("completed"))),
};
type Content = ObjectType<typeof contentArgs>;

export const create = mutation({
  args: contentArgs,
  handler: async (ctx, args): Promise<Id<"moments">> => {
    const userId = await requireUser(ctx);
    const settings = await settingsOf(ctx, userId);
    const momentId = await ctx.db.insert("moments", {
      title: "",
      status: "unfinished",
      creator_id: userId,
    });
    await write(ctx, userId, momentId, {
      share_with_present: settings.share_with_present_by_default,
      status: "completed",
      ...args,
    });
    return momentId;
  },
});

/** Ne change que les champs envoyés. */
export const update = mutation({
  args: { _id: v.id("moments"), ...contentArgs },
  handler: async (ctx, { _id, ...content }) => {
    const userId = await requireUser(ctx);
    await ownMoment(ctx, userId, _id);
    await write(ctx, userId, _id, content);
  },
});

async function write(
  ctx: MutationCtx,
  userId: Id<"users">,
  _id: Id<"moments">,
  content: Content,
) {
  const before = await ctx.db.get(_id);
  if (!before) return;
  const now = Date.now();
  const self: ItemRef = { type: "moment", _id };
  const patch: Partial<Doc<"moments">> = { updated_at: now, v2_edited_at: now };

  if (content.title !== undefined) patch.title = content.title.trim();
  if (content.status !== undefined) patch.status = content.status;
  if (content.is_secret !== undefined) patch.is_secret = content.is_secret;
  if (content.themes !== undefined) patch.themes = cleanThemes(content.themes);
  if (content.location !== undefined)
    patch.location = content.location ?? undefined;
  if (content.emotion !== undefined) {
    const e = content.emotion;
    if (e && (Math.abs(e.valence) > 1 || e.intensity < 0 || e.intensity > 1))
      throw new ConvexError("Émotion invalide.");
    patch.emotion = e ?? undefined;
  }
  if (content.weather !== undefined)
    patch.weather = content.weather ?? undefined;
  if (content.date_time_in !== undefined) {
    const date = content.date_time_in ?? undefined;
    patch.date_time_in = date;
    patch.happened_at = startOf(date);
    patch.month_day = monthDayOf(date);
  }

  if (content.blocks !== undefined) {
    const refs = refsIn(content.blocks);
    await requireOwnItems(ctx, userId, refs);
    const mediaIds = mediasIn(content.blocks);
    await setMedias(ctx, {
      ownerId: userId,
      type: "moment",
      id: _id,
      mediaIds,
    });
    await setLinks(ctx, {
      ownerId: userId,
      from: self,
      kind: "mentioned",
      to: refs.filter((ref) => ref._id !== _id),
    });
    patch.blocks = content.blocks;
    patch.media_ids = mediaIds;
    patch.description = blocksToText(content.blocks);
  }
  if (content.person_ids !== undefined) {
    const to = content.person_ids.map((id): ItemRef => ({ type: "person", _id: id }));
    await requireOwnItems(ctx, userId, to);
    await setLinks(ctx, { ownerId: userId, from: self, kind: "present", to });
    patch.present_persons = [...new Set(content.person_ids)];
  }
  if (content.place_id !== undefined) {
    const to: ItemRef[] = content.place_id
      ? [{ type: "place", _id: content.place_id }]
      : [];
    await requireOwnItems(ctx, userId, to);
    await setLinks(ctx, { ownerId: userId, from: self, kind: "located", to });
  }
  if (content.thing_ids !== undefined) {
    const to = content.thing_ids.map((id): ItemRef => ({ type: "thing", _id: id }));
    await requireOwnItems(ctx, userId, to);
    await setLinks(ctx, { ownerId: userId, from: self, kind: "features", to });
  }
  if (
    content.share_with_present !== undefined &&
    content.share_with_present !== (before.is_shared_with_present_persons ?? false)
  ) {
    patch.is_shared_with_present_persons = content.share_with_present;
    patch.share_with_present_at = content.share_with_present ? now : undefined;
  }

  patch.search_text = searchTextOf(
    patch.title ?? before.title,
    patch.description ?? before.description,
    ...(patch.themes ?? before.themes ?? []),
  );
  await ctx.db.patch(_id, patch);

  const moment = await ctx.db.get(_id);
  if (!moment) return;
  await syncAutoShares(ctx, moment);
  await announceShares(ctx, _id);

  // Un souvenir masqué ne quitte jamais le serveur, même pour l'analyse.
  if (
    (content.blocks !== undefined || content.title !== undefined) &&
    moment.status === "completed" &&
    !moment.is_secret &&
    (await settingsOf(ctx, userId)).ai_analysis
  )
    await ctx.scheduler.runAfter(0, internal.v2.ai.enrich, { moment_id: _id });
}

function refsIn(blocks: Block[]): ItemRef[] {
  return blocks.flatMap((block) =>
    block.type === "text"
      ? block.spans.flatMap((span) => (span.ref ? [span.ref] : []))
      : [],
  );
}

function mediasIn(blocks: Block[]): Id<"medias">[] {
  return [
    ...new Set(blocks.flatMap((b) => (b.type === "medias" ? b.media_ids : []))),
  ];
}

/** Un souvenir avec tout ce qu'il faut pour l'afficher ou le modifier. */
export const get = query({
  args: { _id: v.id("moments") },
  handler: async (ctx, { _id }) => {
    const userId = await requireUser(ctx);
    const { moment, role } = await readMoment(ctx, userId, _id);
    const isOwner = role === "owner";
    const items = await linkedItems(ctx, userId, moment, isOwner);
    const comments = await ctx.db
      .query("comments")
      .withIndex("by_moment", (q) => q.eq("moment_id", _id))
      .collect();

    return {
      ...(await momentCard(ctx, userId, moment)),
      role,
      status: moment.status,
      author: await profileOf(ctx, moment.creator_id),
      // Un invité lit le texte, mais n'accède pas à mes fiches.
      blocks: isOwner
        ? (moment.blocks ?? [])
        : (moment.blocks ?? []).map(withoutRefs),
      medias: await mediaInfos(ctx, moment),
      ...items,
      comments_count: comments.length,
      ...(isOwner && {
        themes: moment.themes ?? [],
        is_secret: moment.is_secret ?? false,
        share_with_present: moment.is_shared_with_present_persons ?? false,
        shared_with_count: new Set(
          (await sharesOf(ctx, _id)).map((s) => s.user_id),
        ).size,
      }),
    };
  },
});

function withoutRefs(block: Block): Block {
  if (block.type !== "text") return block;
  return { ...block, spans: block.spans.map(({ text }) => ({ text })) };
}

async function mediaInfos(ctx: Ctx, moment: Doc<"moments">) {
  const medias = await Promise.all(
    (moment.media_ids ?? []).map((id) => ctx.db.get(id)),
  );
  return medias
    .filter((m) => m !== null)
    .map(({ _id, kind, width, height, taken_at }) => ({
      _id,
      kind,
      width: width ?? null,
      height: height ?? null,
      taken_at: taken_at ?? null,
    }));
}

/** Un invité ne reçoit que le nom d’une fiche qui ne lui est pas ouverte. */
type LinkedSheet = SheetCard | { type: "place" | "thing"; title: string };

async function linkedItems(
  ctx: Ctx,
  userId: Id<"users">,
  moment: Doc<"moments">,
  isOwner: boolean,
) {
  const persons = [];
  const places: LinkedSheet[] = [];
  const things: LinkedSheet[] = [];
  const related = [];
  for (const link of await linksFrom(ctx, moment._id)) {
    const item = await getItem(ctx, link.to_type, link.to_id);
    if (!item) continue;
    if (link.kind === "present") {
      const person = item as Doc<"persons">;
      const account = person.linked_user_id ?? null;
      persons.push(
        isOwner
          ? { ...sheetCard("person", person), user_id: account, is_me: false }
          : {
              title:
                account && account !== userId
                  ? await nameFor(ctx, userId, account)
                  : personName(person),
              user_id: account,
              is_me: account === userId,
            },
      );
    } else if (link.kind === "located" || link.kind === "features") {
      const type = link.to_type === "place" ? "place" : "thing";
      const visible =
        isOwner || (await itemRole(ctx, userId, type, item)) !== null;
      const card = sheetCard(type, item);
      (type === "place" ? places : things).push(
        visible ? card : { type, title: card.title },
      );
    }
  }
  // Un lien libre vaut dans les deux sens.
  if (isOwner) {
    for (const { type, id, kinds } of await connectionsOf(ctx, moment._id)) {
      if (!kinds.includes("related")) continue;
      const item = await getItem(ctx, type, id);
      if (!item || !(await itemRole(ctx, userId, type, item))) continue;
      related.push(
        type === "moment"
          ? await momentCard(ctx, userId, item as Doc<"moments">)
          : sheetCard(type, item),
      );
    }
  }
  return { persons, places, things, related };
}

/** Mes souvenirs, du plus récent au plus ancien (dates inconnues à la fin). */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const userId = await requireUser(ctx);
    const result = await ctx.db
      .query("moments")
      .withIndex("by_creator_happened", (q) => q.eq("creator_id", userId))
      .order("desc")
      .filter((q) =>
        q.and(
          q.eq(q.field("status"), "completed"),
          q.neq(q.field("is_secret"), true),
        ),
      )
      .paginate(paginationOpts);
    return {
      ...result,
      page: await Promise.all(
        result.page.map((m) => momentCard(ctx, userId, m)),
      ),
    };
  },
});

export const listShared = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const moments = await sharedMoments(ctx, userId);
    return await Promise.all(moments.map((m) => momentCard(ctx, userId, m)));
  },
});

export const listDrafts = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const drafts = await ctx.db
      .query("moments")
      .withIndex("by_creator_and_status", (q) =>
        q.eq("creator_id", userId).eq("status", "unfinished"),
      )
      .order("desc")
      .take(100);
    const visible = [];
    for (const draft of drafts)
      if (await momentRole(ctx, userId, draft))
        visible.push(await momentCard(ctx, userId, draft));
    return visible;
  },
});

/** Définitif : à confirmer côté interface. */
export const remove = mutation({
  args: { _id: v.id("moments") },
  handler: async (ctx, { _id }) => {
    const userId = await requireUser(ctx);
    await removeItem(ctx, "moment", await ownMoment(ctx, userId, _id));
  },
});
