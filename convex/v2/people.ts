import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  action,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "../_generated/server";
import { notFound, ownMoment, requireUser, type Ctx } from "../model/access";
import { DAY_MS } from "../model/dates";
import { linksTo } from "../model/links";
import { notify } from "../model/news";
import {
  addContact,
  dropContact,
  isContact,
  myPersonFor,
  personName,
  profileOf,
} from "../model/people";
import { closeEverythingTo } from "../model/remove";
import { setShares, sharesOf, syncPersonShares } from "../model/shares";
import { requireAuth } from "../utils/requireAuth";

// Les autres comptes : on se trouve par invitation, jamais par annuaire.

export const listContacts = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const me = await ctx.db.get(userId);
    return await Promise.all(
      (me?.friends ?? []).map(async (id) => {
        const person = await myPersonFor(ctx, userId, id);
        return {
          ...(await profileOf(ctx, id)),
          person: person
            ? { _id: person._id, name: personName(person) }
            : null,
        };
      }),
    );
  },
});

/** Un lien à envoyer soi-même. Il sert une fois, pendant 30 jours. */
export const invite = action({
  args: { person_id: v.optional(v.id("persons")) },
  handler: async (ctx, { person_id }): Promise<{ token: string }> => {
    await requireAuth(ctx, true);
    const token = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll(
      "-",
      "",
    );
    await ctx.runMutation(internal.v2.people.storeInvitation, {
      token,
      person_id,
    });
    return { token };
  },
});

export const storeInvitation = internalMutation({
  args: { token: v.string(), person_id: v.optional(v.id("persons")) },
  handler: async (ctx, { token, person_id }) => {
    const userId = await requireUser(ctx);
    if (person_id) {
      const person = await ctx.db.get(person_id);
      if (person?.creator_id !== userId) return notFound();
    }
    await ctx.db.insert("invitations", {
      inviter_id: userId,
      person_id,
      token,
      expires_at: Date.now() + 30 * DAY_MS,
    });
  },
});

async function validInvitation(ctx: Ctx, token: string) {
  const invitation = await ctx.db
    .query("invitations")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique();
  if (!invitation || invitation.expires_at < Date.now()) return null;
  return invitation;
}

/** Lisible sans compte : seulement le prénom de la personne qui invite. */
export const previewInvitation = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const invitation = await validInvitation(ctx, token);
    if (!invitation || invitation.accepted_by) return null;
    const inviter = await ctx.db.get(invitation.inviter_id);
    return { firstname: inviter?.firstname ?? "" };
  },
});

export const acceptInvitation = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await requireUser(ctx);
    const invitation = await validInvitation(ctx, token);
    if (invitation?.accepted_by === userId) return;
    if (!invitation || invitation.accepted_by)
      throw new ConvexError("Cette invitation n’est plus valable.");
    const { inviter_id, person_id } = invitation;
    if (inviter_id === userId)
      throw new ConvexError("C’est ta propre invitation.");
    await ctx.db.patch(invitation._id, { accepted_by: userId });
    await addContact(ctx, inviter_id, userId);
    await addContact(ctx, userId, inviter_id);
    // L'inviteur relie lui-même la fiche, et choisit ce qu'il ouvre.
    await notify(ctx, {
      user_id: inviter_id,
      kind: "joined",
      actor_id: userId,
      person_id,
    });
  },
});

/** Ne plus être en contact : tout se referme, dans les deux sens. */
export const removeContact = mutation({
  args: { user_id: v.id("users") },
  handler: async (ctx, { user_id }) => {
    const userId = await requireUser(ctx);
    await unlinkSheets(ctx, userId, user_id);
    await unlinkSheets(ctx, user_id, userId);
    await dropContact(ctx, userId, user_id);
    await dropContact(ctx, user_id, userId);
    await closeEverythingTo(ctx, userId, user_id);
    await closeEverythingTo(ctx, user_id, userId);
  },
});

async function unlinkSheets(
  ctx: MutationCtx,
  ownerId: Id<"users">,
  userId: Id<"users">,
) {
  const persons = await ctx.db
    .query("persons")
    .withIndex("by_creator_and_linked_user", (q) =>
      q.eq("creator_id", ownerId).eq("linked_user_id", userId),
    )
    .collect();
  for (const person of persons) await unlinkSheet(ctx, person._id);
}

async function unlinkSheet(ctx: MutationCtx, personId: Id<"persons">) {
  await ctx.db.patch(personId, {
    linked_user_id: undefined,
    linked_at: undefined,
    share_all_moments: undefined,
    v2_edited_at: Date.now(),
  });
  await syncPersonShares(ctx, personId);
}

const openingValidator = v.union(
  // Tous les souvenirs où il est, passés et à venir.
  v.object({ mode: v.literal("all") }),
  // Seulement ceux-là. Les prochains suivront le réglage de chaque souvenir.
  v.object({ mode: v.literal("some"), moment_ids: v.array(v.id("moments")) }),
  v.object({ mode: v.literal("none") }),
);

/** Relie ma fiche au compte d'un contact, et choisit ce que je lui ouvre. */
export const linkPerson = mutation({
  args: {
    person_id: v.id("persons"),
    user_id: v.id("users"),
    opening: openingValidator,
  },
  handler: async (ctx, { person_id, user_id, opening }) => {
    const userId = await requireUser(ctx);
    const person = await ctx.db.get(person_id);
    if (person?.creator_id !== userId) return notFound();
    if (!(await isContact(ctx, userId, user_id)))
      throw new ConvexError("Cette personne ne fait pas partie de tes contacts.");
    if (person.linked_user_id && person.linked_user_id !== user_id)
      throw new ConvexError("Cette fiche est déjà reliée à un autre compte.");
    const other = await myPersonFor(ctx, userId, user_id);
    if (other && other._id !== person_id)
      throw new ConvexError("Ce compte est déjà relié à une autre fiche.");

    const now = Date.now();
    await ctx.db.patch(person_id, {
      linked_user_id: user_id,
      linked_at: person.linked_at ?? now,
      share_all_moments: opening.mode === "all",
      updated_at: now,
      v2_edited_at: now,
    });
    const before = await openTo(ctx, userId, user_id);
    if (opening.mode === "some") {
      for (const id of opening.moment_ids) {
        await ownMoment(ctx, userId, id);
        const direct = (await sharesOf(ctx, id))
          .filter((s) => s.via === "direct")
          .map((s) => s.user_id);
        await setShares(ctx, {
          ownerId: userId,
          type: "moment",
          itemId: id,
          via: "direct",
          userIds: [...direct, user_id],
          announced: true,
        });
        await ctx.db.patch(id, { v2_edited_at: now });
      }
    }
    await syncPersonShares(ctx, person_id);

    // Une seule nouvelle, même pour vingt souvenirs.
    const count = (await openTo(ctx, userId, user_id)) - before;
    if (count > 0)
      await notify(ctx, {
        user_id,
        kind: "shared",
        actor_id: userId,
        count,
      });
  },
});

async function openTo(
  ctx: Ctx,
  ownerId: Id<"users">,
  userId: Id<"users">,
): Promise<number> {
  const shares = await ctx.db
    .query("shares")
    .withIndex("by_owner_user", (q) =>
      q.eq("owner_id", ownerId).eq("user_id", userId),
    )
    .collect();
  return new Set(
    shares.filter((s) => s.item_type === "moment").map((s) => s.item_id),
  ).size;
}

/** Délie la fiche. Les partages automatiques se referment, pas les nominatifs. */
export const unlinkPerson = mutation({
  args: { person_id: v.id("persons") },
  handler: async (ctx, { person_id }) => {
    const userId = await requireUser(ctx);
    const person = await ctx.db.get(person_id);
    if (person?.creator_id !== userId) return notFound();
    await unlinkSheet(ctx, person_id);
  },
});

/** Combien de souvenirs seraient ouverts avec « tous ceux où il est ». */
export const countMomentsWith = query({
  args: { person_id: v.id("persons") },
  handler: async (ctx, { person_id }) => {
    const userId = await requireUser(ctx);
    const person = await ctx.db.get(person_id);
    if (person?.creator_id !== userId) return notFound();
    return (await linksTo(ctx, person_id, "present")).length;
  },
});
