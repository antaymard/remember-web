import { v, type Infer } from "convex/values";

export const itemTypeValidator = v.union(
  v.literal("moment"),
  v.literal("person"),
  v.literal("place"),
  v.literal("thing"),
);
export type ItemType = Infer<typeof itemTypeValidator>;

export const itemRefValidator = v.union(
  v.object({ type: v.literal("moment"), _id: v.id("moments") }),
  v.object({ type: v.literal("person"), _id: v.id("persons") }),
  v.object({ type: v.literal("place"), _id: v.id("places") }),
  v.object({ type: v.literal("thing"), _id: v.id("things") }),
);
export type ItemRef = Infer<typeof itemRefValidator>;

export const linkKindValidator = v.union(
  v.literal("present"), // moment → personne présente
  v.literal("located"), // moment → fiche lieu
  v.literal("features"), // moment → objet qu'on y voit
  v.literal("mentioned"), // moment → fiche citée dans le texte
  v.literal("related"), // lien libre entre deux fiches
);
export type LinkKind = Infer<typeof linkKindValidator>;

export const newsKindValidator = v.union(
  v.literal("wink"),
  v.literal("comment"),
  v.literal("shared"),
  v.literal("same_day"),
  v.literal("joined"),
  v.literal("anniversary"),
);
export type NewsKind = Infer<typeof newsKindValidator>;

// Un morceau de texte, éventuellement cliquable vers une fiche.
export const spanValidator = v.object({
  text: v.string(),
  ref: v.optional(itemRefValidator),
});

export const blockValidator = v.union(
  v.object({
    type: v.literal("text"),
    id: v.string(),
    spans: v.array(spanValidator),
  }),
  v.object({ type: v.literal("quote"), id: v.string(), text: v.string() }),
  v.object({
    type: v.literal("medias"),
    id: v.string(),
    media_ids: v.array(v.id("medias")),
    caption: v.optional(v.string()),
  }),
);
export const blocksValidator = v.array(blockValidator);
export type Block = Infer<typeof blockValidator>;

export const locationValidator = v.object({
  latitude: v.optional(v.number()),
  longitude: v.optional(v.number()),
  address: v.optional(v.string()),
  poi_name: v.optional(v.string()),
});
export type Location = Infer<typeof locationValidator>;

const sourceValidator = v.union(v.literal("manual"), v.literal("auto"));

export const emotionValidator = v.object({
  valence: v.number(), // -1 (triste) à 1 (heureux)
  intensity: v.number(), // 0 (léger) à 1 (intense)
  source: sourceValidator,
});

export const weatherConditionValidator = v.union(
  v.literal("sun"),
  v.literal("clouds"),
  v.literal("fog"),
  v.literal("rain"),
  v.literal("storm"),
  v.literal("snow"),
);
export type WeatherCondition = Infer<typeof weatherConditionValidator>;

export const weatherValidator = v.object({
  condition: weatherConditionValidator,
  temperature: v.optional(v.number()),
  source: sourceValidator,
});
