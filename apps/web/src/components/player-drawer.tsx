"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { LiquiGlass } from "@liqui-design/glass";
import { Clock3, X } from "lucide-react";
import type { LeaderboardPlayer } from "@/lib/stats";
import {
  featuredSeasonStats,
  formatSeasonStat,
  parsePlayerSeasonResponse,
  seasonOverviewStats,
  seasonShootingStats,
  seasonStatGroups,
  type PlayerSeasonDetails,
  type SeasonStatMode,
  type SeasonStats,
} from "@/lib/player-season";

interface PlayerDrawerProps {
  id: string;
  open: boolean;
  player: LeaderboardPlayer | null;
  seasonLabel: string;
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onClosed: () => void;
}

export function PlayerDrawer({ id, open, player, seasonLabel, returnFocusRef, onClose, onClosed }: PlayerDrawerProps) {
  const closeButton = useRef<HTMLButtonElement>(null);

  return (
    <Dialog.Root open={open} modal onOpenChange={(open) => {
      if (!open) onClose();
    }} onOpenChangeComplete={(open) => {
      if (!open) onClosed();
    }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="player-drawer-backdrop" />
        <Dialog.Popup
          id={id}
          aria-modal="true"
          className="player-drawer"
          initialFocus={closeButton}
          finalFocus={() => {
            // Whole-row clicks may not focus the player button. Restore it
            // explicitly without moving either axis of the scrolling table.
            returnFocusRef.current?.focus({ preventScroll: true });
            return false;
          }}
          render={<LiquiGlass material="auto" radius={18} corner="round" frost={0.5} blur={2} refraction={80} bezel={18} contentClassName="player-drawer-content" />}
        >
          {player && <PlayerProfile key={player.playerId} player={player} active={open} seasonLabel={seasonLabel} closeButton={closeButton} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type DetailLoadState =
  | { status: "loading" }
  | { status: "error"; notFound: boolean }
  | { status: "ready"; player: PlayerSeasonDetails };

function PlayerProfile({ player, active, seasonLabel, closeButton }: {
  player: LeaderboardPlayer;
  active: boolean;
  seasonLabel: string;
  closeButton: RefObject<HTMLButtonElement | null>;
}) {
  const [load, setLoad] = useState<DetailLoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<SeasonStatMode>("averages");

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    async function loadSeason() {
      try {
        const response = await fetch(`/api/players/${player.playerId}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) {
          if (!controller.signal.aborted) setLoad({ status: "error", notFound: response.status === 404 });
          return;
        }
        const details = parsePlayerSeasonResponse(await response.json(), player.playerId);
        if (!controller.signal.aborted) setLoad({ status: "ready", player: details });
      } catch {
        if (!controller.signal.aborted) setLoad({ status: "error", notFound: false });
      }
    }
    void loadSeason();
    return () => controller.abort();
  }, [player.playerId, attempt, active]);

  const identity = load.status === "ready" ? load.player : player;
  return (
    <>
      <header className="player-drawer-header">
        <span className="player-drawer-avatar" aria-hidden="true">{Array.from(identity.playerName.trim())[0]?.toLocaleUpperCase("sr-Latn")}</span>
        <div className="player-drawer-identity">
          <p className="player-drawer-eyebrow">Player profile</p>
          <Dialog.Title className="player-drawer-title" title={identity.playerName}>{identity.playerName}</Dialog.Title>
          <p className="player-drawer-team">{identity.teamName || "Team unavailable"}</p>
          <Dialog.Description className="player-drawer-description">
            {seasonLabel} · {identity.gamesPlayed} {identity.gamesPlayed === 1 ? "game" : "games"} played
          </Dialog.Description>
        </div>
        <LiquiGlass className="player-drawer-mode" contentClassName="player-drawer-mode-content" material="auto" radius={28} corner="round" frost={0.2} blur={1} refraction={20} bezel={6} specular={0.3} edgeShade={0.06} role="group" aria-label="Season statistics display" data-mode={mode}>
          <button type="button" disabled={load.status !== "ready"} aria-pressed={mode === "averages"} onClick={() => setMode("averages")}>Per game</button>
          <button type="button" disabled={load.status !== "ready"} aria-pressed={mode === "totals"} onClick={() => setMode("totals")}>Totals</button>
        </LiquiGlass>
        <Dialog.Close ref={closeButton} className="player-drawer-close" aria-label="Close player profile">
          <X size={20} aria-hidden="true" />
        </Dialog.Close>
      </header>
      <div className="player-drawer-body" tabIndex={0} role="region" aria-label="Player season statistics" aria-busy={load.status === "loading"}>
        {load.status === "loading" && <p className="player-drawer-note" role="status">Loading season statistics…</p>}
        {load.status === "error" && <div className="player-drawer-state">
          <p role="alert">{load.notFound ? "This player’s season statistics are no longer available." : "Couldn’t load season statistics. Please try again."}</p>
          <button type="button" className="player-drawer-retry" onClick={() => {
            setLoad({ status: "loading" });
            setAttempt((value) => value + 1);
          }}>Try again</button>
        </div>}
        {load.status === "ready" && <SeasonStatistics player={load.player} seasonLabel={seasonLabel} mode={mode} />}
      </div>
    </>
  );
}

function SeasonStatistics({ player, seasonLabel, mode }: { player: PlayerSeasonDetails; seasonLabel: string; mode: SeasonStatMode }) {
  const stats = player[mode];
  const noStats = !stats || Object.values(stats).every((value) => value == null);
  return (
    <>
      <p className="sr-only" role="status">{mode === "averages" ? "Season averages" : "Season totals"}</p>
      {noStats && <p className="player-drawer-empty" role="status">{mode === "averages" ? "Season averages are unavailable." : "Season totals are unavailable."}</p>}
      <div className="player-drawer-stat-layout">
        <LiquiGlass className="player-drawer-overview" contentClassName="player-drawer-overview-content" material="auto" radius={8} corner="round" frost={0.25} blur={1} refraction={20} bezel={6} specular={0.3} edgeShade={0.08} role="region" aria-label="Season overview">
          <h3 className="player-drawer-section-title">Season overview</h3>
          <p className="player-drawer-note">Key {mode === "averages" ? "per-game numbers" : "season totals"} for {seasonLabel}.</p>
          <dl className="player-drawer-featured" aria-label="Featured season metrics">
            {featuredSeasonStats.map(({ key, label }) => <div key={key}>
              <dt>{label}</dt>
              <dd data-stat={key}>{formatSeasonStat(stats?.[key], key, mode)}</dd>
            </div>)}
          </dl>
          <dl className="player-drawer-minutes">
            {seasonOverviewStats.map(({ key, label }) => <div key={key}>
              <dt><Clock3 size={14} aria-hidden="true" />{label}</dt>
              <dd data-stat={key}>{formatSeasonStat(stats?.[key], key, mode)}</dd>
            </div>)}
          </dl>
        </LiquiGlass>
        <div className="player-drawer-detail-sections">
          <section className="player-drawer-stat-group player-drawer-shooting" aria-label="Shooting">
            <h3 className="player-drawer-section-title">Shooting</h3>
            <p className="player-drawer-note">Shooting production and accuracy ({mode === "averages" ? "per game" : "season totals"}).</p>
            <dl className="player-drawer-shots">
              {seasonShootingStats.map(({ label, made, attempted, percentage }) => <div className="player-drawer-shot" key={made}>
                <dt>{label}</dt>
                <dd className="player-drawer-shot-rate" data-stat={percentage}>{formatSeasonStat(stats?.[percentage], percentage, mode)}</dd>
                <dd className="player-drawer-shot-fraction">
                  <span className="sr-only">Made: </span><span data-stat={made}>{formatSeasonStat(stats?.[made], made, mode)}</span>
                  <span aria-hidden="true"> / </span><span className="sr-only">; attempts: </span><span data-stat={attempted}>{formatSeasonStat(stats?.[attempted], attempted, mode)}</span>
                </dd>
                <dd className="player-drawer-shot-meter" aria-hidden="true"><span style={{ width: `${stats?.[percentage] ?? 0}%` }} /></dd>
                <dd className="player-drawer-shot-rate-label" aria-hidden="true">{formatSeasonStat(stats?.[percentage], percentage, mode)}</dd>
              </div>)}
            </dl>
          </section>
          <div className="player-drawer-split-stats">
            {seasonStatGroups.slice(0, 2).map((group) => <SeasonStatGroup key={group.id} group={group} stats={stats} mode={mode} />)}
          </div>
          {seasonStatGroups.slice(2).map((group) => <SeasonStatGroup key={group.id} group={group} stats={stats} mode={mode} />)}
        </div>
      </div>
      <p className="player-drawer-footnote">Shooting percentages are season shooting rates. A dash means unavailable.</p>
    </>
  );
}

function SeasonStatGroup({ group, stats, mode }: {
  group: (typeof seasonStatGroups)[number];
  stats: SeasonStats;
  mode: SeasonStatMode;
}) {
  return (
    <section className="player-drawer-stat-group" data-group={group.id} aria-label={group.label}>
      <h3 className="player-drawer-section-title">{group.label}</h3>
      <p className="player-drawer-note">{group.description} ({mode === "averages" ? "per game" : "season totals"}).</p>
      <dl className="player-drawer-stats">
        {group.stats.map(({ key, label }) => <div key={key}>
          <dt>{label}</dt>
          <dd data-stat={key}>{formatSeasonStat(stats?.[key], key, mode)}</dd>
        </div>)}
      </dl>
    </section>
  );
}
