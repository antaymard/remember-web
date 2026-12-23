import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { getMoment, isOpenToGuests, type Ctx } from "./access";
import { linksTo, presentPersons } from "./links";
import { notify } from "./news";
import { findTwins } from "./twins";
import type { ItemType } from "./validators";

export async function sharesOf(ctx: Ctx, itemId: string) {
  return await ctx.db
    .query("shares")
    .withIndex("by_item_user", (q) => q.eq("item_id", itemId))
    .collect();
}

/** Remplace les partages d'une origine donnée (nominatifs ou automatiques). */
export async function setShares(
  ctx: MutationCtx,
  args: {
    ownerId: Id<"users">;
    type: ItemType;
    itemId: string;
    via: "direct" | "auto";
    userIds: Id<"users">[];
    announced?: boolean;
  },
) {
  const wanted = new Set(args.userIds.filter((id) => id !== args.ownerId));
  const existing = (await sharesOf(ctx, args.itemId)).filter(
    (s) => s.via === args.via,
  );
  for (const share of existing) {
    if (!wanted.delete(share.user_id)) await ctx.db.delete(share._id);
  }
  for (const userId of wanted) {
    await ctx.db.insert("shares", {
      owner_id: args.ownerId,
      item_type: args.type,
      item_id: args.itemId,
      user_id: userId,
      via: args.via,
      announced: args.announced ?? false,
    });
  }
}

/**
 * Recalcule les partages déduits des personnes présentes :
 * - la fiche a « tous les souvenirs où il est », ou
 * - le souvenir est ouvert aux présents, et ce choix (ou l'ajout de la
 *   personne) est postérieur au rattachement de la fiche à un compte. Relier
 *   un compte n'ouvre donc jamais d'anciens souvenirs par surprise.
 */
export async function syncAutoShares(
  ctx: MutationCtx,
  moment: Doc<"moments">,
  options: { announced?: boolean } = {},
) {
  const userIds: Id<"users">[] = [];
  for (const { link, person } of await presentPersons(ctx, moment._id)) {
    if (!person.linked_user_id || person.linked_at === undefined) continue;
    const opened =
      moment.is_shared_with_present_persons === true &&
      Math.max(moment.share_with_present_at ?? 0, link.created_at) >=
        person.linked_at;
    if (person.share_all_moments || opened) userIds.push(person.linked_user_id);
  }
  await setShares(ctx, {
    ownerId: moment.creator_id,
    type: "moment",
    itemId: moment._id,
    via: "auto",
    userIds,
    announced: options.announced,
  });
}

/** Recalcule les partages automatiques de tous les souvenirs d'une personne. */
export async function syncPersonShares(
  ctx: MutationCtx,
  personId: Id<"persons">,
) {
  for (const link of await linksTo(ctx, personId, "present")) {
    const moment = await getMoment(ctx, link.from_id);
    if (moment) await syncAutoShares(ctx, moment, { announced: true });
  }
}

/** Prévient, une seule fois, ceux à qui le souvenir vient de s'ouvrir. */
export async function announceShares(
  ctx: MutationCtx,
  momentId: Id<"moments">,
) {
  const moment = await ctx.db.get(momentId);
  if (!moment || !isOpenToGuests(moment)) return;
  const shares = await sharesOf(ctx, momentId);
  const alreadyTold = new Set(
    shares.filter((s) => s.announced).map((s) => s.user_id),
  );
  for (const share of shares) {
    if (share.announced) continue;
    await ctx.db.patch(share._id, { announced: true });
    if (alreadyTold.has(share.user_id)) continue;
    alreadyTold.add(share.user_id);
    await notify(ctx, {
      user_id: share.user_id,
      kind: "shared",
      actor_id: moment.creator_id,
      moment_id: moment._id,
    });
    const [twin] = await findTwins(ctx, share.user_id, moment);
    if (twin) {
      await notify(ctx, {
        user_id: share.user_id,
        kind: "same_day",
        actor_id: moment.creator_id,
        moment_id: moment._id,
        other_moment_id: twin._id,
      });
    }
  }
}
