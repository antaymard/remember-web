import type { Block } from "./validators";

/** Minuscules, sans accents ni ponctuation : pour comparer des textes. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function blocksToText(blocks: Block[]): string {
  return blocks
    .map((block) => {
      if (block.type === "text") return block.spans.map((s) => s.text).join("");
      if (block.type === "quote") return `« ${block.text} »`;
      return block.caption ?? "";
    })
    .filter((text) => text.trim().length > 0)
    .join("\n\n");
}

/** Une phrase à montrer sur une carte : une citation, sinon le début du texte. */
export function excerptOf(blocks: Block[]): string | undefined {
  const quote = blocks.find((b) => b.type === "quote");
  const text = quote?.type === "quote" ? quote.text : blocksToText(blocks);
  if (!text) return undefined;
  return text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text;
}

/** Thèmes comparables entre eux : normalisés, sans doublon. */
export function cleanThemes(themes: string[]): string[] {
  return [...new Set(themes.map(normalize).filter((t) => t.length > 0))].slice(
    0,
    12,
  );
}

export function searchTextOf(...parts: (string | undefined)[]): string {
  return normalize(parts.filter(Boolean).join(" "));
}
