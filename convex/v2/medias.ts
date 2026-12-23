import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  action,
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "../_generated/server";
import { getItem, itemRole, requireUser } from "../model/access";
import { DAY_MS } from "../model/dates";
import { deleteMedias, MAX_FILE_SIZE } from "../model/medias";
import { isContact } from "../model/people";
import {
  generatePresignedUrl,
  generateReadUrl,
  IMAGE_SIZES,
  variantKey,
} from "../utils/r2";
import { requireAuth } from "../utils/requireAuth";

// Parcours d'un envoi : prepareUpload → PUT vers uploadUrl → files.confirmUpload,
// puis le média s'attache en l'incluant dans un souvenir ou une fiche.

const READ_URL_SECONDS = 60 * 60;

const KINDS: Record<string, Doc<"medias">["kind"]> = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "image/gif": "image",
  "image/heic": "image",
  "image/heif": "image",
  "video/mp4": "video",
  "video/quicktime": "video",
  "video/webm": "video",
  "audio/mp4": "audio",
  "audio/mpeg": "audio",
  "audio/webm": "audio",
  "audio/wav": "audio",
};

const metadataArgs = {
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  taken_at: v.optional(v.number()),
  gps: v.optional(v.object({ latitude: v.number(), longitude: v.number() })),
  camera_model: v.optional(v.string()),
};

export const prepareUpload = action({
  args: {
    filename: v.string(),
    mime_type: v.string(),
    size: v.number(),
    ...metadataArgs,
  },
  handler: async (
    ctx,
    { filename, mime_type, size, ...metadata },
  ): Promise<{ media_id: Id<"medias">; uploadUrl: string }> => {
    const userId = await requireAuth(ctx, true);
    const kind = KINDS[mime_type];
    if (!kind) throw new ConvexError("Ce type de fichier n’est pas accepté.");
    if (size > MAX_FILE_SIZE) throw new ConvexError("Fichier trop lourd (100 Mo max).");
    const name = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100);
    const key = `${userId}/${crypto.randomUUID()}_${name}`;
    const media_id = await ctx.runMutation(internal.v2.medias.insertPending, {
      owner_id: userId,
      kind,
      key,
      mime_type,
      size,
      ...metadata,
    });
    return { media_id, uploadUrl: await generatePresignedUrl(key, mime_type) };
  },
});

export const insertPending = internalMutation({
  args: {
    owner_id: v.id("users"),
    kind: v.union(v.literal("image"), v.literal("video"), v.literal("audio")),
    key: v.string(),
    mime_type: v.string(),
    size: v.number(),
    ...metadataArgs,
  },
  handler: async (ctx, args) =>
    await ctx.db.insert("medias", { ...args, status: "pending" }),
});

interface MediaUrls {
  _id: Id<"medias">;
  kind: Doc<"medias">["kind"];
  /** Images : une URL par taille. Vide tant que les tailles ne sont pas prêtes. */
  sizes: Partial<Record<(typeof IMAGE_SIZES)[number], string>>;
  /** Le fichier d'origine. */
  original: string | null;
}

/**
 * Liens de lecture temporaires, seulement pour les médias que j'ai le droit de
 * voir (les autres sont absents de la réponse). À redemander après expires_at.
 */
export const getUrls = action({
  args: { media_ids: v.array(v.id("medias")) },
  handler: async (
    ctx,
    { media_ids },
  ): Promise<{ expires_at: number; medias: MediaUrls[] }> => {
    if (media_ids.length > 200)
      throw new ConvexError("Trop de médias demandés d’un coup.");
    const expires_at = Date.now() + READ_URL_SECONDS * 1000;
    const medias: ReadableMedia[] = await ctx.runQuery(
      internal.v2.medias.readable,
      { media_ids },
    );
    return {
      expires_at,
      medias: await Promise.all(medias.map(signedUrls)),
    };
  },
});

interface ReadableMedia {
  _id: Id<"medias">;
  kind: Doc<"medias">["kind"];
  key: string | null;
  external_url: string | null;
  variants_ready: boolean;
  is_mine: boolean;
}

async function signedUrls(media: ReadableMedia): Promise<MediaUrls> {
  const { _id, kind, key } = media;
  if (!key) return { _id, kind, sizes: {}, original: media.external_url };
  const sizes: MediaUrls["sizes"] = {};
  if (kind === "image" && media.variants_ready)
    for (const size of IMAGE_SIZES)
      sizes[size] = await generateReadUrl(variantKey(key, size), READ_URL_SECONDS);
  // Une photo d'origine contient sa position GPS : elle reste à son auteur.
  const original =
    media.is_mine || kind !== "image"
      ? await generateReadUrl(key, READ_URL_SECONDS)
      : null;
  return { _id, kind, sizes, original };
}

export const readable = internalQuery({
  args: { media_ids: v.array(v.id("medias")) },
  handler: async (ctx, { media_ids }): Promise<ReadableMedia[]> => {
    const userId = await requireUser(ctx);
    const result: ReadableMedia[] = [];
    for (const id of new Set(media_ids)) {
      const media = await ctx.db.get(id);
      if (!media || media.status !== "ready") continue;
      if (!(await canRead(ctx, userId, media))) continue;
      result.push({
        _id: media._id,
        kind: media.kind,
        key: media.key ?? null,
        external_url: media.external_url ?? null,
        variants_ready: media.variants_ready ?? false,
        is_mine: media.owner_id === userId,
      });
    }
    return result;
  },
});

async function canRead(
  ctx: QueryCtx,
  userId: Id<"users">,
  media: Doc<"medias">,
): Promise<boolean> {
  const { attached_type: type, attached_id: id, owner_id } = media;
  if (!type || !id) return owner_id === userId;
  if (type === "user")
    return (
      owner_id === userId ||
      (await isContact(ctx, userId, owner_id)) ||
      (await isContact(ctx, owner_id, userId))
    );
  const item = await getItem(ctx, type, id);
  return item !== null && (await itemRole(ctx, userId, type, item)) !== null;
}

// --- Utilisé par files.ts ---

export const getOwnPending = internalQuery({
  args: { _id: v.id("medias") },
  handler: async (ctx, { _id }) => {
    const userId = await requireUser(ctx);
    const media = await ctx.db.get(_id);
    return media?.owner_id === userId ? media : null;
  },
});

export const markReady = internalMutation({
  args: { _id: v.id("medias"), size: v.number() },
  handler: async (ctx, { _id, size }) => {
    const media = await ctx.db.get(_id);
    if (!media || media.status === "ready") return;
    await ctx.db.patch(_id, {
      status: "ready",
      size,
      ...(media.kind === "image" && { variants_ready: false }),
    });
    if (media.kind === "image" && media.key)
      await ctx.scheduler.runAfter(0, internal.v2.files.makeVariants, {
        media_id: _id,
        key: media.key,
      });
  },
});

export const markVariantsReady = internalMutation({
  args: { _id: v.id("medias") },
  handler: async (ctx, { _id }) => {
    if (await ctx.db.get(_id)) await ctx.db.patch(_id, { variants_ready: true });
  },
});

export const discard = internalMutation({
  args: { _id: v.id("medias") },
  handler: async (ctx, { _id }) => {
    const media = await ctx.db.get(_id);
    if (media) await deleteMedias(ctx, [media]);
  },
});

/** Efface les envois abandonnés : jamais confirmés, ou jamais rattachés. */
export const purgeOrphans = internalMutation({
  args: {},
  handler: async (ctx) => {
    const pending = await ctx.db
      .query("medias")
      .withIndex("by_status", (q) =>
        q.eq("status", "pending").lt("_creationTime", Date.now() - DAY_MS),
      )
      .take(200);
    const unattached = await ctx.db
      .query("medias")
      .withIndex("by_attached", (q) =>
        q
          .eq("attached_id", undefined)
          .lt("_creationTime", Date.now() - 7 * DAY_MS),
      )
      .take(200);
    const orphans = new Map(
      [...pending, ...unattached]
        .filter((m) => m.attached_id === undefined)
        .map((m) => [m._id, m]),
    );
    await deleteMedias(ctx, [...orphans.values()]);
  },
});
