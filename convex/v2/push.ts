import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "../_generated/server";
import { requireUser } from "../model/access";

// Notifications de la PWA (Web Push). Clés à créer une fois :
//   npx web-push generate-vapid-keys
//   npx convex env set VAPID_PUBLIC_KEY … / VAPID_PRIVATE_KEY … / VAPID_SUBJECT mailto:…
// Sans elles, les nouvelles restent visibles dans l'app, sans notification.

export const publicKey = query({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    return process.env.VAPID_PUBLIC_KEY ?? null;
  },
});

async function removeEndpoint(ctx: MutationCtx, endpoint: string) {
  const rows = await ctx.db
    .query("push_subscriptions")
    .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
}

export const subscribe = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  handler: async (ctx, subscription) => {
    const userId = await requireUser(ctx);
    if (!subscription.endpoint.startsWith("https://"))
      throw new ConvexError("Abonnement invalide.");
    // Un appareil ne reçoit que pour le dernier compte connecté.
    await removeEndpoint(ctx, subscription.endpoint);
    await ctx.db.insert("push_subscriptions", {
      user_id: userId,
      ...subscription,
    });
  },
});

export const unsubscribe = mutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => {
    const userId = await requireUser(ctx);
    const rows = await ctx.db
      .query("push_subscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
      .collect();
    for (const row of rows)
      if (row.user_id === userId) await ctx.db.delete(row._id);
  },
});

export const forget = internalMutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => await removeEndpoint(ctx, endpoint),
});
