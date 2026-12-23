import type { Id } from "../_generated/dataModel";
import type { Ctx } from "./access";

export const DEFAULT_SETTINGS = {
  notify_anniversaries: true,
  notify_comments: true,
  notify_winks: true,
  // Tout est privé tant qu'on n'a pas choisi le contraire.
  share_with_present_by_default: false,
  ai_analysis: false,
};
export type Settings = typeof DEFAULT_SETTINGS;

export async function settingsOf(
  ctx: Ctx,
  userId: Id<"users">,
): Promise<Settings> {
  const row = await ctx.db
    .query("user_settings")
    .withIndex("by_user", (q) => q.eq("user_id", userId))
    .unique();
  if (!row) return DEFAULT_SETTINGS;
  const { _id, _creationTime, user_id, ...settings } = row;
  void [_id, _creationTime, user_id];
  return settings;
}
