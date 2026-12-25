"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/liqui/button";
import { controlGlass } from "@/components/ui/liqui/material";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/liqui/select";
import { GameMatchupCard, GameMatchupSkeleton } from "@/components/game-matchup-card";
import { GameOverlay } from "@/components/game-overlay";
import { addDays, formatCalendarDate, formatWeek, gamesInWeek, monthDays, moveMonth, parseGamesResponse, scheduleDate, weekStart, type ScheduleGame } from "@/lib/games";
import { calendarDayValue, contestIdValue, scheduleHref } from "@/lib/game-navigation";

type LoadState = { status: "loading" } | { status: "error" } | { status: "ready"; games: ScheduleGame[] };
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekdayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const fullDay = { weekday: "long", day: "numeric", month: "long", year: "numeric" } as const;

export function GamesSchedule({ initialToday }: { initialToday: string }) {
  const searchParams = useSearchParams();
  const selected = calendarDayValue(searchParams.get("date")) ?? initialToday;
  const team = contestIdValue(searchParams.get("team")) === null ? "" : searchParams.get("team")!;
  const [today, setToday] = useState(initialToday);
  const [month, setMonth] = useState(`${selected.slice(0, 7)}-01`);
  const [expanded, setExpanded] = useState(false);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [dateNavigation, setDateNavigation] = useState(0);
  const [selectedGame, setSelectedGame] = useState<ScheduleGame | null>(null);
  const [gameOpen, setGameOpen] = useState(false);
  const gameTrigger = useRef<HTMLButtonElement>(null);
  const gameDialogId = useId();
  const list = useRef<HTMLDivElement>(null);
  const calendar = useRef<HTMLElement>(null);
  const calendarId = useId();
  const week = weekStart(selected);
  const weekDays = Array.from({ length: 7 }, (_, index) => addDays(week, index));
  const calendarDays = monthDays(month);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/games", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Schedule request failed.");
        const games = parseGamesResponse(await response.json());
        if (!controller.signal.aborted) setLoad({ status: "ready", games });
      } catch {
        if (!controller.signal.aborted) setLoad({ status: "error" });
      }
    })();
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    const update = () => setToday(scheduleDate(new Date()));
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const teams = useMemo(() => {
    const names = new Map<number, string>();
    if (load.status === "ready") for (const game of load.games) {
      for (const [id, name] of [[game.firstTeamId, game.firstTeamName], [game.secondTeamId, game.secondTeamName]] as const) {
        if (name?.trim()) names.set(id, name);
        else if (!names.has(id)) names.set(id, `Team ${id} (name unavailable)`);
      }
    }
    return [...names].sort((a, b) => a[1].localeCompare(b[1], "sr-Latn"));
  }, [load]);
  const daysWithGames = useMemo(() => new Set(load.status === "ready" ? load.games
    .filter((game) => !team || String(game.firstTeamId) === team || String(game.secondTeamId) === team)
    .map((game) => scheduleDate(game.time)) : []), [load, team]);
  const grouped = useMemo(() => gamesInWeek(load.status === "ready" ? load.games : [], week, team), [load, week, team]);
  const count = [...grouped.values()].reduce((sum, games) => sum + games.length, 0);

  useEffect(() => {
    const container = list.current;
    const target = container?.querySelector<HTMLElement>(`[data-schedule-date="${selected}"]`);
    if (!container) return;
    if (getComputedStyle(container).overflowY !== "visible") {
      container.scrollTop = target?.offsetTop ?? 0;
    } else if (dateNavigation > 0) {
      const surface = container.closest<HTMLElement>(".page-glass-content");
      if (surface) surface.scrollTop += (target ?? container).getBoundingClientRect().top - surface.getBoundingClientRect().top - 12;
    }
  }, [selected, grouped, dateNavigation]);

  function selectDate(day: string) {
    window.history.replaceState(null, "", scheduleHref(day, team));
    setMonth(`${day.slice(0, 7)}-01`);
    setExpanded(false);
    setDateNavigation((value) => value + 1);
  }

  function selectTeam(value: string) {
    window.history.replaceState(null, "", scheduleHref(selected, value));
  }

  function calendarKey(event: KeyboardEvent<HTMLButtonElement>, day: string) {
    let next: string;
    switch (event.key) {
      case "ArrowLeft": next = addDays(day, -1); break;
      case "ArrowRight": next = addDays(day, 1); break;
      case "ArrowUp": next = addDays(day, -7); break;
      case "ArrowDown": next = addDays(day, 7); break;
      case "Home": next = weekStart(day); break;
      case "End": next = addDays(weekStart(day), 6); break;
      case "PageUp": next = moveMonth(day, -1); break;
      case "PageDown": next = moveMonth(day, 1); break;
      default: return;
    }
    event.preventDefault();
    selectDate(next);
    // Focus follows the selected date even when it crosses a month boundary.
    requestAnimationFrame(() => {
      const buttons = calendar.current?.querySelectorAll<HTMLButtonElement>(`button[data-date="${next}"]`);
      [...(buttons ?? [])].find((button) => button.getClientRects().length)?.focus();
    });
  }

  function dayButton(day: string, outside: boolean) {
    const dateLabel = formatCalendarDate(day, fullDay);
    return <button type="button" data-date={day} data-selected={day === selected || undefined} data-today={day === today || undefined}
      data-outside={outside || undefined} data-has-games={daysWithGames.has(day) || undefined}
      aria-pressed={day === selected} aria-current={day === today ? "date" : undefined}
      aria-label={`${dateLabel}${day === today ? ", today" : ""}${daysWithGames.has(day) ? ", games scheduled" : ""}`}
      onClick={() => selectDate(day)} onKeyDown={(event) => calendarKey(event, day)}>
      <span>{Number(day.slice(8))}</span><span className="calendar-game-dot" aria-hidden="true" />
    </button>;
  }

  return <section className="games-schedule" aria-label="KLS weekly game schedule">
    <aside className="games-sidebar" aria-label="Schedule calendar" ref={calendar}>
      <h2 className="games-section-title games-sidebar-title">Games</h2>
      <div className="games-calendar" data-expanded={expanded || undefined}>
        <div className="calendar-month-toolbar">
          <Button className="schedule-icon-button" glass={controlGlass} aria-label="Previous month" onClick={() => setMonth(moveMonth(month, -1))}><ChevronLeft size={16} aria-hidden="true" /></Button>
          <h3 className="calendar-month-name">{formatCalendarDate(month, { month: "long", year: "numeric" })}</h3>
          <button type="button" className="calendar-mobile-toggle" aria-expanded={expanded} aria-controls={calendarId} onClick={() => {
            if (!expanded) setMonth(`${selected.slice(0, 7)}-01`);
            setExpanded((value) => !value);
          }}><CalendarDays size={16} aria-hidden="true" />{formatCalendarDate(expanded ? month : selected, { month: "long", year: "numeric" })}<ChevronDown size={14} aria-hidden="true" /></button>
          <Button className="schedule-icon-button" glass={controlGlass} aria-label="Next month" onClick={() => setMonth(moveMonth(month, 1))}><ChevronRight size={16} aria-hidden="true" /></Button>
        </div>
        <div id={calendarId} className="calendar-month-grid">
          <table className="calendar-table">
            <caption className="sr-only">{formatCalendarDate(month, { month: "long", year: "numeric" })}. Select a date to view its week. Use arrow keys to move by day or week.</caption>
            <thead><tr>{weekdays.map((day, index) => <th key={day} scope="col"><abbr title={weekdayNames[index]}>{day}</abbr></th>)}</tr></thead>
            <tbody>{Array.from({ length: 6 }, (_, row) => <tr key={row}>{calendarDays.slice(row * 7, row * 7 + 7).map((day) => <td key={day}>{dayButton(day, day.slice(0, 7) !== month.slice(0, 7))}</td>)}</tr>)}</tbody>
          </table>
        </div>
        <div className="calendar-week-grid">
          {weekDays.map((day, index) => <div key={day}><span className="calendar-weekday">{weekdays[index]}</span>{dayButton(day, false)}</div>)}
        </div>
      </div>
      <p className="calendar-note"><span className="calendar-legend-dot" aria-hidden="true" />Dates with games{team ? " for this team" : ""}</p>
      <p className="games-timezone">Times in Serbia · Europe/Belgrade<br />Scheduled times may be unconfirmed.</p>
    </aside>

    <div className="games-main">
      <h2 className="games-section-title">Schedule</h2>
      <div className="schedule-toolbar">
        <div className="schedule-week-navigation">
          <Button className="schedule-icon-button" glass={controlGlass} aria-label="Previous week" onClick={() => selectDate(addDays(selected, -7))}><ChevronLeft size={16} aria-hidden="true" /></Button>
          <p className="schedule-week-label" aria-live="polite" aria-atomic="true">{formatWeek(week)}</p>
          <Button className="schedule-icon-button" glass={controlGlass} aria-label="Next week" onClick={() => selectDate(addDays(selected, 7))}><ChevronRight size={16} aria-hidden="true" /></Button>
        </div>
        <div className="schedule-filters">
          <Button className="schedule-today" glass={controlGlass} onClick={() => selectDate(today)}>Today</Button>
          <Select value={team} items={[{ value: "", label: "All teams" }, ...teams.map(([id, label]) => ({ value: String(id), label }))]} onValueChange={(value) => selectTeam(value ?? "")}>
            <SelectTrigger className="schedule-team-filter" aria-label="Filter games by team" glass={controlGlass}><SelectValue /></SelectTrigger>
            <SelectContent glass={{ ...controlGlass, material: "frost", radius: 12, frost: 0.96 }}>
              <SelectItem value="">All teams</SelectItem>
              {teams.map(([id, name]) => <SelectItem key={id} value={String(id)}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="schedule-list" ref={list} tabIndex={0} role="region" aria-label="Games for the selected week" aria-busy={load.status === "loading"}>
        {load.status === "loading" ? <div className="schedule-state schedule-loading" role="status"><p>Loading games…</p><div className="schedule-card-grid" aria-hidden="true">{[0, 1, 2, 3].map((key) => <GameMatchupSkeleton key={key} />)}</div></div>
          : load.status === "error" ? <div className="schedule-state"><p role="alert">Couldn’t load the schedule. Please try again.</p><Button glass={controlGlass} onClick={() => { setLoad({ status: "loading" }); setAttempt((value) => value + 1); }}>Try again</Button></div>
          : !load.games.length ? <p className="schedule-state" role="status">No games are available for this season yet.</p>
          : !count ? <div className="schedule-state" role="status"><CalendarDays size={28} aria-hidden="true" /><p>No games scheduled {team ? "for this team " : ""}this week.</p><p className="schedule-state-hint">Choose another week{team ? " or view all teams" : " using the calendar"}.</p>{team && <Button glass={controlGlass} onClick={() => selectTeam("")}>View all teams</Button>}</div>
          : weekDays.filter((day) => grouped.has(day) || day === selected).map((day) => <section className="schedule-day" data-schedule-date={day} key={day} aria-labelledby={`schedule-day-${day}`}>
            <h3 id={`schedule-day-${day}`}><time dateTime={day}>{formatCalendarDate(day, { weekday: "short", day: "numeric", month: "long", year: "numeric" })}</time>{day === today && <span className="schedule-today-badge">Today</span>}</h3>
            {grouped.has(day) ? <div className="schedule-card-grid">{grouped.get(day)!.map((game) => <GameMatchupCard key={game.contestId} game={game}
              expanded={gameOpen && selectedGame?.contestId === game.contestId} dialogId={selectedGame?.contestId === game.contestId ? gameDialogId : undefined}
              onOpen={(trigger) => { gameTrigger.current = trigger; setSelectedGame(game); setGameOpen(true); }} />)}</div>
              : <p className="schedule-day-empty">No games scheduled {team ? "for this team " : ""}on this date.</p>}
          </section>)}
      </div>
      <p className="schedule-footer" role="status" aria-live="polite" aria-atomic="true">{load.status === "ready" ? `${count} ${count === 1 ? "game" : "games"} this week${team ? " · Team filter applied" : ""}` : "KLS · 2026–27"}<span>Times in Serbia</span></p>
    </div>
    <GameOverlay id={gameDialogId} game={selectedGame} open={gameOpen} returnFocusRef={gameTrigger}
      onClose={() => setGameOpen(false)} onClosed={() => setSelectedGame(null)} />
  </section>;
}
