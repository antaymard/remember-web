"use node";

import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { retrieveAccount } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { action, type ActionCtx } from "../_generated/server";

function hashCode(code: string, salt: string) {
  return scryptSync(code, salt, 32).toString("hex");
}

type Check =
  | { ok: true }
  | { ok: false; reason: "no_code" | "wrong" }
  | { ok: false; reason: "locked"; until: number };

async function checkCode(ctx: ActionCtx, code: string): Promise<Check> {
  const attempt = await ctx.runMutation(internal.v2.masked.beginAttempt, {});
  if (attempt.state === "no_code") return { ok: false, reason: "no_code" };
  if (attempt.state === "locked")
    return { ok: false, reason: "locked", until: attempt.until };
  const given = Buffer.from(hashCode(code, attempt.salt), "hex");
  return timingSafeEqual(given, Buffer.from(attempt.hash, "hex"))
    ? { ok: true }
    : { ok: false, reason: "wrong" };
}

async function store(ctx: ActionCtx, code: string) {
  if (!/^\d{4,12}$/.test(code))
    throw new ConvexError("Le code doit contenir de 4 à 12 chiffres.");
  const salt = randomBytes(16).toString("hex");
  await ctx.runMutation(internal.v2.masked.storeCode, {
    hash: hashCode(code, salt),
    salt,
  });
}

/** Déverrouille cette session pour quelques minutes. */
export const unlock = action({
  args: { code: v.string() },
  handler: async (ctx, { code }): Promise<Check> => {
    const check = await checkCode(ctx, code);
    if (check.ok) await ctx.runMutation(internal.v2.masked.grantUnlock, {});
    return check;
  },
});

/** Premier code, ou changement avec le code actuel. */
export const setCode = action({
  args: { code: v.string(), current: v.optional(v.string()) },
  handler: async (ctx, { code, current }): Promise<Check> => {
    const check = await checkCode(ctx, current ?? "");
    if (!check.ok && check.reason !== "no_code") return check;
    await store(ctx, code);
    return { ok: true };
  },
});

/** Code oublié : on prouve son identité avec le mot de passe du compte. */
export const resetCode = action({
  args: { password: v.string(), code: v.string() },
  handler: async (ctx, { password, code }): Promise<void> => {
    const account = await ctx.runQuery(internal.v2.masked.passwordAccount, {});
    if (!account) throw new ConvexError("Compte introuvable.");
    try {
      await retrieveAccount(ctx, {
        provider: "password",
        account: { id: account.id, secret: password },
      });
    } catch {
      throw new ConvexError("Mot de passe incorrect.");
    }
    await store(ctx, code);
  },
});
