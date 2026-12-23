"use node";

import { v } from "convex/values";
import webpush from "web-push";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";

export const send = internalAction({
  args: {
    subscriptions: v.array(
      v.object({ endpoint: v.string(), p256dh: v.string(), auth: v.string() }),
    ),
    body: v.string(),
    moment_id: v.optional(v.id("moments")),
  },
  handler: async (ctx, { subscriptions, body, moment_id }): Promise<void> => {
    const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return;
    const payload = JSON.stringify({ title: "Remember", body, moment_id });
    await Promise.all(
      subscriptions.map(async ({ endpoint, p256dh, auth }) => {
        try {
          await webpush.sendNotification(
            { endpoint, keys: { p256dh, auth } },
            payload,
            {
              vapidDetails: {
                subject: VAPID_SUBJECT,
                publicKey: VAPID_PUBLIC_KEY,
                privateKey: VAPID_PRIVATE_KEY,
              },
              TTL: 24 * 60 * 60,
            },
          );
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          // L'appareil s'est désabonné.
          if (status === 404 || status === 410)
            await ctx.runMutation(internal.v2.push.forget, { endpoint });
          else console.error(`Notification non envoyée (${status ?? "?"})`);
        }
      }),
    );
  },
});
