import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { addMedia, befriend, setup, signUp, text } from "./setup";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const page = { paginationOpts: { numItems: 50, cursor: null } };
const july14 = { year: 2016, month: 7, day: 14, hour: 6, min: 0 };

describe("écrire et relire", () => {
  test("un souvenir garde son récit, ses liens et sa date", async () => {
    const t = setup();
    const { _id: me, as } = await signUp(t, "Antoine");
    const brother = await as.mutation(api.v2.sheets.savePerson, { firstname: "Mon frère" });
    const port = await as.mutation(api.v2.sheets.savePlace, { title: "Le port" });
    const camera = await as.mutation(api.v2.sheets.saveThing, { title: "Vieil appareil" });
    const photo = await addMedia(t, me, "k/a.jpg");
    const _id = await as.mutation(api.v2.moments.create, {
      title: "Première sortie en bateau",
      date_time_in: july14,
      person_ids: [brother],
      place_id: port,
      blocks: [
        {
          type: "text",
          id: "1",
          spans: [
            { text: "Papy avait sorti " },
            { text: "son vieil appareil", ref: { type: "thing", _id: camera } },
          ],
        },
        { type: "medias", id: "2", media_ids: [photo] },
        { type: "quote", id: "3", text: "Tiens la barre, toi." },
      ],
    });
    const moment = await as.query(api.v2.moments.get, { _id });
    expect(moment).toMatchObject({
      role: "owner",
      excerpt: "Tiens la barre, toi.",
      cover_media_id: photo,
      place_name: "Le port",
      happened_at: Date.UTC(2016, 6, 14, 6),
    });
    expect(moment.persons).toHaveLength(1);

    const sheet = await as.query(api.v2.sheets.get, { ref: { type: "thing", _id: camera } });
    expect(sheet.moments.map((m) => m._id)).toEqual([_id]);

    // Une modification partielle ne touche pas au reste ; null vide un champ.
    await as.mutation(api.v2.moments.update, { _id, title: "Le bateau", date_time_in: null });
    const updated = await as.query(api.v2.moments.get, { _id });
    expect(updated).toMatchObject({ title: "Le bateau", happened_at: null, cover_media_id: photo });
    expect(updated.persons).toHaveLength(1);
  });

  test("onze photos, c’est trop ; la photo d’un autre aussi", async () => {
    const t = setup();
    const a = await signUp(t, "Antoine");
    const b = await signUp(t, "Lea");
    const many = await Promise.all(
      Array.from({ length: 11 }, (_, i) => addMedia(t, a._id, `k/${i}.jpg`)),
    );
    const create = (media_ids: typeof many) =>
      a.as.mutation(api.v2.moments.create, {
        blocks: [{ type: "medias", id: "1", media_ids }],
      });
    await expect(create(many)).rejects.toThrow("10 contenus");
    await expect(create([await addMedia(t, b._id, "k/b.jpg")])).rejects.toThrow("introuvable");
  });

  test("supprimer une fiche laisse les souvenirs, sans le lien", async () => {
    const t = setup();
    const { as } = await signUp(t, "Antoine");
    const papy = await as.mutation(api.v2.sheets.savePerson, { firstname: "Papy" });
    const ref = { type: "person" as const, _id: papy };
    const _id = await as.mutation(api.v2.moments.create, {
      title: "Pêche",
      person_ids: [papy],
      blocks: [{ type: "text", id: "1", spans: [{ text: "Papy", ref }] }],
    });
    await as.mutation(api.v2.sheets.remove, { ref });
    const moment = await as.query(api.v2.moments.get, { _id });
    expect(moment.persons).toEqual([]);
    expect(moment.blocks).toEqual([{ type: "text", id: "1", spans: [{ text: "Papy" }] }]);
  });

  test("les liens libres se lisent dans les deux sens", async () => {
    const t = setup();
    const { as } = await signUp(t, "Antoine");
    const house = await as.mutation(api.v2.sheets.savePlace, { title: "La maison" });
    const _id = await as.mutation(api.v2.moments.create, { title: "Noël" });
    const a = { type: "place" as const, _id: house };
    const b = { type: "moment" as const, _id };
    await as.mutation(api.v2.links.connect, { a, b });
    expect((await as.query(api.v2.moments.get, { _id })).related).toHaveLength(1);
    expect((await as.query(api.v2.sheets.get, { ref: a })).moments).toHaveLength(1);
    await as.mutation(api.v2.links.disconnect, { a: b, b: a });
    expect((await as.query(api.v2.moments.get, { _id })).related).toEqual([]);
  });
});

describe("privé par défaut", () => {
  test("personne d’autre n’ouvre un souvenir ni sa photo, puis le partage l’ouvre", async () => {
    const t = setup();
    const a = await signUp(t, "Antoine");
    const b = await signUp(t, "Lea");
    await befriend(t, a, b);
    const photo = await addMedia(t, a._id, "k/a.jpg");
    const camera = await a.as.mutation(api.v2.sheets.saveThing, { title: "Appareil" });
    const _id = await a.as.mutation(api.v2.moments.create, {
      title: "Bateau",
      thing_ids: [camera],
      emotion: { valence: 1, intensity: 1, source: "manual" },
      blocks: [
        { type: "text", id: "0", spans: [{ text: "x", ref: { type: "thing", _id: camera } }] },
        { type: "medias", id: "1", media_ids: [photo] },
      ],
    });
    const seen = () => b.as.query(internal.v2.medias.readable, { media_ids: [photo] });
    await expect(b.as.query(api.v2.moments.get, { _id })).rejects.toThrow("Introuvable");
    expect(await seen()).toEqual([]);
    expect((await b.as.action(api.v2.medias.getUrls, { media_ids: [photo] })).medias).toEqual([]);

    const ref = { type: "moment" as const, _id };
    await a.as.mutation(api.v2.sharing.set, { ref, user_ids: [b._id] });
    const guest = await b.as.query(api.v2.moments.get, { _id });
    expect(guest).toMatchObject({ role: "guest", emotion: null, author_name: "Antoine" });
    expect(guest).not.toHaveProperty("themes");
    expect(guest.things).toEqual([{ type: "thing", title: "Appareil" }]);
    expect(guest.blocks[0]).toEqual({ type: "text", id: "0", spans: [{ text: "x" }] });
    expect(await seen()).toHaveLength(1);
    // L'original, avec son GPS, reste à l'auteur.
    const { medias } = await b.as.action(api.v2.medias.getUrls, { media_ids: [photo] });
    expect(medias[0].original).toBeNull();
    expect(medias[0].sizes.lg).toContain("X-Amz-Signature");

    await expect(b.as.mutation(api.v2.moments.update, { _id, title: "!" })).rejects.toThrow();
    await expect(b.as.mutation(api.v2.moments.remove, { _id })).rejects.toThrow();
    await expect(b.as.query(api.v2.sharing.get, { ref })).rejects.toThrow();

    const news = await b.as.query(api.v2.me.listNews, page);
    expect(news.page.map((n) => n.kind)).toEqual(["shared"]);

    await a.as.mutation(api.v2.sharing.set, { ref, user_ids: [] });
    await expect(b.as.query(api.v2.moments.get, { _id })).rejects.toThrow();
    expect((await b.as.query(api.v2.me.listNews, page)).page).toEqual([]);
    expect(await seen()).toEqual([]);
  });

  test("on ne partage pas avec un inconnu", async () => {
    const t = setup();
    const a = await signUp(t, "Antoine");
    const b = await signUp(t, "Inconnu");
    const _id = await a.as.mutation(api.v2.moments.create, { title: "x" });
    await expect(
      a.as.mutation(api.v2.sharing.set, { ref: { type: "moment", _id }, user_ids: [b._id] }),
    ).rejects.toThrow("contacts");
  });

  test("un brouillon partagé reste fermé jusqu’à ce qu’il soit gardé", async () => {
    const t = setup();
    const a = await signUp(t, "Antoine");
    const b = await signUp(t, "Lea");
    await befriend(t, a, b);
    const _id = await a.as.mutation(api.v2.moments.create, { title: "x", status: "unfinished" });
    await a.as.mutation(api.v2.sharing.set, { ref: { type: "moment", _id }, user_ids: [b._id] });
    await expect(b.as.query(api.v2.moments.get, { _id })).rejects.toThrow();
    expect((await b.as.query(api.v2.me.listNews, page)).page).toEqual([]);
    await a.as.mutation(api.v2.moments.update, { _id, status: "completed" });
    expect(await b.as.query(api.v2.moments.listShared)).toHaveLength(1);
    expect((await b.as.query(api.v2.me.listNews, page)).page).toHaveLength(1);
  });
});

describe("souvenirs masqués", () => {
  test("ils n’apparaissent nulle part, puis s’ouvrent avec le code", async () => {
    const t = setup();
    const a = await signUp(t, "Antoine");
    const b = await signUp(t, "Lea");
    await befriend(t, a, b);
    const papy = await a.as.mutation(api.v2.sheets.savePerson, { firstname: "Papy" });
    const _id = await a.as.mutation(api.v2.moments.create, {
      title: "Secret",
      date_time_in: july14,
      person_ids: [papy],
    });
    const visible = await a.as.mutation(api.v2.moments.create, { title: "Visible", person_ids: [papy] });
    await a.as.mutation(api.v2.sharing.set, { ref: { type: "moment", _id }, user_ids: [b._id] });
    await a.as.mutation(api.v2.moments.update, { _id, is_secret: true });

    await expect(a.as.query(api.v2.moments.get, { _id })).rejects.toThrow();
    await expect(b.as.query(api.v2.moments.get, { _id })).rejects.toThrow();
    const lists = [
      (await a.as.query(api.v2.moments.list, page)).page,
      (await a.as.query(api.v2.explore.search, { filters: {} })).items,
      (await a.as.query(api.v2.explore.surface, { seed: 1, count: 10 })),
      (await a.as.query(api.v2.explore.dive, { seed: 1, from: { type: "person", _id: papy } })).map((d) => d.moment),
      (await a.as.query(api.v2.sheets.get, { ref: { type: "person", _id: papy } })).moments,
    ];
    for (const list of lists) expect(list.map((m) => m._id)).toEqual([visible]);
    expect(await a.as.query(api.v2.explore.onThisDay, { year: 2026, month: 7, day: 14 })).toEqual([]);
    expect(await a.as.query(api.v2.masked.list)).toEqual([]);

    expect(await a.as.action(api.v2.maskedCode.unlock, { code: "1234" })).toEqual({ ok: false, reason: "no_code" });
    await a.as.action(api.v2.maskedCode.setCode, { code: "1234" });
    expect(await a.as.action(api.v2.maskedCode.unlock, { code: "0000" })).toEqual({ ok: false, reason: "wrong" });
    expect(await a.as.action(api.v2.maskedCode.unlock, { code: "1234" })).toEqual({ ok: true });
    expect(await a.as.query(api.v2.masked.list)).toHaveLength(1);
    expect(await a.as.query(api.v2.moments.get, { _id })).toMatchObject({ is_secret: true });
    // Une autre session du même compte reste fermée.
    const elsewhere = t.withIdentity({ subject: `${a._id}|autre` });
    expect(await elsewhere.query(api.v2.masked.list)).toEqual([]);
    // Même déverrouillé, il ne se glisse pas dans les listes.
    expect((await a.as.query(api.v2.moments.list, page)).page).toHaveLength(1);

    vi.advanceTimersByTime(11 * 60 * 1000);
    expect(await a.as.query(api.v2.masked.list)).toEqual([]);
  });

  test("cinq mauvais codes bloquent, même en parallèle", async () => {
    const t = setup();
    const a = await signUp(t, "Antoine");
    await a.as.action(api.v2.maskedCode.setCode, { code: "1234" });
    const tries = await Promise.all(
      Array.from({ length: 8 }, () => a.as.action(api.v2.maskedCode.unlock, { code: "9999" })),
    );
    expect(tries.filter((r) => !r.ok && r.reason === "wrong")).toHaveLength(5);
    expect(await a.as.action(api.v2.maskedCode.unlock, { code: "1234" })).toMatchObject({ reason: "locked" });
    expect(await a.as.action(api.v2.maskedCode.setCode, { code: "5678", current: "1234" })).toMatchObject({ ok: false });
    vi.advanceTimersByTime(16 * 60 * 1000);
    expect(await a.as.action(api.v2.maskedCode.unlock, { code: "1234" })).toEqual({ ok: true });
  });
});

describe("explorer", () => {
  test("filtrer par personne, saison, mots, et retrouver un ami dans ses propres souvenirs", async () => {
    const t = setup();
    const a = await signUp(t, "Antoine");
    const b = await signUp(t, "Lea");
    await befriend(t, a, b);
    const lea = await a.as.mutation(api.v2.sheets.savePerson, { firstname: "Léa" });
    await a.as.mutation(api.v2.people.linkPerson, { person_id: lea, user_id: b._id, opening: { mode: "none" } });
    const boat = await a.as.mutation(api.v2.moments.create, {
      title: "Bateau", date_time_in: july14, person_ids: [lea], blocks: [text("La mer était calme.")],
      emotion: { valence: 0.9, intensity: 1, source: "manual" }, themes: ["Mer"],
    });
    await a.as.mutation(api.v2.moments.create, { title: "Ski", date_time_in: { year: 2020, month: 2 } });
    const hers = await b.as.mutation(api.v2.moments.create, { title: "Chez Léa" });
    await b.as.mutation(api.v2.sharing.set, { ref: { type: "moment", _id: hers }, user_ids: [a._id] });
    const search = async (filters: object) =>
      (await a.as.query(api.v2.explore.search, { filters })).items.map((m) => m._id);
    expect(await search({ months: [6, 7, 8] })).toEqual([boat]);
    expect(await search({ text: "MÈR calme" })).toEqual([boat]);
    expect(await search({ themes: ["mer"], valence: { min: 0.5, max: 1 } })).toEqual([boat]);
    expect(await search({ from: Date.UTC(2016, 0, 1), to: Date.UTC(2017, 0, 1) })).toEqual([boat]);
    expect(await search({ person_ids: [lea] })).toEqual([boat, hers]);
    expect(await search({ person_ids: [lea], include_shared: false })).toEqual([boat]);
  });

  test("la plongée donne ses raisons, et garde une place au hasard", async () => {
    const t = setup();
    const { as } = await signUp(t, "Antoine");
    const papy = await as.mutation(api.v2.sheets.savePerson, { firstname: "Papy" });
    const from = await as.mutation(api.v2.moments.create, { title: "A", person_ids: [papy], themes: ["bateau"] });
    const same = await as.mutation(api.v2.moments.create, { title: "B", person_ids: [papy] });
    const theme = await as.mutation(api.v2.moments.create, { title: "C", themes: ["bateau"] });
    const other = await as.mutation(api.v2.moments.create, { title: "D" });
    const args = { from: { type: "moment" as const, _id: from }, seed: 7 };
    const dive = await as.query(api.v2.explore.dive, args);
    const why = Object.fromEntries(dive.map((d) => [d.moment._id, d.why]));
    expect(why).toEqual({
      [same]: { kind: "person", label: "Papy" },
      [theme]: { kind: "theme", label: "bateau" },
      [other]: { kind: "chance", label: null },
    });
    expect(await as.query(api.v2.explore.dive, args)).toEqual(dive);
  });

  test("un mariage de trois jours se regroupe, puis se sépare", async () => {
    const t = setup();
    const { as } = await signUp(t, "Antoine");
    const place_id = await as.mutation(api.v2.sheets.savePlace, { title: "Le domaine" });
    const ids = [];
    for (const day of [8, 9, 10])
      ids.push(await as.mutation(api.v2.moments.create, { title: `${day}`, place_id, date_time_in: { year: 2018, month: 6, day } }));
    await as.mutation(api.v2.moments.create, { title: "loin", place_id, date_time_in: { year: 2018, month: 6, day: 20 } });
    const groups = await as.query(api.v2.collections.suggest);
    expect(groups.map((g) => g.map((m) => m._id))).toEqual([ids]);
    await as.mutation(api.v2.collections.decide, { moment_ids: ids, status: "dismissed" });
    expect(await as.query(api.v2.collections.suggest)).toEqual([]);
  });
});
