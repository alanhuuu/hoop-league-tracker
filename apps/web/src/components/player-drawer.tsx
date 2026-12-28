"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { LiquiGlass } from "@liqui-design/glass";
import { ChevronLeft, ChevronRight, Clock3, X } from "lucide-react";
import type { LeaderboardPlayer } from "@/lib/stats";
import { PlayerGameLog } from "@/components/player-game-log";
import { PlayerStar } from "@/components/player-star";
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
  navigation: PlayerNavigationProps;
}

interface PlayerNavigationProps {
  position: number;
  total: number;
  previous: LeaderboardPlayer | null;
  next: LeaderboardPlayer | null;
  onMove: (direction: -1 | 1) => void;
}

export function PlayerDrawer({ id, open, player, seasonLabel, returnFocusRef, onClose, onClosed, navigation }: PlayerDrawerProps) {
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
            const trigger = returnFocusRef.current;
            const target = trigger?.isConnected ? trigger : document.getElementById("player-search");
            target?.focus({ preventScroll: true });
            return false;
          }}
          render={<LiquiGlass material="auto" radius={18} corner="round" frost={0.5} blur={2} refraction={80} bezel={18} contentClassName="player-drawer-content" />}
        >
          {player && <PlayerProfile player={player} active={open} seasonLabel={seasonLabel} closeButton={closeButton} navigation={navigation} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type DetailLoadState = { playerId: number } & (
  | { status: "loading"; player?: PlayerSeasonDetails; position?: number }
  | { status: "error"; notFound: boolean }
  | { status: "ready"; player: PlayerSeasonDetails; position: number });

function PlayerProfile({ player, active, seasonLabel, closeButton, navigation }: {
  player: LeaderboardPlayer;
  active: boolean;
  seasonLabel: string;
  closeButton: RefObject<HTMLButtonElement | null>;
  navigation: PlayerNavigationProps;
}) {
  const [load, setLoad] = useState<DetailLoadState>({ status: "loading", playerId: player.playerId });
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<SeasonStatMode>("averages");
  const [tab, setTab] = useState<"overview" | "games">("overview");
  const tabId = useId();
  const body = useRef<HTMLDivElement>(null);
  const previousTab = useRef(tab);

  useLayoutEffect(() => {
    if (previousTab.current === tab) return;
    previousTab.current = tab;
    const panel = body.current;
    if (!panel) return;
    panel.scrollTop = 0;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = panel.animate([
      { transform: `translateX(${tab === "games" ? 32 : -32}px)` },
      { transform: "translateX(0)" },
    ], { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    return () => animation.cancel();
  }, [tab]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setLoad((current) => ({
      status: "loading", playerId: player.playerId,
      player: current.status === "error" ? undefined : current.player,
      position: current.status === "error" ? undefined : current.position,
    }));
    if (body.current) body.current.scrollTop = 0;
    async function loadSeason() {
      try {
        const response = await fetch(`/api/players/${player.playerId}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) {
          if (!controller.signal.aborted) setLoad({ status: "error", notFound: response.status === 404, playerId: player.playerId });
          return;
        }
        const details = parsePlayerSeasonResponse(await response.json(), player.playerId);
        if (!controller.signal.aborted) setLoad({ status: "ready", player: details, playerId: player.playerId, position: navigation.position });
      } catch {
        if (!controller.signal.aborted) setLoad({ status: "error", notFound: false, playerId: player.playerId });
      }
    }
    void loadSeason();
    return () => controller.abort();
  }, [player.playerId, attempt, active]);

  const currentLoad = load.playerId === player.playerId ? load : null;
  const loading = !currentLoad || currentLoad.status === "loading";
  const snapshot = load.status === "error" ? undefined : load.player;
  const identity = snapshot ?? player;
  const position = loading && load.status !== "error" ? load.position ?? navigation.position : navigation.position;
  return (
    <>
      <header className="player-drawer-header">
        <span className="player-drawer-avatar" aria-hidden="true">{Array.from(identity.playerName.trim())[0]?.toLocaleUpperCase("sr-Latn")}</span>
        <div className="player-drawer-identity">
          <p className="player-drawer-eyebrow">Player profile</p>
          <div className="player-drawer-name"><Dialog.Title className="player-drawer-title" title={identity.playerName}>{identity.playerName}</Dialog.Title><PlayerStar playerId={identity.playerId} playerName={identity.playerName} /></div>
          <p className="player-drawer-team" title={identity.teamName}>{identity.teamName || "Team unavailable"}</p>
          <Dialog.Description className="player-drawer-description">
            {seasonLabel} · {identity.gamesPlayed} {identity.gamesPlayed === 1 ? "game" : "games"} played
          </Dialog.Description>
        </div>
        <div className="player-drawer-header-actions">
          <div className="player-drawer-navigation" role="group" aria-label="Leaderboard player navigation">
            <button type="button" aria-label="Previous player" aria-disabled={!active || !navigation.previous} title={navigation.previous ? `Previous: ${navigation.previous.playerName}` : "First player in this leaderboard"} onClick={() => {
              if (active && navigation.previous) navigation.onMove(-1);
            }}><ChevronLeft size={16} aria-hidden="true" /></button>
            <span className="player-drawer-position" style={{ width: position > 0 ? `${String(navigation.total).length * 2 + 4}ch` : "auto" }} role="status" aria-live="polite" aria-atomic="true"><span className="sr-only">{identity.playerName}, </span>{position > 0 ? `${position} of ${navigation.total}` : "Outside results"}</span>
            <button type="button" aria-label="Next player" aria-disabled={!active || !navigation.next} title={navigation.next ? `Next: ${navigation.next.playerName}` : "Last player in this leaderboard"} onClick={() => {
              if (active && navigation.next) navigation.onMove(1);
            }}><ChevronRight size={16} aria-hidden="true" /></button>
          </div>
          {tab === "overview" && <LiquiGlass className="player-drawer-mode" contentClassName="player-drawer-mode-content" material="auto" radius={28} corner="round" frost={0.2} blur={1} refraction={20} bezel={6} specular={0.3} edgeShade={0.06} role="group" aria-label="Season statistics display" data-mode={mode}>
            <button type="button" disabled={currentLoad?.status !== "ready"} aria-pressed={mode === "averages"} onClick={() => setMode("averages")}>Per game</button>
            <button type="button" disabled={currentLoad?.status !== "ready"} aria-pressed={mode === "totals"} onClick={() => setMode("totals")}>Totals</button>
          </LiquiGlass>}
        </div>
        <Dialog.Close ref={closeButton} className="player-drawer-close" aria-label="Close player profile">
          <X size={20} aria-hidden="true" />
        </Dialog.Close>
      </header>
      <div className="player-drawer-tabs" role="tablist" aria-label="Player profile views" data-tab={tab}>
        {([['overview', 'Overview'], ['games', 'Game log']] as const).map(([value, label]) => <button key={value} type="button" role="tab" id={`${tabId}-${value}`} aria-controls={`${tabId}-panel`} aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} onClick={() => { setTab(value); if (body.current) body.current.scrollTop = 0; }} onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? "overview" : event.key === "End" ? "games" : tab === "overview" ? "games" : "overview";
          setTab(next);
          if (body.current) body.current.scrollTop = 0;
          document.getElementById(`${tabId}-${next}`)?.focus();
        }}>{label}</button>)}
      </div>
      <div ref={body} id={`${tabId}-panel`} className="player-drawer-body" tabIndex={0} role="tabpanel" aria-labelledby={`${tabId}-${tab}`} aria-busy={loading}>
        {loading && <p className={tab === "overview" || snapshot ? "sr-only" : "player-drawer-note"} role="status">{tab === "overview" ? "Loading season statistics" : "Loading game history"} for {player.playerName}…</p>}
        {currentLoad?.status === "error" && <div className="player-drawer-state">
          <p role="alert">{currentLoad.notFound ? "This player’s season statistics are no longer available." : `Couldn’t load ${tab === "overview" ? "season statistics" : "game history"}. Please try again.`}</p>
          <button type="button" className="player-drawer-retry" onClick={() => {
            setLoad({ status: "loading", playerId: player.playerId });
            setAttempt((value) => value + 1);
          }}>Try again</button>
        </div>}
        {tab === "overview" && currentLoad?.status !== "error" && <SeasonStatistics
          stats={snapshot ? snapshot[mode] : mode === "averages" ? player.averages : null}
          loading={loading} seasonLabel={seasonLabel} mode={mode}
        />}
        {tab === "games" && snapshot && <PlayerGameLog key={snapshot.playerId} games={snapshot.games} seasonLabel={seasonLabel} />}
      </div>
    </>
  );
}

function SeasonStatistics({ stats, loading, seasonLabel, mode }: { stats: SeasonStats; loading: boolean; seasonLabel: string; mode: SeasonStatMode }) {
  const noStats = !stats || Object.values(stats).every((value) => value == null);
  return (
    <>
      {!loading && <p className="sr-only" role="status">{mode === "averages" ? "Season averages" : "Season totals"}</p>}
      {!loading && noStats && <p className="player-drawer-empty" role="status">{mode === "averages" ? "Season averages are unavailable." : "Season totals are unavailable."}</p>}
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
