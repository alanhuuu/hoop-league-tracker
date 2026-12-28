export const SAVED_PLAYERS_LEAGUE = 290;
export const SAVED_PLAYERS_SEASON = "2026-27";

export function parseSavedPlayerId(id: string): number | null {
  if (!/^[1-9]\d*$/.test(id)) return null;
  const value = Number(id);
  return Number.isSafeInteger(value) && value <= 2147483647 ? value : null;
}

export function parseSavedPlayerIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.some((id) => typeof id !== "number" || parseSavedPlayerId(String(id)) === null)) {
    throw new Error("Invalid saved players response.");
  }
  return [...new Set(value as number[])];
}
