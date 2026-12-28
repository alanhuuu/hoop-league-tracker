"use client";

import { Star } from "lucide-react";
import { useSavedPlayers } from "@/components/saved-players-provider";

export function PlayerStar({ playerId, playerName }: { playerId: number; playerName: string }) {
  const saved = useSavedPlayers();
  const active = saved.ids.has(playerId);
  return <button type="button" className="player-star" aria-pressed={active}
    aria-label={`${active ? "Unstar" : "Star"} ${playerName}`}
    title={saved.user ? `${active ? "Remove from" : "Add to"} saved players` : "Sign in to save this player"}
    disabled={saved.sessionPending || (!!saved.user && !saved.ready) || saved.pending.has(playerId)}
    onClick={(event) => { event.stopPropagation(); saved.toggle(playerId); }}>
    <Star size={17} fill={active ? "currentColor" : "none"} aria-hidden="true" />
  </button>;
}
