import type { Doc, Id } from "../_generated/dataModel";
import { getItem, type Ctx, type Item } from "./access";
import { linksFrom } from "./links";
import { nameFor, personName } from "./people";
import { excerptOf } from "./text";
import type { ItemType } from "./validators";

/** Le résumé d'un souvenir, pour toutes les vues d'accueil et de liste. */
export async function momentCard(
  ctx: Ctx,
  viewerId: Id<"users">,
  moment: Doc<"moments">,
) {
  const isMine = moment.creator_id === viewerId;
  const [located] = await linksFrom(ctx, moment._id, "located");
  const place = located && (await getItem(ctx, "place", located.to_id));
  return {
    type: "moment" as const,
    _id: moment._id,
    title: moment.title,
    excerpt: excerptOf(moment.blocks ?? []) ?? null,
    cover_media_id: moment.media_ids?.[0] ?? null,
    date_time_in: moment.date_time_in ?? null,
    happened_at: moment.happened_at ?? null,
    location: moment.location ?? null,
    place_name: place
      ? (place as Doc<"places">).title
      : (moment.location?.poi_name ?? null),
    weather: moment.weather ?? null,
    // L'émotion est celle de l'auteur : elle ne sort pas de chez lui.
    emotion: isMine ? (moment.emotion ?? null) : null,
    is_mine: isMine,
    author_name: isMine
      ? null
      : await nameFor(ctx, viewerId, moment.creator_id),
  };
}
export type MomentCard = Awaited<ReturnType<typeof momentCard>>;

export function itemName(type: ItemType, item: Item): string {
  return type === "person"
    ? personName(item as Doc<"persons">)
    : (item as Doc<"moments"> | Doc<"places"> | Doc<"things">).title;
}

/** Le résumé d'une fiche personne, lieu ou objet. */
export function sheetCard(type: "person" | "place" | "thing", item: Item) {
  return {
    type,
    _id: item._id as Id<"persons"> | Id<"places"> | Id<"things">,
    title: itemName(type, item),
    excerpt: item.description || null,
    cover_media_id: item.media_ids?.[0] ?? null,
    status: item.status,
  };
}
export type SheetCard = ReturnType<typeof sheetCard>;
