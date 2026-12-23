import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { setup, signUp, text } from "./setup";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const photoOf = (owner: string) => (name: string) => ({
  url: `https://pub.example.dev/${owner}/${name}`,
  type: "image" as const,
  upload_date: 1,
  gps_coordinates: { latitude: 48, longitude: 2 },
  original_dimensions: { width: 400, height: 300 },
});

/** Des données telles que le POC les a laissées, bizarreries comprises. */
async function poc() {
  const t = setup();
  const a = await signUp(t, "Antoine");
  const b = await signUp(t, "Lea");
  const photo = photoOf(a._id);
  const ids = await t.run(async (ctx) => {
    await ctx.db.patch(a._id, { medias: [photo("moi.jpg")], friends: [b._id] });
    const base = { creator_id: a._id, status: "completed" as const };
    const papy = await ctx.db.insert("persons", {
      ...base, firstname: "Papy", lastname: "", type: "human",
      linked_user_id: b._id, shared_with_users: [b._id],
    });
    const gone = await ctx.db.insert("persons", { ...base, firstname: "X", lastname: "", type: "human" });
    await ctx.db.delete(gone);
    const place = await ctx.db.insert("places", { ...base, title: "Le port", medias: [photo("port.jpg")], shared_with_users: [b._id] });
    const thing = await ctx.db.insert("things", { ...base, title: "Appareil", type: "physical" });
    const full = await ctx.db.insert("moments", {
      ...base, title: "Bateau", description: "Parti à six heures.\n\nLa mer.",
      medias: Array.from({ length: 12 }, (_, i) => photo(`${i} é.jpg`)),
      date_time_in: { year: 2016, month: 7, day: 14 },
      present_persons: [papy, gone], is_shared_with_present_persons: true,
      shared_with_users: [b._id],
    });
    const flagged = await ctx.db.insert("moments", { ...base, title: "Coché", present_persons: [papy], is_shared_with_present_persons: true });
    const secret = await ctx.db.insert("moments", { ...base, title: "Secret", is_secret: true, shared_with_users: [b._id] });
    const draft = await ctx.db.insert("moments", { ...base, title: "", status: "unfinished", date_time_in: {}, medias: [{ ...photo("x"), url: "https://ailleurs.example/x.png" }] });
    for (let i = 0; i < 60; i++) await ctx.db.insert("moments", { ...base, title: `n${i}` });
    return { papy, place, thing, full, flagged, secret, draft };
  });
  const migrate = async () => {
    await t.mutation(internal.v2.migrations.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  const dump = () =>
    t.run(async (ctx) => ({
      moments: await ctx.db.query("moments").collect(),
      persons: await ctx.db.query("persons").collect(),
      links: await ctx.db.query("links").collect(),
      medias: await ctx.db.query("medias").collect(),
      shares: await ctx.db.query("shares").collect(),
      news: await ctx.db.query("news").collect(),
    }));
  return { t, a, b, photo, ...ids, migrate, dump };
}

test("tout est repris, rien n’est perdu, et personne n’y gagne un accès", async () => {
  const { t, a, b, full, secret, place, draft, papy, migrate, dump } = await poc();
  const before = await dump();
  expect(await t.query(internal.v2.migrations.check, { table: "moments" })).toMatchObject({ total: 64, not_migrated: 64 });
  await migrate();

  for (const table of ["users", "persons", "places", "things", "moments"] as const)
    expect(await t.query(internal.v2.migrations.check, { table })).toMatchObject({ not_migrated: 0, problems: [] });

  // Les champs du POC n'ont pas bougé.
  const after = await dump();
  for (const [i, old] of before.moments.entries()) expect(after.moments[i]).toMatchObject(old);
  for (const [i, old] of before.persons.entries()) expect(after.persons[i]).toMatchObject(old);
  expect(after.news).toEqual([]);

  const moment = await a.as.query(api.v2.moments.get, { _id: full });
  expect(moment.medias).toHaveLength(12);
  expect(moment.persons).toMatchObject([{ title: "Papy" }]);
  expect(moment.blocks[1]).toMatchObject({ spans: [{ text: "Parti à six heures.\n\nLa mer." }] });
  expect(moment.happened_at).toBe(Date.UTC(2016, 6, 14));
  expect(after.medias.find((m) => m.key === `${a._id}/0 é.jpg`)).toBeTruthy();
  expect((await a.as.query(api.v2.me.get))?.avatar_media_id).toBeTruthy();
  expect(after.medias.find((m) => m.attached_id === draft)?.external_url).toBe("https://ailleurs.example/x.png");

  // Léa voit ce qui lui était partagé nommément, sauf le souvenir masqué.
  expect((await b.as.query(api.v2.moments.listShared)).map((m) => m._id)).toEqual([full]);
  await expect(b.as.query(api.v2.moments.get, { _id: secret })).rejects.toThrow();
  expect((await b.as.query(api.v2.sheets.get, { ref: { type: "place", _id: place } })).role).toBe("guest");
  await expect(b.as.query(api.v2.sheets.get, { ref: { type: "person", _id: papy } })).rejects.toThrow();
});

test("relancer la migration ne change rien", async () => {
  const { migrate, dump } = await poc();
  await migrate();
  const once = await dump();
  await migrate();
  const twice = await dump();
  const strip = (d: typeof once) => ({ ...d, moments: d.moments.map((m) => ({ ...m, migrated_at: 0 })), persons: d.persons.map((m) => ({ ...m, migrated_at: 0 })) });
  expect(strip(twice)).toEqual(strip(once));
});

test("un souvenir du POC à 12 photos reste modifiable", async () => {
  const { a, full, migrate } = await poc();
  await migrate();
  const { blocks } = await a.as.query(api.v2.moments.get, { _id: full });
  await a.as.mutation(api.v2.moments.update, { _id: full, blocks: [...blocks, text("Suite")] });
});

test("le POC continue de marcher, sans écraser ce que la v2 a modifié", async () => {
  const { t, a, b, photo, full, thing, migrate } = await poc();
  await migrate();
  const edit = { title: "Vélo", status: "completed" as const, medias: [photo("velo.jpg")], shared_with_users: [b._id] };
  const _id = await a.as.mutation(api.moments.edit, edit);
  expect(await b.as.query(api.v2.moments.get, { _id })).toMatchObject({ title: "Vélo" });
  await a.as.mutation(api.moments.edit, { ...edit, _id, title: "Vélo rouge", medias: [], shared_with_users: [] });
  expect(await a.as.query(api.v2.moments.get, { _id })).toMatchObject({ title: "Vélo rouge", medias: [] });
  await expect(b.as.query(api.v2.moments.get, { _id })).rejects.toThrow();

  // Un accès retiré dans la v2 l'est aussi dans le POC.
  const read = () => b.as.query(api.memories.read, { type: "moment", _id: full });
  await read();
  await a.as.mutation(api.v2.sharing.set, { ref: { type: "moment", _id: full }, user_ids: [] });
  await expect(read()).rejects.toThrow();
  await expect(a.as.mutation(api.moments.edit, { ...edit, _id: full })).rejects.toThrow("nouvelle version");

  await a.as.mutation(api.things.edit, { _id: thing, title: "Minolta", type: "physical", status: "completed" });
  expect((await a.as.query(api.v2.sheets.list, { type: "thing" }))[0].title).toBe("Minolta");
  await a.as.mutation(api.memories.trash, { type: "moment", _id });
  expect(await t.run((ctx) => ctx.db.get(_id))).toBeNull();
});

test("on ne s’approprie pas la photo d’un autre en donnant son adresse", async () => {
  const { t, b, photo } = await poc();
  const stolen = photo("moi.jpg"); // Dans le dossier d'Antoine
  const _id = await b.as.mutation(api.moments.edit, { title: "x", status: "completed", medias: [stolen] });
  const medias = await t.run((ctx) =>
    ctx.db.query("medias").withIndex("by_attached", (q) => q.eq("attached_id", _id)).collect(),
  );
  expect(medias.map((m) => m.key)).toEqual([undefined]);
});
