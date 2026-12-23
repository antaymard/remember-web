import { convexTest } from "convex-test";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.*s");

export function setup() {
  return convexTest(schema, modules);
}
export type T = ReturnType<typeof setup>;

/** Un compte et sa session, comme les crée Convex Auth. */
export async function signUp(t: T, firstname: string) {
  const _id = await t.run((ctx) =>
    ctx.db.insert("users", {
      firstname,
      email: `${firstname.toLowerCase()}@example.com`,
    }),
  );
  return { _id, as: t.withIdentity({ subject: `${_id}|session-${firstname}` }) };
}
export type Account = Awaited<ReturnType<typeof signUp>>;

export async function befriend(t: T, a: Account, b: Account) {
  await t.run(async (ctx) => {
    await ctx.db.patch(a._id, { friends: [b._id] });
    await ctx.db.patch(b._id, { friends: [a._id] });
  });
}

export async function addMedia(t: T, owner: Id<"users">, key: string) {
  return await t.run((ctx) =>
    ctx.db.insert("medias", {
      owner_id: owner,
      kind: "image",
      status: "ready",
      key,
      variants_ready: true,
    }),
  );
}

export const text = (value: string) => ({
  type: "text" as const,
  id: "t1",
  spans: [{ text: value }],
});
