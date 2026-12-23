// @vitest-environment node
import sharp from "sharp";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { r2Client } from "../convex/utils/r2";
import { setup, signUp } from "./setup";

/** Un R2 en mémoire, derrière le vrai client. */
const bucket = new Map<string, Uint8Array>();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
  bucket.clear();
  vi.spyOn(r2Client, "send").mockImplementation((async (command: {
    constructor: { name: string };
    input: { Key: string; Body: Uint8Array; Delete: { Objects: { Key: string }[] } };
  }) => {
    const { Key, Body, Delete } = command.input;
    const missing = Object.assign(new Error("404"), { $metadata: { httpStatusCode: 404 } });
    switch (command.constructor.name) {
      case "PutObjectCommand":
        bucket.set(Key, Body);
        return {};
      case "DeleteObjectsCommand":
        for (const object of Delete.Objects) bucket.delete(object.Key);
        return {};
      default: {
        const file = bucket.get(Key);
        if (!file) throw missing;
        return { ContentLength: file.length, Body: { transformToByteArray: async () => file } };
      }
    }
  }) as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("envoyer une photo, en tirer les tailles, puis tout effacer", async () => {
  const t = setup();
  const { as } = await signUp(t, "Antoine");
  const { media_id, uploadUrl } = await as.action(api.v2.medias.prepareUpload, {
    filename: "la mer.jpg", mime_type: "image/jpeg", size: 10,
  });
  expect(uploadUrl).toContain("X-Amz-Signature");
  await expect(as.action(api.v2.files.confirmUpload, { media_id })).rejects.toThrow("pas encore arrivé");

  const key = await t.run(async (ctx) => (await ctx.db.get(media_id))?.key ?? "");
  bucket.set(
    key,
    await sharp({ create: { width: 3000, height: 1500, channels: 3, background: "teal" } })
      .withExif({ IFD0: { Copyright: "privé" } }).jpeg().toBuffer(),
  );
  await as.action(api.v2.files.confirmUpload, { media_id });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(bucket.size).toBe(6);
  const lg = [...bucket].find(([k]) => k.endsWith("_lg.webp"));
  const meta = await sharp(lg?.[1]).metadata();
  expect(meta).toMatchObject({ width: 1200, height: 600, format: "webp" });
  expect(meta.exif).toBeUndefined();

  const _id = await as.mutation(api.v2.moments.create, {
    blocks: [{ type: "medias", id: "1", media_ids: [media_id] }],
  });
  const { medias } = await as.action(api.v2.medias.getUrls, { media_ids: [media_id] });
  expect(Object.keys(medias[0].sizes)).toHaveLength(5);

  await as.mutation(api.v2.moments.remove, { _id });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(bucket.size).toBe(0);
});

test("les envois abandonnés sont effacés, pas ceux d’un souvenir", async () => {
  const t = setup();
  const { as } = await signUp(t, "Antoine");
  const add = () => as.action(api.v2.medias.prepareUpload, { filename: "a.png", mime_type: "image/png", size: 1 });
  const kept = await add();
  const lost = await add();
  await as.mutation(api.v2.moments.create, { blocks: [{ type: "medias", id: "1", media_ids: [kept.media_id] }] });
  vi.advanceTimersByTime(25 * 60 * 60 * 1000);
  await t.mutation(internal.v2.medias.purgeOrphans, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const left = await t.run(async (ctx) => (await ctx.db.query("medias").collect()).map((m) => m._id));
  expect(left).toEqual([kept.media_id]);
  expect(left).not.toContain(lost.media_id);
});

test("la météo est proposée d’après l’heure, avec une position arrondie", async () => {
  const t = setup();
  const { as } = await signUp(t, "Antoine");
  const fetchMock = vi.fn(async () =>
    Response.json({ hourly: { weather_code: Array.from({ length: 24 }, (_, h) => (h === 6 ? 0 : 63)), temperature_2m: Array(24).fill(18) } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const args = { point: { latitude: 48.12345, longitude: -4.56789 }, date: { year: 2016, month: 7, day: 14, hour: 6 } };
  expect(await as.action(api.v2.suggest.weather, args)).toEqual({ condition: "sun", temperature: 18 });
  const [url] = fetchMock.mock.calls[0] as unknown as [string];
  expect(url).toContain("latitude=48.1&longitude=-4.6&start_date=2016-07-14");
  expect(await as.action(api.v2.suggest.weather, { ...args, date: { year: 2016 } })).toBeNull();
});
