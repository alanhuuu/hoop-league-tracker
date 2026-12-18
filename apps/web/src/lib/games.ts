export const SCHEDULE_TIME_ZONE = "Europe/Belgrade";

const periods = ["first_team_q1", "first_team_q2", "first_team_q3", "first_team_q4", "first_team_overtime",
  "second_team_q1", "second_team_q2", "second_team_q3", "second_team_q4", "second_team_overtime"] as const;
export type ScheduleScore = Partial<Record<(typeof periods)[number], number | null>> & { id?: number };

/** JSON contract for GET /api/games; timestamps cross the API as strings. */
export type ScheduleGame = {
  contestId: number;
  round: number;
  time: string;
  firstTeamId: number;
  secondTeamId: number;
  firstTeamName: string | null;
  secondTeamName: string | null;
  // Preserve future source statuses; the UI gives unrecognized values a fallback.
  gameStatus: string;
  score: ScheduleScore | null;
  winnerId: number | null;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function positiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function parseGamesResponse(value: unknown): ScheduleGame[] {
  if (!Array.isArray(value)) throw new Error("Invalid schedule.");
  const ids = new Set<number>();
  return value.map((row: unknown) => {
    if (!record(row) || !positiveId(row.contestId) || ids.has(row.contestId) || !positiveId(row.round) ||
        !positiveId(row.firstTeamId) || !positiveId(row.secondTeamId) || row.firstTeamId === row.secondTeamId ||
        typeof row.time !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(row.time) || !Number.isFinite(Date.parse(row.time)) ||
        !(row.firstTeamName === null || typeof row.firstTeamName === "string") ||
        !(row.secondTeamName === null || typeof row.secondTeamName === "string") ||
        typeof row.gameStatus !== "string" || !row.gameStatus.trim() ||
        !(row.winnerId === null || positiveId(row.winnerId))) throw new Error("Invalid schedule game.");
    ids.add(row.contestId);
    let score: ScheduleScore | null = null;
    if (row.score !== null) {
      if (!record(row.score)) throw new Error("Invalid schedule score.");
      score = {};
      for (const key of periods) {
        const points = row.score[key];
        if (points === undefined) continue;
        if (points !== null && (typeof points !== "number" || !Number.isSafeInteger(points) || points < 0)) throw new Error("Invalid period score.");
        score[key] = points as number | null;
      }
      if (row.score.id !== undefined) {
        if (!positiveId(row.score.id)) throw new Error("Invalid score ID.");
        score.id = row.score.id;
      }
    }
    return { contestId: row.contestId, round: row.round, time: row.time,
      firstTeamId: row.firstTeamId, secondTeamId: row.secondTeamId,
      firstTeamName: row.firstTeamName as string | null, secondTeamName: row.secondTeamName as string | null,
      gameStatus: row.gameStatus, score, winnerId: row.winnerId as number | null };
  });
}

/** Null regulation periods are unavailable; explicitly null overtime means zero. */
export function finalScores(game: ScheduleGame): [number, number] | null {
  if (game.gameStatus !== "completed" || !game.score) return null;
  const score = game.score;
  const total = (side: "first" | "second") => {
    const values = [1, 2, 3, 4].map((q) => score[`${side}_team_q${q}` as keyof ScheduleScore]);
    const overtime = score[`${side}_team_overtime`];
    if (values.some((points) => typeof points !== "number") || overtime === undefined) return null;
    const sum = (values as number[]).reduce((sum, points) => sum + points, 0) + (overtime ?? 0);
    return Number.isSafeInteger(sum) ? sum : null;
  };
  const first = total("first"), second = total("second");
  return first === null || second === null ? null : [first, second];
}

/** Local assets are keyed by schedule IDs, never the box-score team IDs. */
export function teamLogoPath(teamId: number): string {
  return `/team-logos/${teamId}.png`;
}

const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: SCHEDULE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
export function scheduleDate(time: string | Date): string {
  const parts = localDate.formatToParts(new Date(time));
  return ["year", "month", "day"].map((key) => parts.find((part) => part.type === key)!.value).join("-");
}

// Calendar keys represent civil dates. UTC arithmetic avoids DST and browser-zone shifts.
function calendarDate(day: string): Date { return new Date(`${day}T12:00:00Z`); }
export function addDays(day: string, count: number): string {
  const date = calendarDate(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
export function weekStart(day: string): string {
  return addDays(day, -((calendarDate(day).getUTCDay() + 6) % 7));
}
export function moveMonth(day: string, count: number): string {
  const date = calendarDate(`${day.slice(0, 7)}-01`);
  date.setUTCMonth(date.getUTCMonth() + count);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(Number(day.slice(8)), last));
  return date.toISOString().slice(0, 10);
}
export function monthDays(month: string): string[] {
  const start = weekStart(`${month.slice(0, 7)}-01`);
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}
export function formatCalendarDate(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(calendarDate(day));
}
export function formatWeek(start: string): string {
  const end = addDays(start, 6);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${Number(start.slice(8))}–${formatCalendarDate(end, { day: "numeric", month: "long", year: "numeric" })}`;
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", ...(start.slice(0, 4) !== end.slice(0, 4) ? { year: "numeric" } : {}) };
  return `${formatCalendarDate(start, options)} – ${formatCalendarDate(end, { day: "numeric", month: "short", year: "numeric" })}`;
}
const tipoff = new Intl.DateTimeFormat("en-GB", { timeZone: SCHEDULE_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function formatTipoff(time: string): string { return tipoff.format(new Date(time)); }

export function gamesInWeek(games: ScheduleGame[], start: string, teamId = ""): Map<string, ScheduleGame[]> {
  const end = addDays(start, 7);
  const days = new Map<string, ScheduleGame[]>();
  const sorted = games.filter((game) => !teamId || String(game.firstTeamId) === teamId || String(game.secondTeamId) === teamId)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.contestId - b.contestId);
  for (const game of sorted) {
    const day = scheduleDate(game.time);
    if (day < start || day >= end) continue;
    days.set(day, [...(days.get(day) ?? []), game]);
  }
  return days;
}
