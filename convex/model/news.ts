import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { nameFor } from "./people";
import { settingsOf } from "./settings";
import type { NewsKind } from "./validators";

interface News {
  user_id: Id<"users">;
  kind: NewsKind;
  actor_id?: Id<"users">;
  moment_id?: Id<"moments">;
  other_moment_id?: Id<"moments">;
  person_id?: Id<"persons">;
  comment_id?: Id<"comments">;
  count?: number;
}

/** Ajoute une nouvelle, et prévient le téléphone si la personne le veut bien. */
export async function notify(ctx: MutationCtx, news: News) {
  await ctx.db.insert("news", { ...news, read: false });

  const settings = await settingsOf(ctx, news.user_id);
  if (news.kind === "comment" && !settings.notify_comments) return;
  if (news.kind === "wink" && !settings.notify_winks) return;
  if (news.kind === "anniversary" && !settings.notify_anniversaries) return;

  const subscriptions = await ctx.db
    .query("push_subscriptions")
    .withIndex("by_user", (q) => q.eq("user_id", news.user_id))
    .collect();
  if (subscriptions.length === 0) return;

  const who = news.actor_id
    ? await nameFor(ctx, news.user_id, news.actor_id)
    : "";
  await ctx.scheduler.runAfter(0, internal.v2.pushSender.send, {
    subscriptions: subscriptions.map(({ endpoint, p256dh, auth }) => ({
      endpoint,
      p256dh,
      auth,
    })),
    body: pushText(news.kind, who),
    moment_id: news.moment_id,
  });
}

/** Volontairement sans contenu du souvenir : ça s'affiche écran verrouillé. */
function pushText(kind: NewsKind, who: string) {
  switch (kind) {
    case "wink":
      return `${who} s’est replongé dans un souvenir avec toi`;
    case "comment":
      return `${who} a ajouté une anecdote`;
    case "shared":
      return `${who} t’ouvre un souvenir`;
    case "same_day":
      return `${who} raconte le même jour que toi`;
    case "joined":
      return `${who} a rejoint Remember`;
    case "anniversary":
      return "Il y a quelques années, aujourd’hui…";
  }
}
