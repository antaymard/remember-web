import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { monthDayOf, startOf } from "./dates";
import { setLinks } from "./links";
import { mediasOf } from "./medias";
import { setShares, syncAutoShares } from "./shares";
import { searchTextOf } from "./text";
import type { Block, ItemRef } from "./validators";

/**
 * Passage du modèle du POC au modèle v2.
 *
 * Les champs du POC ne sont jamais modifiés : on remplit à côté les champs et
 * tables v2. La même fonction sert à la migration et à chaque écriture du POC,
 * et peut être rejouée sans risque. Une fiche modifiée par la v2
 * (v2_edited_at) n'est plus jamais écrasée.
 */

type LegacyMedia = NonNullable<Doc<"moments">["medias"]>[number];
type LegacyTable = "moments" | "persons" | "places" | "things";

/**
 * https://pub-xxx.r2.dev/userId/photo.jpg → userId/photo.jpg
 *
 * Seulement si le fichier est dans le dossier du propriétaire : le POC accepte
 * n'importe quelle URL, et une clé reconnue donne le droit de lire le fichier
 * et de l'effacer.
 */
export function keyFromPublicUrl(
  url: string,
  ownerId: Id<"users">,
): string | undefined {
  const base = process.env.R2_PUBLIC_URL?.replace(/\/+$/, "");
  if (!base || !url.startsWith(`${base}/`)) return undefined;
  const path = url.slice(base.length + 1).split(/[?#]/)[0];
  try {
    const key = decodeURIComponent(path);
    return key.startsWith(`${ownerId}/`) ? key : undefined;
  } catch {
    return undefined;
  }
}

function gpsOf(value: unknown) {
  const gps = value as { latitude?: unknown; longitude?: unknown } | undefined;
  if (typeof gps?.latitude !== "number" || typeof gps.longitude !== "number")
    return undefined;
  return { latitude: gps.latitude, longitude: gps.longitude };
}

function dimensionsOf(value: unknown) {
  const size = value as { width?: unknown; height?: unknown } | undefined;
  return {
    width: typeof size?.width === "number" ? size.width : undefined,
    height: typeof size?.height === "number" ? size.height : undefined,
  };
}

async function syncMedias(
  ctx: MutationCtx,
  ownerId: Id<"users">,
  type: "moment" | "person" | "place" | "thing" | "user",
  id: string,
  medias: LegacyMedia[] | undefined,
): Promise<Id<"medias">[]> {
  const rest = await mediasOf(ctx, id);
  const ids: Id<"medias">[] = [];
  for (const media of medias ?? []) {
    const key = keyFromPublicUrl(media.url, ownerId);
    const index = rest.findIndex((m) =>
      key ? m.key === key : m.external_url === media.url,
    );
    if (index >= 0) {
      ids.push(rest.splice(index, 1)[0]._id);
      continue;
    }
    ids.push(
      await ctx.db.insert("medias", {
        owner_id: ownerId,
        kind: "image",
        status: "ready",
        key,
        external_url: key ? undefined : media.url,
        attached_type: type,
        attached_id: id,
        taken_at: media.shot_date,
        gps: gpsOf(media.gps_coordinates),
        camera_model:
          typeof media.camera_model === "string"
            ? media.camera_model
            : undefined,
        ...dimensionsOf(media.original_dimensions),
        // À vérifier par la migration des images.
        variants_ready: false,
      }),
    );
  }
  // Le POC ne supprime pas les fichiers : on n'efface que nos lignes.
  for (const media of rest) await ctx.db.delete(media._id);
  return ids;
}

async function syncMoment(ctx: MutationCtx, moment: Doc<"moments">, now: number) {
  const mediaIds = await syncMedias(
    ctx,
    moment.creator_id,
    "moment",
    moment._id,
    moment.medias,
  );
  const blocks: Block[] = [];
  if (mediaIds.length > 0)
    blocks.push({ type: "medias", id: "poc-medias", media_ids: mediaIds });
  if (moment.description?.trim())
    blocks.push({
      type: "text",
      id: "poc-texte",
      spans: [{ text: moment.description }],
    });

  const present: ItemRef[] = [];
  for (const _id of moment.present_persons ?? []) {
    if (await ctx.db.get(_id)) present.push({ type: "person", _id });
  }
  await setLinks(ctx, {
    ownerId: moment.creator_id,
    from: { type: "moment", _id: moment._id },
    kind: "present",
    to: present,
    createdAt: moment.migrated_at ? now : moment._creationTime,
  });

  const flagged = moment.is_shared_with_present_persons === true;
  await ctx.db.patch(moment._id, {
    blocks,
    media_ids: mediaIds,
    happened_at: startOf(moment.date_time_in),
    month_day: monthDayOf(moment.date_time_in),
    search_text: searchTextOf(moment.title, moment.description),
    share_with_present_at: flagged
      ? (moment.share_with_present_at ??
        (moment.migrated_at ? now : moment._creationTime))
      : undefined,
    migrated_at: now,
  });
  const updated = await ctx.db.get(moment._id);
  if (updated) await syncAutoShares(ctx, updated, { announced: true });
}

/** Le POC effacerait sans le savoir ce que la v2 a ajouté. */
export function refuseIfEditedInV2(item: { v2_edited_at?: number }) {
  if (item.v2_edited_at !== undefined)
    throw new ConvexError(
      "Modifié dans la nouvelle version de Remember : ouvre-la pour continuer.",
    );
}

/** Met la version v2 d'une fiche à jour depuis ses champs du POC. */
export async function syncFromLegacy(
  ctx: MutationCtx,
  table: LegacyTable,
  id: Id<LegacyTable>,
): Promise<boolean> {
  const item = await ctx.db.get(id);
  if (!item || item.v2_edited_at !== undefined) return false;
  const now = Date.now();

  if (table === "moments") {
    await syncMoment(ctx, item as Doc<"moments">, now);
  } else {
    const type = ({ persons: "person", places: "place", things: "thing" } as const)[table];
    const mediaIds = await syncMedias(
      ctx,
      item.creator_id,
      type,
      id,
      item.medias,
    );
    const name =
      "firstname" in item ? `${item.firstname} ${item.lastname}` : item.title;
    await ctx.db.patch(id, {
      media_ids: mediaIds,
      search_text: searchTextOf(name, item.description),
      migrated_at: now,
    });
  }

  // Les fiches personne ne se partagent plus : leur ancien partage reste dans
  // shared_with_users, sans effet dans la v2.
  if (table !== "persons") {
    const userIds: Id<"users">[] = [];
    for (const userId of item.shared_with_users ?? [])
      if (await ctx.db.get(userId)) userIds.push(userId);
    await setShares(ctx, {
      ownerId: item.creator_id,
      type: ({ moments: "moment", places: "place", things: "thing" } as const)[table],
      itemId: id,
      via: "direct",
      userIds,
      announced: true,
    });
  }
  return true;
}

export async function syncUserFromLegacy(ctx: MutationCtx, id: Id<"users">) {
  const user = await ctx.db.get(id);
  if (!user || user.v2_edited_at !== undefined) return false;
  const mediaIds = await syncMedias(ctx, id, "user", id, user.medias);
  await ctx.db.patch(id, {
    avatar_media_id: mediaIds[0],
    migrated_at: Date.now(),
  });
  return true;
}

