import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { befriend, setup, signUp } from "./setup";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const page = { paginationOpts: { numItems: 50, cursor: null } };

describe("se retrouver", () => {
  test("inviter, accepter, relier la fiche sans rien ouvrir par surprise", async () => {
    const t = setup();
    const a = await signUp(t, "Antoine");
    const b = await signUp(t, "Paul");
    const c = await signUp(t, "Curieux");
    const brother = await a.as.mutation(api.v2.sheets.savePerson, { firstname: "Mon frère" });
    const moment = (title: string, share_with_present: boolean) =>
      a.as.mutation(api.v2.moments.create, { title, person_ids: [brother], share_with_present });
    const old = await moment("Avant", true);

    const { token } = await a.as.action(api.v2.people.invite, { person_id: brother });
    expect(await t.query(api.v2.people.previewInvitation, { token })).toEqual({ firstname: "Antoine" });
    await b.as.mutation(api.v2.people.acceptInvitation, { token });
    await expect(c.as.mutation(api.v2.people.acceptInvitation, { token })).rejects.toThrow();
    expect((await a.as.query(api.v2.me.listNews, page)).page[0]).toMatchObject({ kind: "joined", person_id: brother });

    vi.advanceTimersByTime(1000);
    const link = (opening: { mode: "all" } | { mode: "none" }) =>
      a.as.mutation(api.v2.people.linkPerson, { person_id: brother, user_id: b._id, opening });
    await link({ mode: "none" });
    const seen = async () => (await b.as.query(api.v2.moments.listShared)).map((m) => m._id).sort();
    expect(await seen()).toEqual([]);

    // Les nouveaux souvenirs suivent leur propre réglage.
    vi.advanceTimersByTime(1000);
    const after = await moment("Après", true);
    const kept = await moment("Pour moi", false);
    expect(await seen()).toEqual([after]);

    await link({ mode: "all" });
    expect(await seen()).toEqual([old, after, kept].sort());
    const news = (await b.as.query(api.v2.me.listNews, page)).page;
    expect(news.map((n) => n.count)).toEqual([2, null]);

    // Sa fiche reste invisible pour lui.
    await expect(b.as.query(api.v2.sheets.get, { ref: { type: "person", _id: brother } })).rejects.toThrow();

    await b.as.mutation(api.v2.people.removeContact, { user_id: a._id });
    expect(await seen()).toEqual([]);
    expect(await a.as.query(api.v2.people.listContacts)).toEqual([]);
  });
});

describe("autour d’un souvenir", () => {
  async function shared() {
    const t = setup();
    const a = await signUp(t, "Antoine");
    const b = await signUp(t, "Paul");
    const c = await signUp(t, "Curieux");
    await befriend(t, a, b);
    const moment_id = await a.as.mutation(api.v2.moments.create, {
      title: "Bateau", date_time_in: { year: 2016, month: 7, day: 14 },
    });
    await a.as.mutation(api.v2.sharing.set, { ref: { type: "moment", _id: moment_id }, user_ids: [b._id] });
    return { t, a, b, c, moment_id };
  }

  test("anecdotes : ceux qui ont accès, et eux seuls", async () => {
    const { a, b, c, moment_id } = await shared();
    const _id = await b.as.mutation(api.v2.exchanges.addComment, { moment_id, text: "Tu ronflais." });
    await expect(c.as.mutation(api.v2.exchanges.addComment, { moment_id, text: "?" })).rejects.toThrow();
    await expect(c.as.query(api.v2.exchanges.listComments, { moment_id })).rejects.toThrow();
    await expect(a.as.mutation(api.v2.exchanges.editComment, { _id, text: "non" })).rejects.toThrow();
    expect((await a.as.query(api.v2.me.listNews, page)).page[0]).toMatchObject({ kind: "comment", comment_text: "Tu ronflais." });
    await a.as.mutation(api.v2.exchanges.removeComment, { _id });
    expect(await b.as.query(api.v2.exchanges.listComments, { moment_id })).toEqual([]);
  });

  test("la part personnelle ne se voit que si on la confie", async () => {
    const { a, b, c, moment_id } = await shared();
    await a.as.mutation(api.v2.exchanges.saveNote, { moment_id, text: "J’étais ému." });
    expect((await b.as.query(api.v2.exchanges.getNotes, { moment_id })).confided).toEqual([]);
    await expect(
      a.as.mutation(api.v2.exchanges.saveNote, { moment_id, text: "x", shared_with: [c._id] }),
    ).rejects.toThrow("accès");
    await a.as.mutation(api.v2.exchanges.saveNote, { moment_id, text: "J’étais ému.", shared_with: [b._id] });
    expect((await b.as.query(api.v2.exchanges.getNotes, { moment_id })).confided).toHaveLength(1);
  });

  test("clin d’œil : seulement aux personnes choisies", async () => {
    const { a, b, c, moment_id } = await shared();
    await b.as.mutation(api.v2.exchanges.wink, { moment_id, to: [] });
    expect((await a.as.query(api.v2.me.listNews, page)).page).toEqual([]);
    await b.as.mutation(api.v2.exchanges.wink, { moment_id, to: [a._id] });
    expect((await a.as.query(api.v2.me.get))?.unread_news).toBe(1);
    await a.as.mutation(api.v2.me.markNewsRead);
    expect((await a.as.query(api.v2.me.get))?.unread_news).toBe(0);
    await expect(b.as.mutation(api.v2.exchanges.wink, { moment_id, to: [c._id] })).rejects.toThrow();
  });

  test("deux récits du même jour se proposent, se relient, sans révéler un récit privé", async () => {
    const { a, b, moment_id } = await shared();
    const his = await b.as.mutation(api.v2.moments.create, {
      title: "Vu par moi", date_time_in: { year: 2016, month: 7, day: 14 },
    });
    expect((await b.as.query(api.v2.stories.suggest, { moment_id: his })).map((m) => m._id)).toEqual([moment_id]);
    await b.as.mutation(api.v2.stories.connect, { mine: his, other: moment_id });
    expect((await b.as.query(api.v2.stories.get, { moment_id: his }))).toHaveLength(1);
    expect(await a.as.query(api.v2.stories.get, { moment_id })).toEqual([]);
    await b.as.mutation(api.v2.sharing.set, { ref: { type: "moment", _id: his }, user_ids: [a._id] });
    expect(await a.as.query(api.v2.stories.get, { moment_id })).toHaveLength(1);
    const kinds = (await a.as.query(api.v2.me.listNews, page)).page.map((n) => n.kind);
    expect(kinds).toEqual(["same_day", "shared"]);
    await b.as.mutation(api.v2.moments.remove, { _id: his });
    expect(await a.as.query(api.v2.stories.get, { moment_id })).toEqual([]);
  });

  test("où en était chacun : les contextes privés restent chez leur auteur", async () => {
    const { a, b, moment_id } = await shared();
    const save = (label: string, is_private?: boolean) =>
      a.as.mutation(api.v2.contexts.save, {
        kind: "period", label, start: { year: 2013 }, end: { year: 2016 }, is_private,
      });
    await save("Je cherchais à partir");
    await save("Premier emploi", false);
    await a.as.mutation(api.v2.contexts.save, { kind: "milestone", label: "Mariage", start: { year: 2018, month: 6 }, is_private: false });
    const labels = async (who: typeof a) =>
      (await who.as.query(api.v2.contexts.atMoment, { moment_id }))[0].current.map((c) => c?.label);
    expect(await labels(a)).toEqual(["Je cherchais à partir", "Premier emploi"]);
    expect(await labels(b)).toEqual(["Premier emploi"]);
    const [me] = await a.as.query(api.v2.contexts.atMoment, { moment_id });
    expect(me.next?.label).toBe("Mariage");
  });

  test("« il y a un an » prévient une fois, sauf si on l’a coupé", async () => {
    const { t, a, b } = await shared();
    vi.setSystemTime(new Date("2026-07-14T17:00:00Z"));
    await b.as.mutation(api.v2.moments.create, { title: "x", date_time_in: { year: 2020, month: 7, day: 14 } });
    await b.as.mutation(api.v2.me.updateSettings, { notify_anniversaries: false });
    await t.mutation(internal.v2.anniversaries.send, {});
    const kinds = async (who: typeof a) =>
      (await who.as.query(api.v2.me.listNews, page)).page.filter((n) => n.kind === "anniversary").map((n) => n.count);
    expect(await kinds(a)).toEqual([10]);
    expect(await kinds(b)).toEqual([]);
  });
});

describe("IA", () => {
  const reply = (content: object) =>
    vi.fn(async () => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] }));
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  test("un récit dicté retrouve les fiches existantes et propose les autres", async () => {
    const t = setup();
    const { as } = await signUp(t, "Antoine");
    const brother = await as.mutation(api.v2.sheets.savePerson, { firstname: "Mon frère" });
    vi.stubEnv("MISTRAL_API_KEY", "clé");
    const fetchMock = reply({
      title: "Bateau", text: "Parti avec mon frère et papy.", quote: null,
      mentions: [
        { words: "mon frère", kind: "person", known: "p0", name: "Mon frère", present: true },
        { words: "papy", kind: "person", known: "p9", name: "Papy", present: true },
      ],
      date: { year: 2016, month: null, day: null, hour: null, min: null },
      emotion: { valence: 3, intensity: 0.5 }, weather: "sun", themes: ["Bateau"],
    });
    vi.stubGlobal("fetch", fetchMock);
    const story = await as.action(api.v2.ai.readStory, { story: "euh parti…", today: "2026-12-23" });
    expect(story).toMatchObject({
      person_ids: [brother], new_sheets: [{ type: "person", name: "Papy" }],
      date_time_in: { year: 2016 }, emotion: { valence: 1 }, themes: ["bateau"],
    });
    expect(story.blocks[0]).toMatchObject({
      spans: [{ text: "Parti avec " }, { text: "mon frère", ref: { type: "person", _id: brother } }, { text: " et papy." }],
    });
    // La proposition s'enregistre telle quelle.
    await as.mutation(api.v2.moments.create, { title: story.title, blocks: story.blocks, emotion: story.emotion });
  });

  test("rien ne part sans l’option, ni jamais pour un souvenir masqué", async () => {
    const t = setup();
    const { as } = await signUp(t, "Antoine");
    vi.stubEnv("MISTRAL_API_KEY", "clé");
    const fetchMock = reply({ themes: ["mer"], emotion: null });
    vi.stubGlobal("fetch", fetchMock);
    const run = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    await as.mutation(api.v2.moments.create, { title: "Sans option" });
    await run();
    await as.mutation(api.v2.me.updateSettings, { ai_analysis: true });
    await as.mutation(api.v2.moments.create, { title: "Masqué", is_secret: true });
    await run();
    expect(fetchMock).not.toHaveBeenCalled();
    const _id = await as.mutation(api.v2.moments.create, { title: "Plage" });
    await run();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await as.query(api.v2.moments.get, { _id })).themes).toEqual(["mer"]);
  });
});
