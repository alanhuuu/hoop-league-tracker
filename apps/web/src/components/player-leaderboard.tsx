"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Search, Star } from "lucide-react";
import { LiquiGlass } from "@liqui-design/glass";
import { Button } from "@/components/ui/liqui/button";
import { controlGlass } from "@/components/ui/liqui/material";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/liqui/select";
import { PlayerDrawer } from "@/components/player-drawer";
import { PlayerStar } from "@/components/player-star";
import { useSavedPlayers } from "@/components/saved-players-provider";
import {
  averageColumns,
  formatAverage,
  parseLeaderboardResponse,
  selectLeaderboardPlayers,
  type LeaderboardResponse,
  type LeaderboardSortKey,
  type SortDirection,
} from "@/lib/stats";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; players: LeaderboardResponse };

const columns: { key: LeaderboardSortKey; label: string; name: string }[] = [
  { key: "playerName", label: "Player", name: "Player name" },
  { key: "teamName", label: "Team", name: "Team" },
  { key: "gamesPlayed", label: "GP", name: "Games played" },
  ...averageColumns,
];

export function PlayerLeaderboard() {
  const saved = useSavedPlayers();
  const [starredOnly, setStarredOnly] = useState(false);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [sortKey, setSortKey] = useState<LeaderboardSortKey>("points");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const playerTrigger = useRef<HTMLButtonElement>(null);
  const drawerId = useId();
  const tableRegion = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadPlayers() {
      try {
        const response = await fetch("/api/leaderboard", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Leaderboard request failed.");
        const players = parseLeaderboardResponse(await response.json());
        if (!controller.signal.aborted) setLoad({ status: "ready", players });
      } catch {
        if (!controller.signal.aborted) setLoad({ status: "error" });
      }
    }
    void loadPlayers();
    return () => controller.abort();
  }, [attempt]);

  const teams = useMemo(() => load.status === "ready"
    ? [...new Set(load.players.map((player) => player.teamName).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "sr-Latn"))
    : [], [load]);
  const matchingPlayers = useMemo(() => load.status === "ready"
    ? selectLeaderboardPlayers(load.players, search, team, sortKey, direction).filter((player) => !starredOnly || saved.ids.has(player.playerId))
    : [], [load, search, team, sortKey, direction, starredOnly, saved.ids]);
  const selectedPlayer = load.status === "ready"
    ? load.players.find((player) => player.playerId === selectedPlayerId) ?? null
    : null;
  const selectedIndex = matchingPlayers.findIndex((player) => player.playerId === selectedPlayerId);

  useEffect(() => { if (!saved.user) setStarredOnly(false); }, [saved.user]);

  function movePlayer(direction: -1 | 1) {
    if (!drawerOpen) return;
    setSelectedPlayerId((currentId) => {
      const index = matchingPlayers.findIndex((player) => player.playerId === currentId);
      return index < 0 ? currentId : matchingPlayers[index + direction]?.playerId ?? currentId;
    });
  }

  function resetScroll() {
    if (tableRegion.current) tableRegion.current.scrollTop = 0;
  }

  function changeSort(key: LeaderboardSortKey) {
    setDirection(key === sortKey
      ? direction === "asc" ? "desc" : "asc"
      : key === "playerName" || key === "teamName" ? "asc" : "desc");
    setSortKey(key);
    resetScroll();
  }

  if (load.status === "loading") {
    return (
      <section className="leaderboard" aria-label="Season player statistics" aria-busy="true" data-loading>
        <p className="sr-only" role="status">Loading player statistics…</p>
        <div className="leaderboard-toolbar" aria-hidden="true">
          <div className="leaderboard-field leaderboard-search">
            <span className="leaderboard-label">Search players</span>
            <span className="leaderboard-skeleton leaderboard-skeleton-control" />
          </div>
          <div className="leaderboard-field leaderboard-team">
            <span className="leaderboard-label">Team</span>
            <span className="leaderboard-skeleton leaderboard-skeleton-control" />
          </div>
        </div>
        <div className="leaderboard-table-region" aria-hidden="true">
          <table className="leaderboard-table">
            <thead><tr>{columns.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
            <tbody>{Array.from({ length: 8 }, (_, row) => <tr key={row}>
              <th scope="row"><span className="leaderboard-skeleton" /></th>
              <td className="leaderboard-team-cell"><span className="leaderboard-skeleton" /></td>
              {columns.slice(2).map(({ key }) => <td key={key}><span className="leaderboard-skeleton" /></td>)}
            </tr>)}</tbody>
          </table>
        </div>
        <div className="leaderboard-footer" aria-hidden="true"><span className="leaderboard-skeleton leaderboard-skeleton-footer" /></div>
      </section>
    );
  }

  if (load.status === "error") {
    return (
      <div className="leaderboard-state">
        <p role="alert">Couldn’t load the leaderboard. Please try again.</p>
        <Button className="leaderboard-action" glass={controlGlass} onClick={() => {
          setLoad({ status: "loading" });
          setAttempt((value) => value + 1);
        }}>Try again</Button>
      </div>
    );
  }

  if (load.players.length === 0) {
    return <div className="leaderboard-state" role="status">No player statistics are available for this season yet.</div>;
  }

  return (
    <section className="leaderboard" aria-label="Season player statistics">
      <div className="leaderboard-toolbar">
        <div className="leaderboard-field leaderboard-search">
          <label htmlFor="player-search">Search players</label>
          <LiquiGlass className="leaderboard-search-input" {...controlGlass}>
            <Search size={16} aria-hidden="true" />
            <input id="player-search" type="search" placeholder="Player name" value={search} onChange={(event) => {
              setSearch(event.target.value);
              resetScroll();
            }} />
          </LiquiGlass>
        </div>
        <div className="leaderboard-field leaderboard-team">
          <span className="leaderboard-label" id="player-team-label">Team</span>
          <Select value={team} items={[{ value: "", label: "All teams" }, ...teams.map((name) => ({ value: name, label: name }))]} onValueChange={(value) => {
            setTeam(value ?? "");
            resetScroll();
          }}>
            <SelectTrigger id="player-team" aria-labelledby="player-team-label" className="leaderboard-team-trigger" glass={controlGlass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="leaderboard-team-popup" glass={{ ...controlGlass, material: "frost", radius: 12, frost: 0.96 }}>
              <SelectItem value="">All teams</SelectItem>
              {teams.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Button className="leaderboard-action" glass={controlGlass} aria-pressed={starredOnly} disabled={!saved.ready} onClick={() => {
          setStarredOnly((value) => !value);
          resetScroll();
        }}><Star size={15} fill={starredOnly ? "currentColor" : "none"} aria-hidden="true" />Starred only</Button>
        {(search || team || starredOnly) && <Button className="leaderboard-action" glass={controlGlass} onClick={() => {
          setSearch("");
          setTeam("");
          setStarredOnly(false);
          resetScroll();
        }}>Clear filters</Button>}
      </div>

      {matchingPlayers.length === 0 ? (
        <div className="leaderboard-state">{starredOnly && saved.ids.size === 0
          ? "No starred players yet. Star a player to save them here."
          : "No players match your filters. Try changing or clearing the filters."}</div>
      ) : (
        <div className="leaderboard-table-region" ref={tableRegion} role="region" aria-label="Player statistics table" tabIndex={0}>
          <table className="leaderboard-table">
            <caption className="sr-only">KLS 2026–27 player per-game averages and games played. Missing statistics are shown as a dash.</caption>
            <thead>
              <tr>{columns.map((column) => {
                const active = column.key === sortKey;
                const nextDirection = active ? direction === "asc" ? "descending" : "ascending"
                  : column.key === "playerName" || column.key === "teamName" ? "ascending" : "descending";
                const Icon = active ? direction === "asc" ? ArrowUp : ArrowDown : ArrowUpDown;
                return (
                  <th key={column.key} scope="col" aria-sort={active ? direction === "asc" ? "ascending" : "descending" : undefined}>
                    <button type="button" title={column.name} aria-label={`${column.name}: sort ${nextDirection}`} onClick={() => changeSort(column.key)}>
                      <span>{column.label}</span><Icon size={13} aria-hidden="true" />
                    </button>
                  </th>
                );
              })}</tr>
            </thead>
            <tbody>
              {matchingPlayers.map((player) => (
                <tr key={player.playerId} data-selected={player.playerId === selectedPlayerId || undefined} onClick={(event) => {
                  if (event.detail > 0 && window.getSelection()?.isCollapsed === false) return;
                  playerTrigger.current = event.currentTarget.querySelector<HTMLButtonElement>(".leaderboard-player-button");
                  setSelectedPlayerId(player.playerId);
                  setDrawerOpen(true);
                }}>
                  <th scope="row">
                    <div className="leaderboard-player-name">
                      <button type="button" className="leaderboard-player-button" aria-label={`View ${player.playerName}'s profile`} aria-haspopup="dialog" aria-expanded={drawerOpen && player.playerId === selectedPlayerId} aria-controls={player.playerId === selectedPlayerId ? drawerId : undefined}>
                        {player.playerName}
                      </button>
                      <PlayerStar playerId={player.playerId} playerName={player.playerName} />
                    </div>
                  </th>
                  <td className="leaderboard-team-cell">{player.teamName || "—"}</td>
                  <td>{player.gamesPlayed}</td>
                  {averageColumns.map(({ key }) => <td key={key}>{formatAverage(player.averages?.[key], key)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="leaderboard-footer">
        {saved.error && <p className="saved-players-error" role="alert">{saved.error} <button type="button" onClick={saved.retry}>Reload saved players</button></p>}
        <p role="status" aria-live="polite" aria-atomic="true">
          Showing {matchingPlayers.length} of {load.players.length} players
        </p>
      </div>
      <PlayerDrawer id={drawerId} open={drawerOpen} player={selectedPlayer} seasonLabel="KLS 2026–27" returnFocusRef={playerTrigger} onClose={() => setDrawerOpen(false)} onClosed={() => setSelectedPlayerId(null)} navigation={{
        position: selectedIndex + 1,
        total: matchingPlayers.length,
        previous: selectedIndex > 0 ? matchingPlayers[selectedIndex - 1] : null,
        next: selectedIndex >= 0 ? matchingPlayers[selectedIndex + 1] ?? null : null,
        onMove: movePlayer,
      }} />
    </section>
  );
}
