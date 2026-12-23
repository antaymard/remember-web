import type { Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { isOpenToGuests } from "../model/access";
import { notify } from "../model/news";
import { settingsOf } from "../model/settings";

/** « Il y a un an, ce soir » : un seul souvenir par personne et par jour. */
export const send = internalMutation({
  args: {},
  handler: async (ctx) => {
    const today = new Date();
    const year = today.getUTCFullYear();
    const moments = await ctx.db
      .query("moments")
      .withIndex("by_month_day", (q) =>
        q.eq("month_day", today.toISOString().slice(5, 10)),
      )
      .collect();
    const byUser = new Map<Id<"users">, typeof moments>();
    for (const moment of moments) {
      if (!isOpenToGuests(moment)) continue;
      if ((moment.date_time_in?.year ?? year) >= year) continue;
      byUser.set(moment.creator_id, [
        ...(byUser.get(moment.creator_id) ?? []),
        moment,
      ]);
    }
    for (const [user_id, candidates] of byUser) {
      if (!(await settingsOf(ctx, user_id)).notify_anniversaries) continue;
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      await notify(ctx, {
        user_id,
        kind: "anniversary",
        moment_id: chosen._id,
        count: year - (chosen.date_time_in?.year ?? year),
      });
    }
  },
});
