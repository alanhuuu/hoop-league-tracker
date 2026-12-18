/** URL values are untrusted, including on directly opened game links. */
export function contestIdValue(value: string | null): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return id <= 2147483647 ? id : null;
}

export function calendarDayValue(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

export function scheduleQuery(date: string, team: string): string {
  const query = new URLSearchParams({ date });
  if (contestIdValue(team) !== null) query.set("team", team);
  return query.toString();
}

export function scheduleHref(date: string | null, team = ""): string {
  return date ? `/games?${scheduleQuery(date, team)}` : "/games";
}
