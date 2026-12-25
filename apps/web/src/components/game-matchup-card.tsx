"use client";

import { useState } from "react";
import { Shield } from "lucide-react";
import { finalScores, formatTipoff, teamLogoPath, type ScheduleGame } from "@/lib/games";

export function TeamLogo({ teamId }: { teamId: number }) {
  const [failed, setFailed] = useState(false);
  return <span className="game-team-logo">
    {failed ? <Shield size={32} aria-label="Team logo unavailable" role="img" />
      : <img src={teamLogoPath(teamId)} alt="" width={48} height={48} onError={() => setFailed(true)} />}
  </span>;
}

export function GameMatchupSkeleton() {
  return <div className="game-card game-card-skeleton" aria-hidden="true">
    <div className="game-team">
      <span className="game-team-logo game-skeleton-shape game-skeleton-logo" />
      <span className="game-skeleton-shape game-skeleton-name" />
    </div>
    <div className="game-card-center">
      <span className="game-skeleton-shape game-skeleton-status" />
      <div className="game-skeleton-scores">
        <span className="game-skeleton-shape game-skeleton-score" />
        <span className="game-skeleton-shape game-skeleton-divider" />
        <span className="game-skeleton-shape game-skeleton-score" />
      </div>
      <span className="game-skeleton-shape game-skeleton-round" />
    </div>
    <div className="game-team">
      <span className="game-team-logo game-skeleton-shape game-skeleton-logo" />
      <span className="game-skeleton-shape game-skeleton-name" />
    </div>
  </div>;
}

export function GameMatchupCard({ game, onOpen, expanded, dialogId }: {
  game: ScheduleGame;
  onOpen: (trigger: HTMLButtonElement) => void;
  expanded: boolean;
  dialogId?: string;
}) {
  const scores = finalScores(game);
  const first = game.firstTeamName?.trim() || "Team unavailable";
  const second = game.secondTeamName?.trim() || "Team unavailable";
  const winner = scores && scores[0] !== scores[1]
    ? (scores[0] > scores[1] ? game.firstTeamId : game.secondTeamId) : null;
  const verifiedWinner = winner === game.winnerId ? winner : null;
  const status = game.gameStatus === "completed" ? "Final"
    : game.gameStatus === "unplayed" ? "Scheduled"
    : game.gameStatus === "postponed" ? "Postponed" : "Status unavailable";

  return <button type="button" onClick={(event) => onOpen(event.currentTarget)} className="game-card" data-game-id={game.contestId} data-status={game.gameStatus}
    aria-label={`${first} versus ${second}, ${status.toLowerCase()}`} aria-haspopup="dialog" aria-expanded={expanded} aria-controls={dialogId}>
    <div className="game-team">
      <TeamLogo key={game.firstTeamId} teamId={game.firstTeamId} />
      <p className="game-team-name">{first}</p>
    </div>
    <div className="game-card-center">
      <p className="game-status">{status}</p>
      {game.gameStatus === "completed" ? <p className="game-score" aria-label={scores ? `${first} ${scores[0]}, ${second} ${scores[1]}` : "Final score unavailable"}>
        <span data-winner={verifiedWinner === game.firstTeamId || undefined} data-loser={verifiedWinner === game.secondTeamId || undefined}>{scores?.[0] ?? "—"}</span>
        <span className="game-score-divider" aria-hidden="true">–</span>
        <span data-winner={verifiedWinner === game.secondTeamId || undefined} data-loser={verifiedWinner === game.firstTeamId || undefined}>{scores?.[1] ?? "—"}</span>
      </p> : game.gameStatus === "unplayed" ? <time className="game-tipoff" dateTime={game.time} title="Scheduled time in Serbia; subject to confirmation">{formatTipoff(game.time)}</time>
        : <p className="game-tipoff" aria-label="Score unavailable">—</p>}
      <p className="game-round">Round {game.round}{game.gameStatus === "completed" && !scores ? " · Score unavailable" : ""}</p>
    </div>
    <div className="game-team">
      <TeamLogo key={game.secondTeamId} teamId={game.secondTeamId} />
      <p className="game-team-name">{second}</p>
    </div>
  </button>;
}
