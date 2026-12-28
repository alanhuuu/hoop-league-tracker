"use client";

import { useRef } from "react";
import { Star } from "lucide-react";
import { useSavedPlayers } from "@/components/saved-players-provider";

export function PlayerStar({ playerId, playerName }: { playerId: number; playerName: string }) {
  const saved = useSavedPlayers();
  const icon = useRef<SVGSVGElement>(null);
  const active = saved.ids.has(playerId);
  const pending = saved.pending.has(playerId);
  return <button type="button" className="player-star" aria-pressed={active}
    data-pending={pending || undefined}
    aria-label={`${active ? "Unstar" : "Star"} ${playerName}`}
    title={saved.user ? `${active ? "Remove from" : "Add to"} saved players` : "Sign in to save this player"}
    disabled={saved.sessionPending || (!!saved.user && !saved.ready) || pending}
    onClick={(event) => {
      event.stopPropagation();
      icon.current?.getAnimations().forEach((animation) => animation.cancel());
      if (!active && saved.user && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        icon.current?.animate([
          { transform: "scale(1)" },
          { transform: "scale(1.3)", offset: 0.45 },
          { transform: "scale(0.95)", offset: 0.75 },
          { transform: "scale(1)" },
        ], { duration: 280, easing: "ease-out" });
      }
      saved.toggle(playerId);
    }}>
    <Star ref={icon} size={17} fill={active ? "currentColor" : "none"} aria-hidden="true" />
  </button>;
}
