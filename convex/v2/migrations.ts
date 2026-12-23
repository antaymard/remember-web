import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, internalQuery } from "../_generated/server";
import { mediasOf } from "../model/medias";
import {
  keyFromPublicUrl,
  syncFromLegacy,
  syncUserFromLegacy,
} from "../model/legacySync";
import { linksFrom } from "../model/links";
import { startOf } from "../model/dates";

// Migration des données du POC. Mode d'emploi : README.md, dans ce dossier.
// Rien n'est supprimé : les champs du POC restent tels quels.

const TABLES = ["users", "persons", "places", "things", "moments"] as const;
const tableValidator = v.union(
  v.literal("users"),
  v.literal("persons"),
  v.literal("places"),
  v.literal("things"),
  v.literal("moments"),
);
const BATCH = 25;

/** Remplit la v2 par petits lots, table après table. Peut être relancée. */
export const run = internalMutation({
  args: {
    table: v.optional(tableValidator),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { table = "users", cursor = null }): Promise<string> => {
    const batch = await ctx.db
      .query(table)
      .paginate({ cursor, numItems: BATCH });
    for (const doc of batch.page) {
      if (table === "users") await syncUserFromLegacy(ctx, doc._id as Doc<"users">["_id"]);
      else await syncFromLegacy(ctx, table, doc._id as Doc<"moments">["_id"]);
    }
    const next = batch.isDone ? TABLES[TABLES.indexOf(table) + 1] : table;
    if (!next) {
      console.log("Migration terminée. À vérifier avec v2/migrations:check.");
      return "terminée";
    }
    await ctx.scheduler.runAfter(0, internal.v2.migrations.run, {
      table: next,
      cursor: batch.isDone ? null : batch.continueCursor,
    });
    return `en cours : ${next}`;
  },
});

/**
 * Compare le POC et la v2, une table et une page à la fois. Ne modifie rien.
 * Avant la migration, `not_migrated` donne le volume à traiter.
 */
export const check = internalQuery({
  args: {
    table: tableValidator,
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { table, cursor = null }) => {
    const batch = await ctx.db
      .query(table)
      .paginate({ cursor, numItems: 200 });
    const report = {
      total: batch.page.length,
      not_migrated: 0,
      edited_in_v2: 0,
      medias: 0,
      medias_outside_r2: 0,
      persons_shared_in_poc: 0, // Partage de fiches personne : sans effet en v2
      problems: [] as string[],
    };
    for (const doc of batch.page) {
      report.medias += doc.medias?.length ?? 0;
      const ownerId =
        "creator_id" in doc ? doc.creator_id : (doc as Doc<"users">)._id;
      report.medias_outside_r2 += (doc.medias ?? []).filter(
        (m) => !keyFromPublicUrl(m.url, ownerId),
      ).length;
      if (table === "persons" && "shared_with_users" in doc)
        report.persons_shared_in_poc += doc.shared_with_users?.length ? 1 : 0;
      if (doc.v2_edited_at !== undefined) {
        report.edited_in_v2++;
        continue;
      }
      if (doc.migrated_at === undefined) {
        report.not_migrated++;
        continue;
      }
      const problem = (what: string) =>
        report.problems.push(`${table} ${doc._id} : ${what}`);
      if ((await mediasOf(ctx, doc._id)).length !== (doc.medias?.length ?? 0))
        problem("médias manquants");
      if (table !== "moments") continue;

      const moment = doc as Doc<"moments">;
      const expected = new Set<string>();
      for (const id of moment.present_persons ?? [])
        if (await ctx.db.get(id)) expected.add(id);
      const present = await linksFrom(ctx, moment._id, "present");
      if (present.length !== expected.size) problem("personnes manquantes");
      if (moment.happened_at !== startOf(moment.date_time_in))
        problem("date différente");
      const text = moment.blocks?.find((b) => b.type === "text");
      if (
        (text?.type === "text" ? text.spans[0]?.text : "") !==
        (moment.description?.trim() ? moment.description : "")
      )
        problem("texte différent");
    }
    return {
      ...report,
      next_cursor: batch.isDone ? null : batch.continueCursor,
    };
  },
});

/** Fabrique les tailles d'image manquantes, en étalant la charge. */
export const makeMissingVariants = internalMutation({
  args: {},
  handler: async (ctx) => {
    const missing = await ctx.db
      .query("medias")
      .withIndex("by_variants_ready", (q) =>
        q.eq("kind", "image").eq("variants_ready", false),
      )
      .take(500);
    let queued = 0;
    for (const media of missing) {
      if (!media.key || media.status !== "ready") continue;
      await ctx.scheduler.runAfter(
        queued * 1000,
        internal.v2.files.makeVariants,
        { media_id: media._id, key: media.key },
      );
      queued++;
    }
    return { queued, more: missing.length === 500 };
  },
});
