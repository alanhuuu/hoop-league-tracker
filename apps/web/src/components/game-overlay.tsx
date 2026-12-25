"use client";

import { useCallback, useRef, type RefObject } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { LiquiGlass } from "@liqui-design/glass";
import { X } from "lucide-react";
import { GameDetails } from "@/components/game-details";
import type { ScheduleGame } from "@/lib/games";
import type { GameDetails as Game } from "@/lib/game-details";

export function GameOverlay({ id, game, open, returnFocusRef, onClose, onClosed }: {
  id: string;
  game: ScheduleGame | null;
  open: boolean;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onClosed: () => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const recentGames = useRef(new Map<number, { game: Game; loadedAt: number }>());
  const rememberGame = useCallback((details: Game) => {
    recentGames.current.set(details.contestId, { game: details, loadedAt: Date.now() });
  }, []);
  const cached = game ? recentGames.current.get(game.contestId) : undefined;
  const initialGame = cached && Date.now() - cached.loadedAt < 60_000 ? cached.game : undefined;

  return <Dialog.Root open={open} modal onOpenChange={(nextOpen) => {
    if (!nextOpen) onClose();
  }} onOpenChangeComplete={(nextOpen) => { if (!nextOpen) onClosed(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="game-overlay-backdrop" />
      <Dialog.Popup id={id} className="game-overlay" aria-modal="true" initialFocus={closeButton}
        finalFocus={() => { returnFocusRef.current?.focus({ preventScroll: true }); return false; }}
        render={<LiquiGlass material="frost" radius={18} corner="round" frost={0.86} blur={3} bezel={18} contentClassName="game-overlay-content" />}>
        <Dialog.Title className="sr-only">{game ? `${game.firstTeamName?.trim() || "Home team"} versus ${game.secondTeamName?.trim() || "Away team"}` : "Game details"}</Dialog.Title>
        <Dialog.Description className="sr-only">Game details, team statistics, and player box score.</Dialog.Description>
        <Dialog.Close ref={closeButton} className="game-overlay-close" aria-label="Close game details">
          <X size={20} strokeWidth={1.5} aria-hidden="true" />
        </Dialog.Close>
        <div className="game-overlay-body">
          {game && <GameDetails key={game.contestId} id={String(game.contestId)} embedded summary={game} initialGame={initialGame} onLoaded={rememberGame} />}
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
