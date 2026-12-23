import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { query } from "../_generated/server";
import {
  getItem,
  MAX_SCAN,
  myVisibleMoments,
  readMoment,
  requireOwnItems,
  requireUser,
  sharedMoments,
  type Ctx,
} from "../model/access";
import { momentCard, sheetCard, itemName } from "../model/cards";
import { distanceKm, pointOf } from "../model/geo";
import { linksFrom, linksTo } from "../model/links";
import { seededRandom, shuffle } from "../model/random";
import { normalize } from "../model/text";
import {
  itemRefValidator,
  weatherConditionValidator,
  type ItemType,
} from "../model/validators";

// Se promener dans sa mémoire : retrouver, ou se laisser porter.

type Moment = Doc<"moments">;

export const filtersValidator = v.object({
  text: v.optional(v.string()),
  person_ids: v.optional(v.array(v.id("persons"))), // tous présents
  place_ids: v.optional(v.array(v.id("places"))), // l'un ou l'autre
  thing_ids: v.optional(v.array(v.id("things"))),
  near: v.optional(
    v.object({
      latitude: v.number(),
      longitude: v.number(),
      radius_km: v.number(),
    }),
  ),
  from: v.optional(v.number()),
  to: v.optional(v.number()),
  months: v.optional(v.array(v.number())), // Été : [6, 7, 8]
  themes: v.optional(v.array(v.string())),
  weather: v.optional(v.array(weatherConditionValidator)),
  valence: v.optional(v.object({ min: v.number(), max: v.number() })),
  include_shared: v.optional(v.boolean()), // Oui par défaut
});
export type Filters = Infer<typeof filtersValidator>;

/** Ce qui se vérifie sur le souvenir lui-même. */
function matches(moment: Moment, filters: Filters, isMine: boolean): boolean {
  const { near, months, themes, weather, valence } = filters;
  const at = moment.happened_at;
  if (filters.from !== undefined && (at ?? -Infinity) < filters.from)
    return false;
  if (filters.to !== undefined && (at ?? Infinity) > filters.to) return false;
  if (months?.length) {
    const month = moment.date_time_in?.month;
    if (!month || !months.includes(month)) return false;
  }
  if (near) {
    const point = pointOf(moment.location);
    if (!point || distanceKm(point, near) > near.radius_km) return false;
  }
  if (weather?.length) {
    if (!moment.weather || !weather.includes(moment.weather.condition))
      return false;
  }
  // Thèmes et émotion appartiennent à l'auteur.
  if (themes?.length) {
    const own = isMine ? (moment.themes ?? []) : [];
    if (!themes.map(normalize).some((t) => own.includes(t))) return false;
  }
  if (valence) {
    const own = isMine ? moment.emotion?.valence : undefined;
    if (own === undefined || own < valence.min || own > valence.max)
      return false;
  }
  if (filters.text) {
    // Pour un souvenir partagé, le texte de recherche contiendrait les thèmes.
    const haystack = isMine
      ? (moment.search_text ?? "")
      : normalize(`${moment.title} ${moment.description ?? ""}`);
    if (!normalize(filters.text).split(" ").every((w) => haystack.includes(w)))
      return false;
  }
  return true;
}

/** Les comptes liés à un souvenir : son auteur et les présents qui en ont un. */
async function accountsIn(ctx: Ctx, moment: Moment) {
  const accounts = new Set<string>([moment.creator_id]);
  for (const link of await linksFrom(ctx, moment._id, "present")) {
    const person = await getItem(ctx, "person", link.to_id);
    const account = person && (person as Doc<"persons">).linked_user_id;
    if (account) accounts.add(account);
  }
  return accounts;
}

export const search = query({
  args: { filters: filtersValidator },
  handler: async (ctx, { filters }) => {
    const userId = await requireUser(ctx);
    const { person_ids = [], place_ids = [], thing_ids = [] } = filters;
    await requireOwnItems(ctx, userId, [
      ...person_ids.map((_id) => ({ type: "person" as const, _id })),
      ...place_ids.map((_id) => ({ type: "place" as const, _id })),
      ...thing_ids.map((_id) => ({ type: "thing" as const, _id })),
    ]);
    const momentsLinkedTo = async (id: string) =>
      new Set((await linksTo(ctx, id)).map((l) => l.from_id));

    const byPerson = await Promise.all(person_ids.map(momentsLinkedTo));
    const byPlace = await Promise.all(place_ids.map(momentsLinkedTo));
    const byThing = await Promise.all(thing_ids.map(momentsLinkedTo));

    const mine = (await myVisibleMoments(ctx, userId)).filter(
      (m) =>
        matches(m, filters, true) &&
        byPerson.every((ids) => ids.has(m._id)) &&
        (byPlace.length === 0 || byPlace.some((ids) => ids.has(m._id))) &&
        (byThing.length === 0 || byThing.some((ids) => ids.has(m._id))),
    );

    // Les souvenirs des autres ne pointent pas vers mes lieux ni mes objets,
    // mais je peux y retrouver quelqu'un par son compte.
    const shared: Moment[] = [];
    if (
      filters.include_shared !== false &&
      place_ids.length === 0 &&
      thing_ids.length === 0
    ) {
      const persons = await Promise.all(person_ids.map((id) => ctx.db.get(id)));
      const accounts = persons.map((p) => p?.linked_user_id);
      if (accounts.every((a) => a !== undefined)) {
        for (const moment of await sharedMoments(ctx, userId)) {
          if (!matches(moment, filters, false)) continue;
          if (accounts.length > 0) {
            const inside = await accountsIn(ctx, moment);
            if (!accounts.every((a) => inside.has(a))) continue;
          }
          shared.push(moment);
        }
      }
    }

    const found = [...mine, ...shared].sort(
      (a, b) => (b.happened_at ?? -Infinity) - (a.happened_at ?? -Infinity),
    );
    return {
      total: found.length,
      items: await Promise.all(
        found.slice(0, 500).map((m) => momentCard(ctx, userId, m)),
      ),
    };
  },
});

/** Les thèmes de mes souvenirs, du plus fréquent au plus rare. */
export const themes = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const counts = new Map<string, number>();
    for (const moment of await myVisibleMoments(ctx, userId))
      for (const theme of moment.themes ?? [])
        counts.set(theme, (counts.get(theme) ?? 0) + 1);
    return [...counts]
      .map(([theme, count]) => ({ theme, count }))
      .sort((a, b) => b.count - a.count);
  },
});

/**
 * Ce qui remonte à la surface, tiré au sort. Avec la météo du moment, les
 * souvenirs du même temps remontent d'abord (« Il pleut. Comme ce jour-là. »).
 * Garder la même graine garde le même tirage.
 */
export const surface = query({
  args: {
    seed: v.number(),
    count: v.number(),
    weather: v.optional(weatherConditionValidator),
    include_sheets: v.optional(v.boolean()),
  },
  handler: async (ctx, { seed, count, weather, include_sheets }) => {
    const userId = await requireUser(ctx);
    const random = seededRandom(seed);
    const limit = Math.min(Math.max(1, Math.floor(count)), 50);
    const moments = shuffle(
      [
        ...(await myVisibleMoments(ctx, userId)),
        ...(await sharedMoments(ctx, userId)),
      ],
      random,
    );
    if (weather)
      moments.sort(
        (a, b) =>
          Number(b.weather?.condition === weather) -
          Number(a.weather?.condition === weather),
      );

    // Quelques lieux et objets se glissent parmi les souvenirs.
    const sheets = [];
    if (include_sheets) {
      for (const [type, table] of [
        ["place", "places"],
        ["thing", "things"],
      ] as const) {
        const items = await ctx.db
          .query(table)
          .withIndex("by_creator_and_status", (q) =>
            q.eq("creator_id", userId).eq("status", "completed"),
          )
          .take(MAX_SCAN);
        for (const item of items) sheets.push(sheetCard(type, item));
      }
    }
    const pickedSheets = shuffle(sheets, random).slice(
      0,
      Math.max(Math.floor(limit / 4), limit - moments.length),
    );
    const cards = await Promise.all(
      moments
        .slice(0, limit - pickedSheets.length)
        .map((m) => momentCard(ctx, userId, m)),
    );
    return weather
      ? [...cards, ...pickedSheets]
      : shuffle([...cards, ...pickedSheets], random);
  },
});

/** « Il y a un an, ce soir ». L'appelant donne sa date locale. */
export const onThisDay = query({
  args: { year: v.number(), month: v.number(), day: v.number() },
  handler: async (ctx, { year, month, day }) => {
    const userId = await requireUser(ctx);
    const pad = (n: number) => String(n).padStart(2, "0");
    const monthDay = `${pad(month)}-${pad(day)}`;
    const moments = (await myVisibleMoments(ctx, userId)).filter(
      (m) => m.month_day === monthDay && (m.date_time_in?.year ?? year) < year,
    );
    return await Promise.all(
      moments.map(async (m) => ({
        years_ago: year - (m.date_time_in?.year ?? year),
        moment: await momentCard(ctx, userId, m),
      })),
    );
  },
});

interface Reason {
  kind:
    | "same_story"
    | ItemType
    | "theme"
    | "same_day"
    | "weather"
    | "chance";
  label: string | null;
}

/**
 * La plongée : depuis un souvenir ou une fiche, quelques souvenirs voisins,
 * chacun avec sa raison. On varie les raisons, et la dernière place est
 * laissée au hasard. Sans point de départ, tout est tiré au sort.
 */
export const dive = query({
  args: {
    from: v.optional(itemRefValidator),
    seed: v.number(),
    exclude: v.optional(v.array(v.id("moments"))),
    count: v.optional(v.number()),
  },
  handler: async (ctx, { from, seed, exclude = [], count = 4 }) => {
    const userId = await requireUser(ctx);
    const random = seededRandom(seed);
    const limit = Math.min(Math.max(1, Math.floor(count)), 12);
    const excluded = new Set<string>([...exclude, ...(from ? [from._id] : [])]);
    const candidates = new Map(
      shuffle(
        [
          ...(await myVisibleMoments(ctx, userId)),
          ...(await sharedMoments(ctx, userId)),
        ].filter((m) => !excluded.has(m._id)),
        random,
      ).map((m) => [m._id as string, m]),
    );

    const reasons = from
      ? await reasonsFrom(ctx, userId, from, [...candidates.values()])
      : [];
    const picked: { moment: Moment; why: Reason }[] = [];
    const pick = (id: string, why: Reason) => {
      const moment = candidates.get(id);
      if (!moment) return false;
      candidates.delete(id);
      picked.push({ moment, why });
      return true;
    };

    // Un souvenir par raison, en faisant le tour, jusqu'à l'avant-dernière place.
    const pools = shuffle(reasons, random).map(({ why, ids }) => ({
      why,
      ids: shuffle(ids, random),
    }));
    pools.sort(
      (a, b) =>
        Number(b.why.kind === "same_story") - Number(a.why.kind === "same_story"),
    );
    const linkedPlaces = limit > 1 ? limit - 1 : 1;
    while (picked.length < linkedPlaces && pools.some((p) => p.ids.length > 0)) {
      for (const pool of pools) {
        if (picked.length >= linkedPlaces) break;
        while (pool.ids.length > 0 && !pick(pool.ids.pop() ?? "", pool.why));
      }
    }
    for (const id of [...candidates.keys()]) {
      if (picked.length >= limit) break;
      pick(id, { kind: "chance", label: null });
    }
    return await Promise.all(
      picked.map(async ({ moment, why }) => ({
        why,
        moment: await momentCard(ctx, userId, moment),
      })),
    );
  },
});

async function reasonsFrom(
  ctx: Ctx,
  userId: Id<"users">,
  from: Infer<typeof itemRefValidator>,
  candidates: Moment[],
): Promise<{ why: Reason; ids: string[] }[]> {
  const reasons: { why: Reason; ids: string[] }[] = [];
  const add = (why: Reason, ids: string[]) => {
    if (ids.length > 0) reasons.push({ why, ids });
  };
  const throughItem = async (type: ItemType, id: string) => {
    const item = await getItem(ctx, type, id);
    if (!item || item.creator_id !== userId) return;
    const ids = (await linksTo(ctx, id)).map((l) => l.from_id);
    add({ kind: type, label: itemName(type, item) }, [...new Set(ids)]);
  };

  if (from.type !== "moment") {
    await requireOwnItems(ctx, userId, [from]);
    await throughItem(from.type, from._id);
    return reasons;
  }

  const { moment, role } = await readMoment(ctx, userId, from._id);
  for (const link of await linksFrom(ctx, moment._id)) {
    if (link.to_type === "moment")
      add({ kind: "moment", label: null }, [link.to_id]);
    else await throughItem(link.to_type, link.to_id);
  }
  const member = await ctx.db
    .query("story_members")
    .withIndex("by_moment", (q) => q.eq("moment_id", moment._id))
    .unique();
  if (member) {
    const members = await ctx.db
      .query("story_members")
      .withIndex("by_story", (q) => q.eq("story_id", member.story_id))
      .collect();
    add(
      { kind: "same_story", label: null },
      members.map((m) => m.moment_id),
    );
  }
  const mine = candidates.filter((m) => m.creator_id === userId);
  if (role === "owner")
    for (const theme of moment.themes ?? [])
      add(
        { kind: "theme", label: theme },
        mine.filter((m) => m.themes?.includes(theme)).map((m) => m._id),
      );
  if (moment.month_day)
    add(
      { kind: "same_day", label: moment.month_day },
      candidates
        .filter((m) => m.month_day === moment.month_day)
        .map((m) => m._id),
    );
  if (moment.weather) {
    const { condition } = moment.weather;
    add(
      { kind: "weather", label: condition },
      candidates
        .filter((m) => m.weather?.condition === condition)
        .map((m) => m._id),
    );
  }
  return reasons;
}
