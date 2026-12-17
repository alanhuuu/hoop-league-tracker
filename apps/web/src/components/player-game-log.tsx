"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  formatGameDate, formatGameStat, gameStats, sortPlayerGames,
  type GameSortKey, type GameStatKey, type PlayerGame,
} from "@/lib/player-games";

const chartMetrics = [
  { key: "points", label: "Points" },
  { key: "totalRebounds", label: "Rebounds" },
  { key: "assists", label: "Assists" },
  { key: "efficiencyIndex", label: "Efficiency" },
  { key: "minutes", label: "Minutes" },
  { key: "steals", label: "Steals" },
  { key: "blocks", label: "Blocks" },
] as const;

export function PlayerGameLog({ games, seasonLabel }: { games: PlayerGame[]; seasonLabel: string }) {
  const [sort, setSort] = useState<{ key: GameSortKey; direction: "asc" | "desc" }>({ key: "time", direction: "desc" });
  const [metric, setMetric] = useState<GameStatKey>("points");
  const [selected, setSelected] = useState<number | null>(null);
  const labelId = useId();
  const tableId = useId();
  const chronological = sortPlayerGames(games, "time", "asc");
  const sorted = sortPlayerGames(games, sort.key, sort.direction);
  const metricLabel = chartMetrics.find(({ key }) => key === metric)!.label;
  const active = games.find((game) => game.kssLiveId === selected);

  function changeSort(key: GameSortKey) {
    setSort((previous) => ({ key, direction: previous.key === key && previous.direction === "desc" ? "asc" : "desc" }));
  }

  function sortHeading(key: GameSortKey, label: string, name: string) {
    return <th scope="col" key={key} aria-sort={sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" title={`Sort by ${name.toLowerCase()}`} aria-label={`Sort by ${name.toLowerCase()}`} onClick={() => changeSort(key)}>
        {label}{sort.key === key && (sort.direction === "desc" ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />)}
      </button>
    </th>;
  }

  if (!games.length) return <p className="player-drawer-empty" role="status">No game history available.</p>;

  return <div className="player-game-log">
    <section className="player-game-chart" aria-labelledby={labelId}>
      <div className="player-game-chart-toolbar">
        <h3 id={labelId} className="player-drawer-section-title">{metricLabel} by game</h3>
        <label className="player-game-metric"><span className="sr-only">Chart statistic</span>
          <select value={metric} onChange={(event) => setMetric(event.target.value as GameStatKey)}>
            {chartMetrics.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <span className="player-game-season">{seasonLabel}</span>
      </div>
      <PerformanceChart games={chronological} metric={metric} metricLabel={metricLabel} selected={selected} onSelect={setSelected} tableId={tableId} />
      <p className="player-game-chart-detail" aria-live="polite" aria-atomic="true">
        {active ? `${formatGameDate(active.time)} · ${active.matchup} · ${formatGameStat(active[metric], metric)} ${metricLabel.toLowerCase()}` : "Select a point or a game to explore its performance."}
      </p>
    </section>
    <div className="player-game-table-toolbar">
      <p className="player-drawer-note">{games.length} {games.length === 1 ? "performance" : "performances"}</p>
      <button className="player-game-reset" type="button" onClick={() => setSort({ key: "time", direction: "desc" })} disabled={sort.key === "time" && sort.direction === "desc"}>Newest first</button>
    </div>
    <div className="player-game-table-region" role="region" aria-label="Player game statistics, scroll horizontally for more statistics" tabIndex={0}>
      <table id={tableId} className="player-game-table">
        <caption className="sr-only">Individual game statistics. Select column headings to sort. Shooting percentages are reported by KSS.</caption>
        <thead><tr>
          {sortHeading("time", "Date", "Date")}
          {sortHeading("matchup", "Matchup", "Matchup")}
          <th scope="col">Result</th>
          {gameStats.map(({ key, label, name }) => sortHeading(key, label, name))}
        </tr></thead>
        <tbody>{sorted.map((game) => <tr key={game.kssLiveId} data-game-id={game.kssLiveId} data-highlighted={selected === game.kssLiveId ? "" : undefined} onMouseEnter={() => setSelected(game.kssLiveId)}>
          <td>{game.time ? <time dateTime={game.time}>{formatGameDate(game.time)}</time> : <span title="Game date unavailable">—</span>}</td>
          <th scope="row"><button className="player-game-matchup" type="button" aria-pressed={selected === game.kssLiveId} onFocus={() => setSelected(game.kssLiveId)} onClick={() => setSelected(game.kssLiveId)}>{game.matchup}</button></th>
          <td className="player-game-result">{game.result ? <>
            {game.result.outcome && <span className={`player-game-outcome player-game-outcome-${game.result.outcome.toLowerCase()}`} title={game.result.outcome === "W" ? "Win" : "Loss"}><span className="sr-only">{game.result.outcome === "W" ? "Win: " : "Loss: "}</span><span aria-hidden="true">{game.result.outcome}</span></span>}
            <span>{game.result.firstScore}–{game.result.secondScore}</span>
          </> : "—"}</td>
          {gameStats.map(({ key }) => <td key={key} data-game-stat={key}>{formatGameStat(game[key], key)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="player-drawer-footnote">Minutes are reported in whole minutes. Dates use Serbia’s time zone. Scores follow matchup order. W/L matches the player’s reported team to the game’s team names; unavailable results show a dash. All KSS-listed performances are included.</p>
  </div>;
}

function PerformanceChart({ games, metric, metricLabel, selected, onSelect, tableId }: {
  games: PlayerGame[]; metric: GameStatKey; metricLabel: string; selected: number | null;
  onSelect: (id: number) => void; tableId: string;
}) {
  const values = games.flatMap((game) => game[metric] === null ? [] : [game[metric]!]);
  const scrollRegion = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(640);
  const empty = !values.length;
  useEffect(() => {
    const region = scrollRegion.current;
    if (!region) return;
    const observer = new ResizeObserver(([entry]) => setAvailableWidth(Math.max(300, entry.contentRect.width)));
    observer.observe(region);
    return () => observer.disconnect();
  }, [empty]);
  if (!values.length) return <p className="player-drawer-empty" role="status">{metricLabel} are unavailable for these games.</p>;
  const low = Math.min(0, ...values), high = Math.max(1, ...values);
  const step = Math.max(1, Math.ceil((high - low) / 5));
  const min = Math.floor(low / step) * step, max = Math.ceil(high / step) * step;
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, index) => min + index * step);
  const width = Math.max(availableWidth, games.length * 44), left = 36, right = width - 16, top = 16, bottom = 164;
  const x = (index: number) => games.length === 1 ? (left + right) / 2 : left + index * (right - left) / (games.length - 1);
  const y = (value: number) => bottom - (value - min) / (max - min) * (bottom - top);
  // Missing values break the line instead of inventing a zero or bridging a gap.
  let connected = false;
  const path = games.map((game, index) => {
    const value = game[metric];
    if (value === null) { connected = false; return ""; }
    const command = connected ? "L" : "M";
    connected = true;
    return `${command}${x(index)},${y(value)}`;
  }).join(" ");
  const labelStride = Math.max(1, Math.ceil(games.length / Math.max(2, Math.floor((width - left) / 44))));

  return <div ref={scrollRegion} className="player-game-chart-scroll" role="region" aria-label={`${metricLabel} chart, oldest to newest; scroll horizontally for more games`} tabIndex={0}>
    <svg className="player-game-chart-svg" viewBox={`0 0 ${width} 200`} style={{ minWidth: Math.max(300, games.length * 44) }} role="group" aria-label={`${metricLabel} by game, oldest to newest`}>
      {ticks.map((tick) => <g key={tick} aria-hidden="true"><line className="player-game-grid" x1={left} x2={right} y1={y(tick)} y2={y(tick)} /><text x={left - 10} y={y(tick) + 4} textAnchor="end">{tick}</text></g>)}
      <path className="player-game-line" d={path} />
      {games.map((game, index) => <g key={game.kssLiveId}>
        {(index % labelStride === 0 || index === games.length - 1) && <text x={x(index)} y={186} textAnchor="middle" aria-hidden="true">G{index + 1}</text>}
        {game[metric] !== null && <g role="button" tabIndex={0} aria-controls={tableId} aria-pressed={selected === game.kssLiveId} aria-label={`Game ${index + 1}, ${formatGameDate(game.time)}, ${game.matchup}: ${game[metric]} ${metricLabel.toLowerCase()}`} className="player-game-point" onMouseEnter={() => onSelect(game.kssLiveId)} onFocus={() => onSelect(game.kssLiveId)} onClick={() => onSelect(game.kssLiveId)} onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(game.kssLiveId); }
        }}>
          <title>{game.matchup} · {formatGameDate(game.time)} · {game[metric]} {metricLabel.toLowerCase()}</title>
          <circle cx={x(index)} cy={y(game[metric]!)} r={12} fill="transparent" />
          <circle className="player-game-dot" cx={x(index)} cy={y(game[metric]!)} r={selected === game.kssLiveId ? 5 : 3.5} />
        </g>}
      </g>)}
    </svg>
  </div>;
}
