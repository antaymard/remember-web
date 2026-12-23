import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { action, query } from "../_generated/server";
import {
  getItem,
  MAX_SCAN,
  myVisibleMoments,
  requireUser,
} from "../model/access";
import { sheetCard } from "../model/cards";
import { DAY_MS, monthDayOf } from "../model/dates";
import { distanceKm, pointOf } from "../model/geo";
import { linksFrom } from "../model/links";
import type { WeatherCondition } from "../model/validators";
import { flexibleDateTime } from "../schema";
import { requireAuth } from "../utils/requireAuth";

// « C'est bien ça ? » : ce que l'app propose pendant la saisie. Rien n'est
// enregistré ici, la personne confirme toujours.

const pointValidator = v.object({
  latitude: v.number(),
  longitude: v.number(),
});

const NEARBY_KM = 1;

/** Lieux et personnes probables, d'après la position, la date et l'habitude. */
export const forCapture = query({
  args: {
    point: v.optional(pointValidator),
    happened_at: v.optional(v.number()),
  },
  handler: async (ctx, { point, happened_at }) => {
    const userId = await requireUser(ctx);

    const places = await ctx.db
      .query("places")
      .withIndex("by_creator", (q) => q.eq("creator_id", userId))
      .take(MAX_SCAN);
    const nearby = places
      .flatMap((place) => {
        const at = pointOf(place.location);
        if (!point || !at) return [];
        const distance_km = distanceKm(point, at);
        return distance_km <= NEARBY_KM
          ? [{ ...sheetCard("place", place), distance_km }]
          : [];
      })
      .sort((a, b) => a.distance_km - b.distance_km)
      .slice(0, 5);

    // Qui était là au même endroit ou aux mêmes dates, sinon qui revient souvent.
    const scores = new Map<string, number>();
    for (const moment of (await myVisibleMoments(ctx, userId)).slice(0, 300)) {
      const at = pointOf(moment.location);
      let weight = 1;
      if (point && at && distanceKm(point, at) <= NEARBY_KM) weight += 5;
      if (
        happened_at !== undefined &&
        moment.happened_at !== undefined &&
        Math.abs(moment.happened_at - happened_at) <= 2 * DAY_MS
      )
        weight += 10;
      for (const link of await linksFrom(ctx, moment._id, "present"))
        scores.set(link.to_id, (scores.get(link.to_id) ?? 0) + weight);
    }
    const persons = [];
    for (const [id] of [...scores].sort((a, b) => b[1] - a[1]).slice(0, 6)) {
      const person = await getItem(ctx, "person", id);
      if (person) persons.push(sheetCard("person", person as Doc<"persons">));
    }
    return { places: nearby, persons };
  },
});

/** Codes météo de l'OMM, tels que renvoyés par Open-Meteo. */
export function conditionOf(code: number): WeatherCondition {
  if (code <= 1) return "sun";
  if (code <= 3) return "clouds";
  if (code <= 48) return "fog";
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  return "rain";
}

interface WeatherSuggestion {
  condition: WeatherCondition;
  temperature: number;
}

/**
 * La météo d'un lieu à une date (Open-Meteo, gratuit hors usage commercial).
 * La position envoyée est arrondie à environ 10 km. null si on ne sait pas.
 */
export const weather = action({
  args: { point: pointValidator, date: flexibleDateTime },
  handler: async (
    ctx,
    { point, date },
  ): Promise<WeatherSuggestion | null> => {
    await requireAuth(ctx, true);
    const monthDay = monthDayOf(date);
    if (!date.year || !monthDay) return null;
    const day = `${String(date.year).padStart(4, "0")}-${monthDay}`;
    const params = new URLSearchParams({
      latitude: point.latitude.toFixed(1),
      longitude: point.longitude.toFixed(1),
      start_date: day,
      end_date: day,
      hourly: "temperature_2m,weather_code",
      timezone: "auto",
    });
    try {
      const response = await fetch(
        `https://archive-api.open-meteo.com/v1/archive?${params}`,
      );
      if (!response.ok) return null;
      const { hourly } = (await response.json()) as {
        hourly?: {
          temperature_2m?: (number | null)[];
          weather_code?: (number | null)[];
        };
      };
      const hour = date.hour ?? 14;
      const code = hourly?.weather_code?.[hour];
      const temperature = hourly?.temperature_2m?.[hour];
      if (typeof code !== "number" || typeof temperature !== "number")
        return null;
      return { condition: conditionOf(code), temperature };
    } catch {
      // Une proposition en moins ne doit pas bloquer la saisie.
      return null;
    }
  },
});
