"use client";

import { useRef, type RefObject } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { LiquiGlass } from "@liqui-design/glass";
import { X } from "lucide-react";
import { averageColumns, formatAverage, type LeaderboardPlayer } from "@/lib/stats";

interface PlayerDrawerProps {
  id: string;
  player: LeaderboardPlayer | null;
  seasonLabel: string;
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

export function PlayerDrawer({ id, player, seasonLabel, returnFocusRef, onClose }: PlayerDrawerProps) {
  const closeButton = useRef<HTMLButtonElement>(null);

  return (
    <Dialog.Root open={player !== null} modal onOpenChange={(open) => {
      if (!open) onClose();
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
          render={<LiquiGlass material="frost" radius={18} corner="round" frost={0.96} blur={3} bezel={18} contentClassName="player-drawer-content" />}
        >
          <header className="player-drawer-header">
            <div className="player-drawer-identity">
              <p className="player-drawer-eyebrow">Player profile</p>
              <Dialog.Title className="player-drawer-title">{player?.playerName ?? "Player details"}</Dialog.Title>
              <p className="player-drawer-team">{player?.teamName || "Team unavailable"}</p>
              <Dialog.Description className="player-drawer-description">
                {seasonLabel}{player && ` · ${player.gamesPlayed} ${player.gamesPlayed === 1 ? "game" : "games"} played`}
              </Dialog.Description>
            </div>
            <Dialog.Close ref={closeButton} className="player-drawer-close" aria-label="Close player profile">
              <X size={20} aria-hidden="true" />
            </Dialog.Close>
          </header>
          <div className="player-drawer-body" tabIndex={0} role="region" aria-label="Player season statistics">
            <h3 className="player-drawer-section-title">Season averages</h3>
            <p className="player-drawer-note">Per game, except shooting percentages. A dash means the statistic is unavailable.</p>
            <dl className="player-drawer-stats">
              {averageColumns.map(({ key, label, name }) => (
                <div key={key}>
                  <dt>{name.replace(" per game", "")} <span aria-hidden="true">({label})</span></dt>
                  <dd>{formatAverage(player?.averages?.[key], key)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
