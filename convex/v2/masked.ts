import { v } from "convex/values";
import { getAuthSessionId } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "../_generated/server";
import { isUnlocked, requireUser, type Ctx } from "../model/access";
import { momentCard } from "../model/cards";

// Souvenirs masqués : ils n'apparaissent nulle part ailleurs, et ne s'ouvrent
// qu'après avoir saisi le code, dans cette session et pour quelques minutes.
// La saisie du code est dans maskedCode.ts.

const UNLOCK_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

async function codeOf(ctx: Ctx, userId: Id<"users">) {
  return await ctx.db
    .query("masked_codes")
    .withIndex("by_user", (q) => q.eq("user_id", userId))
    .unique();
}

export const status = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    return {
      has_code: (await codeOf(ctx, userId)) !== null,
      unlocked: await isUnlocked(ctx, userId),
    };
  },
});

/** Vide tant que ce n'est pas déverrouillé. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    if (!(await isUnlocked(ctx, userId))) return [];
    const moments = await ctx.db
      .query("moments")
      .withIndex("by_creator_happened", (q) => q.eq("creator_id", userId))
      .order("desc")
      .filter((q) => q.eq(q.field("is_secret"), true))
      .collect();
    return await Promise.all(moments.map((m) => momentCard(ctx, userId, m)));
  },
});

/** Refermer tout de suite. */
export const lock = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const sessionId = await getAuthSessionId(ctx);
    if (!sessionId) return;
    const unlocks = await ctx.db
      .query("masked_unlocks")
      .withIndex("by_session", (q) => q.eq("session_id", sessionId))
      .collect();
    for (const row of unlocks)
      if (row.user_id === userId) await ctx.db.delete(row._id);
  },
});

// --- Utilisé par maskedCode.ts ---

/**
 * Compte l'essai AVANT de vérifier le code : lancer beaucoup d'essais en
 * parallèle ne permet pas de dépasser la limite.
 */
export const beginAttempt = internalMutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const code = await codeOf(ctx, userId);
    if (!code) return { state: "no_code" as const };
    const now = Date.now();
    if (code.locked_until && code.locked_until > now)
      return { state: "locked" as const, until: code.locked_until };
    const attempts = (code.locked_until ? 0 : code.failed_attempts) + 1;
    await ctx.db.patch(code._id, {
      failed_attempts: attempts,
      locked_until: attempts >= MAX_ATTEMPTS ? now + LOCK_MS : undefined,
    });
    return { state: "try" as const, hash: code.hash, salt: code.salt };
  },
});

export const grantUnlock = internalMutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const sessionId = await getAuthSessionId(ctx);
    const code = await codeOf(ctx, userId);
    if (!sessionId || !code) return null;
    await ctx.db.patch(code._id, {
      failed_attempts: 0,
      locked_until: undefined,
    });
    const expires_at = Date.now() + UNLOCK_MS;
    const _id = await ctx.db.insert("masked_unlocks", {
      user_id: userId,
      session_id: sessionId,
      expires_at,
    });
    // Supprimer la ligne fait se refermer les écrans ouverts.
    await ctx.scheduler.runAt(expires_at, internal.v2.masked.expireUnlock, { _id });
    return expires_at;
  },
});

export const expireUnlock = internalMutation({
  args: { _id: v.id("masked_unlocks") },
  handler: async (ctx, { _id }) => {
    if (await ctx.db.get(_id)) await ctx.db.delete(_id);
  },
});

/** Un nouveau code referme toutes les sessions. */
export const storeCode = internalMutation({
  args: { hash: v.string(), salt: v.string() },
  handler: async (ctx, { hash, salt }) => {
    const userId = await requireUser(ctx);
    const code = await codeOf(ctx, userId);
    const row = { user_id: userId, hash, salt, failed_attempts: 0 };
    if (code) await ctx.db.replace(code._id, row);
    else await ctx.db.insert("masked_codes", row);
    const unlocks = await ctx.db
      .query("masked_unlocks")
      .withIndex("by_user", (q) => q.eq("user_id", userId))
      .collect();
    for (const unlock of unlocks) await ctx.db.delete(unlock._id);
  },
});

export const passwordAccount = internalQuery({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const account = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) =>
        q.eq("userId", userId).eq("provider", "password"),
      )
      .first();
    return account ? { userId, id: account.providerAccountId } : null;
  },
});
