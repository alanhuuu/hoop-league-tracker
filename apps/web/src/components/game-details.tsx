"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { LiquiGlass } from "@liqui-design/glass";
import { TeamLogo } from "@/components/game-matchup-card";
import { controlGlass } from "@/components/ui/liqui/material";
import { calendarDayValue, contestIdValue, scheduleHref } from "@/lib/game-navigation";
import {
  comparisonStats, gamePeriods, gameRosters, gameStat, matchupScores,
  parseGameDetailsResponse, teamComparisonValue, type GameDetails as Game,
} from "@/lib/game-details";
import { formatCalendarDate, formatTipoff, scheduleDate, type ScheduleGame } from "@/lib/games";

type LoadState = { status: "loading" } | { status: "error"; notFound: boolean } | { status: "ready"; game: Game };

export function GameDetails({ id, embedded = false, summary, initialGame, onLoaded }: {
  id: string;
  embedded?: boolean;
  summary?: ScheduleGame;
  initialGame?: Game;
  onLoaded?: (game: Game) => void;
}) {
  const searchParams = useSearchParams();
  const contestId = contestIdValue(id);
  const [load, setLoad] = useState<LoadState>(() => initialGame?.contestId === contestId
    ? { status: "ready", game: initialGame } : { status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (contestId === null || initialGame?.contestId === contestId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/games/${contestId}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) {
          if (!controller.signal.aborted) setLoad({ status: "error", notFound: response.status === 404 });
          return;
        }
        const game = parseGameDetailsResponse(await response.json(), contestId);
        if (!controller.signal.aborted) {
          onLoaded?.(game);
          setLoad({ status: "ready", game });
        }
      } catch {
        if (!controller.signal.aborted) setLoad({ status: "error", notFound: false });
      }
    })();
    return () => controller.abort();
  }, [contestId, attempt, initialGame, onLoaded]);

  const game: Game | null = load.status === "ready" ? load.game : summary?.contestId === contestId
    ? { ...summary, firstTeam: null, secondTeam: null, playersByTeam: [] } : null;
  const returnDate = calendarDayValue(searchParams.get("date")) ?? (game ? scheduleDate(game.time) : null);
  const returnHref = scheduleHref(returnDate, searchParams.get("team") ?? "");

  return <section className="game-details" aria-label="Game details" aria-busy={contestId !== null && load.status === "loading"} data-contest-id={load.status === "ready" ? load.game.contestId : undefined}>
    {!embedded && <Link className="game-details-close" href={returnHref} aria-label="Close game details and return to schedule" title="Back to schedule"><X size={20} strokeWidth={1.5} aria-hidden="true" /></Link>}
    {game && load.status !== "loading" && <MatchupOverview game={game} />}
    {contestId === null ? <p className="game-details-message" role="alert">Invalid game ID.</p>
      : load.status === "loading" ? <GameDetailsSkeleton completed={!game || game.gameStatus === "completed"} />
      : load.status === "error" ? <div className="game-details-message">
        <p role="alert">{load.notFound ? "Game not found." : "Couldn’t load the game. Please try again."}</p>
        {!load.notFound && <button className="game-details-retry" type="button" onClick={() => { setLoad({ status: "loading" }); setAttempt((value) => value + 1); }}>Try again</button>}
      </div> : game && (game.gameStatus !== "completed" ? <p className="game-details-message" role="status">{game.gameStatus === "unplayed"
          ? "Statistics will be available after the game. Scheduled times may be unconfirmed."
          : game.gameStatus === "postponed" ? "This game has been postponed." : "Statistics are unavailable for this game."}</p>
          : <div className="game-details-columns">
            <TeamComparison game={game} />
            <PlayerBoxScore key={game.contestId} game={game} />
          </div>)}
  </section>;
}

function GameDetailsSkeleton({ completed }: { completed: boolean }) {
  return <div className="game-details-loading" role="status">
    <span className="sr-only">Loading game…</span>
    <div className="game-overview game-overview-skeleton" aria-hidden="true">
      <div className="game-overview-context"><span className="game-details-placeholder game-details-placeholder-context" /></div>
      <div className="game-overview-matchup">
        <div className="game-overview-team"><span className="game-team-logo game-details-placeholder" /><h3><span className="game-details-placeholder game-details-placeholder-name" /></h3></div>
        <div className="game-overview-result">
          <div className="game-overview-score"><span className="game-details-placeholder game-details-placeholder-score" /></div>
          <div className="game-overview-status"><span className="game-details-placeholder game-details-placeholder-status" /></div>
        </div>
        <div className="game-overview-team"><span className="game-team-logo game-details-placeholder" /><h3><span className="game-details-placeholder game-details-placeholder-name" /></h3></div>
      </div>
      <div className="game-overview-date"><span className="game-details-placeholder game-details-placeholder-date" /></div>
      {completed && <div className="game-periods-region game-periods-skeleton">
        {Array.from({ length: 3 }, (_, row) => <div className="game-periods-placeholder-row" key={row}>
          {Array.from({ length: 6 }, (_, column) => <span className="game-details-placeholder" key={column} />)}
        </div>)}
      </div>}
    </div>
    {completed ? <GameStatisticsSkeleton /> : <div className="game-details-message" aria-hidden="true"><span className="game-details-placeholder game-details-placeholder-message" /></div>}
  </div>;
}

function GameStatisticsSkeleton() {
  return <div className="game-details-columns game-details-pending" aria-hidden="true">
    <div className="game-comparison">
      <span className="game-details-placeholder game-details-placeholder-heading" />
      <span className="game-details-placeholder game-details-placeholder-note" />
      <div className="game-comparison-list">{comparisonStats.map(({ key }) => <div key={key}>
        <div className="game-details-placeholder-values"><span /><span /><span /></div>
        <div className="game-comparison-bar" />
      </div>)}</div>
    </div>
    <div className="game-box-score">
      <span className="game-details-placeholder game-details-placeholder-heading" />
      <span className="game-details-placeholder game-details-placeholder-note" />
      <div className="game-details-placeholder-rosters"><span /><span /></div>
      {Array.from({ length: 12 }, (_, index) => <div className="game-details-placeholder-row" key={index}>
        {Array.from({ length: 10 }, (_, column) => <span key={column} />)}
      </div>)}
    </div>
  </div>;
}

function MatchupOverview({ game }: { game: Game }) {
  const scores = matchupScores(game);
  const first = game.firstTeamName?.trim() || "Home team";
  const second = game.secondTeamName?.trim() || "Away team";
  const status = game.gameStatus === "completed" ? "Final" : game.gameStatus === "unplayed" ? "Scheduled" : game.gameStatus === "postponed" ? "Postponed" : "Status unavailable";
  const periods = gamePeriods(game);

  return <header className="game-overview">
    <h2 className="sr-only">{first} versus {second}</h2>
    <p className="game-overview-context">Triglav KLS · Round {game.round}</p>
    <div className="game-overview-matchup">
      <div className="game-overview-team"><TeamLogo key={game.firstTeamId} teamId={game.firstTeamId} /><h3>{first}</h3><span className="sr-only">Home team</span></div>
      <div className="game-overview-result">
        {game.gameStatus === "completed" ? <p className="game-overview-score" aria-label={scores ? `${first} ${scores[0]}, ${second} ${scores[1]}` : "Final score unavailable"}>
          {scores?.[0] ?? "—"}<span aria-hidden="true">–</span>{scores?.[1] ?? "—"}
        </p> : <p className="game-overview-score game-overview-versus">vs</p>}
        <p className="game-overview-status">{status}</p>
        {game.gameStatus === "completed" && !scores && <p className="game-details-note">Final score unavailable.</p>}
      </div>
      <div className="game-overview-team"><TeamLogo key={game.secondTeamId} teamId={game.secondTeamId} /><h3>{second}</h3><span className="sr-only">Away team</span></div>
    </div>
    <p className="game-overview-date"><time dateTime={game.time}>{formatCalendarDate(scheduleDate(game.time), { day: "numeric", month: "short", year: "numeric" })} · {formatTipoff(game.time)}</time> <span>Serbia time</span></p>
    {periods.length > 0 && <div className="game-periods-region" role="region" aria-label="Points by quarter" tabIndex={0}>
      <table className="game-periods"><caption className="sr-only">Points by quarter; OT combines overtime periods.</caption>
        <thead><tr><th scope="col"><span className="sr-only">Team</span></th>{periods.map((period) => <th key={period.label} scope="col">{period.label}</th>)}</tr></thead>
        <tbody>{[first, second].map((name, side) => <tr key={side}><th scope="row"><span className={`game-team-dot game-team-dot-${side}`} aria-hidden="true" />{name}</th>{periods.map((period) => <td key={period.label}>{(side === 0 ? period.first : period.second) ?? "—"}</td>)}</tr>)}</tbody>
      </table>
    </div>}
  </header>;
}

function TeamComparison({ game }: { game: Game }) {
  const incomplete = !game.firstTeam || !game.secondTeam;
  return <section className="game-comparison" aria-labelledby="game-comparison-title">
    <h3 id="game-comparison-title" className="game-details-heading">Team statistics</h3>
    <p className="game-details-note">{!game.firstTeam && !game.secondTeam ? "Team statistics are unavailable." : incomplete ? "Team statistics are incomplete." : "DScore · Game totals"}</p>
    <div className="game-comparison-list">{comparisonStats.map(({ key, label, percentage }) => {
      const first = teamComparisonValue(game.firstTeam, key), second = teamComparisonValue(game.secondTeam, key);
      const total = first !== null && second !== null ? first + second : null;
      const format = (value: number | null) => value === null ? "—" : `${value}${percentage ? "%" : ""}`;
      return <div key={key} className="game-comparison-row" data-stat={key}>
        <div className="game-comparison-values"><span aria-label={`${game.firstTeamName ?? "Home team"}: ${format(first)}`}>{format(first)}</span><span>{label}</span><span aria-label={`${game.secondTeamName ?? "Away team"}: ${format(second)}`}>{format(second)}</span></div>
        <div className="game-comparison-bar" aria-hidden="true" data-empty={!total || undefined}>
          {total !== null && total > 0 && <><span style={{ flex: first! / total }} /><span style={{ flex: second! / total }} /></>}
        </div>
      </div>;
    })}</div>
  </section>;
}

const boxColumns = [
  { key: "minutes", label: "MIN", name: "Minutes (whole minutes)" },
  { key: "points", label: "PTS", name: "Points" },
  { key: "totalRebounds", label: "REB", name: "Rebounds" },
  { key: "assists", label: "AST", name: "Assists" },
  { key: "steals", label: "STL", name: "Steals" },
  { key: "blocks", label: "BLK", name: "Blocks" },
  { key: "turnovers", label: "TO", name: "Turnovers" },
  { key: "fieldGoals", label: "FG", name: "Field goals made / attempted" },
  { key: "efficiencyIndex", label: "EFF", name: "Efficiency" },
] as const;

function PlayerBoxScore({ game }: { game: Game }) {
  const rosters = gameRosters(game);
  const [selected, setSelected] = useState(rosters.find((roster) => roster.players.length)?.key ?? "home");
  const active = rosters.find((roster) => roster.key === selected)!;
  const tableId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const previousFrame = useRef<DOMRect | null>(null);

  useLayoutEffect(() => {
    const from = previousFrame.current;
    const element = frame.current;
    previousFrame.current = null;
    if (!from || !element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = element.getBoundingClientRect();
    if (!to.width || !to.height) return;
    const animation = element.animate([
      { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})` },
      { transform: "none" },
    ], { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    return () => animation.cancel();
  }, [selected]);

  return <section className="game-box-score" aria-labelledby="game-box-score-title">
    <h3 id="game-box-score-title" className="game-details-heading">Player box score</h3>
    <p className="game-details-note">DScore · Minutes in whole minutes</p>
    <div className="game-roster-selector" role="group" aria-label="Select team for player box score">
      {rosters.map((roster, index) => <div key={roster.key} className="game-roster-option">
        {active.key === roster.key && <LiquiGlass ref={frame} {...controlGlass} material="frost" frost={0.96} blur={3} specular={0.12} className="game-roster-frame" aria-hidden="true" />}
        <button type="button" aria-pressed={active.key === roster.key} aria-controls={tableId} onClick={() => {
          if (selected === roster.key) return;
          previousFrame.current = frame.current?.getBoundingClientRect() ?? null;
          setSelected(roster.key);
        }}>
          <span className={`game-team-dot game-team-dot-${index}`} aria-hidden="true" />{roster.name}
        </button>
      </div>)}
    </div>
    <div id={tableId} className="game-box-score-region" role="region" aria-label={`${active.name} player statistics, scroll horizontally for more statistics`} tabIndex={0}>
      {!active.players.length ? <p className="game-box-score-empty" role="status">{rosters.some((roster) => roster.players.length) ? `Player statistics are unavailable for ${active.name}.` : "Player statistics are unavailable."}</p>
        : <table className="game-box-score-table">
          <caption className="sr-only">{active.name} player box score. Minutes are reported in whole minutes.</caption>
          <thead><tr><th scope="col">Player</th>{boxColumns.map((column) => <th key={column.key} scope="col"><abbr title={column.name}>{column.label}</abbr></th>)}</tr></thead>
          <tbody>{active.players.map((player, index) => <tr key={typeof player.playerId === "number" ? player.playerId : index} data-player-id={player.playerId}>
            <th scope="row">{typeof player.playerName === "string" && player.playerName.trim() ? player.playerName : "Player unavailable"}</th>
            {boxColumns.map(({ key }) => {
              const made = gameStat(player.fieldGoalsMade), attempted = gameStat(player.fieldGoalsAttempted);
              return <td key={key} data-player-stat={key}>{key === "fieldGoals"
                ? made !== null && attempted !== null && made <= attempted ? `${made}/${attempted}` : "—"
                : gameStat(player[key], key === "efficiencyIndex") ?? "—"}</td>;
            })}
          </tr>)}</tbody>
        </table>}
    </div>
  </section>;
}
