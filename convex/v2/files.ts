"use node";

import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { ConvexError, v } from "convex/values";
import sharp from "sharp";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { action, internalAction } from "../_generated/server";
import { MAX_FILE_SIZE } from "../model/medias";
import {
  BUCKET_NAME,
  IMAGE_SIZES,
  r2Client,
  variantKey,
  type ImageSize,
} from "../utils/r2";

const SIZES: Record<ImageSize, { width: number; quality: number }> = {
  xs: { width: 64, quality: 75 },
  sm: { width: 200, quality: 85 },
  md: { width: 600, quality: 88 },
  lg: { width: 1200, quality: 90 },
  hd: { width: 1920, quality: 92 },
};

/** undefined si le fichier n'existe pas ; les autres erreurs remontent. */
async function sizeOf(key: string): Promise<number | undefined> {
  try {
    const head = await r2Client.send(
      new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: key }),
    );
    return head.ContentLength ?? 0;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } })
      .$metadata?.httpStatusCode;
    if (status === 404) return undefined;
    throw error;
  }
}

/** À appeler une fois le PUT terminé. Sans ça, l'envoi est effacé sous 24 h. */
export const confirmUpload = action({
  args: { media_id: v.id("medias") },
  handler: async (ctx, { media_id }): Promise<void> => {
    const media: Doc<"medias"> | null = await ctx.runQuery(
      internal.v2.medias.getOwnPending,
      { _id: media_id },
    );
    if (!media?.key) throw new ConvexError("Média introuvable.");
    if (media.status === "ready") return;
    const size = await sizeOf(media.key);
    if (size === undefined)
      throw new ConvexError("Le fichier n’est pas encore arrivé.");
    if (size > MAX_FILE_SIZE) {
      await ctx.runMutation(internal.v2.medias.discard, { _id: media_id });
      throw new ConvexError("Fichier trop lourd (100 Mo max).");
    }
    await ctx.runMutation(internal.v2.medias.markReady, {
      _id: media_id,
      size,
    });
  },
});

/** Crée les tailles manquantes d'une image. sharp en retire les données EXIF. */
export const makeVariants = internalAction({
  args: { media_id: v.id("medias"), key: v.string() },
  handler: async (ctx, { media_id, key }): Promise<void> => {
    const missing: ImageSize[] = [];
    for (const size of IMAGE_SIZES)
      if ((await sizeOf(variantKey(key, size))) === undefined)
        missing.push(size);

    if (missing.length > 0) {
      const object = await r2Client.send(
        new GetObjectCommand({ Bucket: BUCKET_NAME, Key: key }),
      );
      const original = await object.Body?.transformToByteArray();
      if (!original) throw new Error(`Fichier vide : ${key}`);
      for (const size of missing) {
        const { width, quality } = SIZES[size];
        const body = await sharp(original)
          .rotate()
          .resize(width, null, { fit: "inside", withoutEnlargement: true })
          .webp({ quality })
          .toBuffer();
        await r2Client.send(
          new PutObjectCommand({
            Bucket: BUCKET_NAME,
            Key: variantKey(key, size),
            Body: body,
            ContentType: "image/webp",
          }),
        );
      }
    }
    await ctx.runMutation(internal.v2.medias.markVariantsReady, {
      _id: media_id,
    });
  },
});

export const deleteFiles = internalAction({
  args: { keys: v.array(v.string()) },
  handler: async (_ctx, { keys }): Promise<void> => {
    const all = keys.flatMap((key) => [
      key,
      ...IMAGE_SIZES.map((size) => variantKey(key, size)),
    ]);
    for (let i = 0; i < all.length; i += 1000) {
      const { Errors } = await r2Client.send(
        new DeleteObjectsCommand({
          Bucket: BUCKET_NAME,
          Delete: { Objects: all.slice(i, i + 1000).map((Key) => ({ Key })) },
        }),
      );
      if (Errors?.length)
        throw new Error(`${Errors.length} fichiers non supprimés de R2`);
    }
  },
});
