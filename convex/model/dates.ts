import type { Infer } from "convex/values";
import type { flexibleDateTime } from "../schema";

export type FlexibleDate = Infer<typeof flexibleDateTime>;

export const DAY_MS = 24 * 60 * 60 * 1000;

// Les dates d'un souvenir sont des heures « au mur », sans fuseau. On les
// range en UTC, uniquement pour pouvoir les trier et les comparer.

/** Début de la période couverte (2016 → 1er janvier 2016 ; mois de 1 à 12). */
export function startOf(date: FlexibleDate | undefined): number | undefined {
  if (!date?.year) return undefined;
  const { year, month, day, hour, min } = date;
  const at = new Date(0);
  at.setUTCFullYear(year, month ? month - 1 : 0, month && day ? day : 1);
  at.setUTCHours(day ? (hour ?? 0) : 0, day ? (min ?? 0) : 0);
  return at.getTime();
}

/** Fin de la période couverte (2016 → dernière milliseconde de 2016). */
export function endOf(date: FlexibleDate | undefined): number | undefined {
  const start = startOf(date);
  if (start === undefined || !date) return undefined;
  const at = new Date(start);
  if (!date.month) at.setUTCFullYear(at.getUTCFullYear() + 1);
  else if (!date.day) at.setUTCMonth(at.getUTCMonth() + 1);
  else {
    at.setUTCHours(0, 0);
    at.setUTCDate(at.getUTCDate() + 1);
  }
  return at.getTime() - 1;
}

/** "07-14", seulement si le jour est connu. */
export function monthDayOf(date: FlexibleDate | undefined): string | undefined {
  if (!date?.year || !date.month || !date.day) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.month)}-${pad(date.day)}`;
}

/** Âge révolu, ou undefined si l'une des dates est trop vague. */
export function ageAt(
  birth: FlexibleDate | undefined,
  at: number | undefined,
): number | undefined {
  if (!birth?.year || at === undefined) return undefined;
  const then = new Date(at);
  let age = then.getUTCFullYear() - birth.year;
  if (birth.month) {
    const thenKey = (then.getUTCMonth() + 1) * 100 + then.getUTCDate();
    if (thenKey < birth.month * 100 + (birth.day ?? 1)) age--;
  }
  return age >= 0 ? age : undefined;
}
