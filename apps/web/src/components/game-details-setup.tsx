"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { calendarDayValue, contestIdValue, scheduleHref } from "@/lib/game-navigation";
import { parseGameDetailsResponse, type GameDetails } from "@/lib/game-details";
import { finalScores, formatCalendarDate, formatTipoff, scheduleDate } from "@/lib/games";

type LoadState = { status: "loading" } | { status: "error"; notFound: boolean } | { status: "ready"; game: GameDetails };

/** Temporary verification page, to be replaced by the box score interface. */
export function GameDetailsSetup({ id }: { id: string }) {
  const searchParams = useSearchParams();
  const contestId = contestIdValue(id);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (contestId === null) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/games/${contestId}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) {
          if (!controller.signal.aborted) setLoad({ status: "error", notFound: response.status === 404 });
          return;
        }
        const game = parseGameDetailsResponse(await response.json(), contestId);
        if (!controller.signal.aborted) setLoad({ status: "ready", game });
      } catch {
        if (!controller.signal.aborted) setLoad({ status: "error", notFound: false });
      }
    })();
    return () => controller.abort();
  }, [contestId, attempt]);

  const game = load.status === "ready" ? load.game : null;
  const returnDate = calendarDayValue(searchParams.get("date")) ?? (game ? scheduleDate(game.time) : null);
  const returnHref = scheduleHref(returnDate, searchParams.get("team") ?? "");
  const scores = game && finalScores(game);

  return <section className="game-details-setup" aria-label="Game details" aria-busy={contestId !== null && load.status === "loading"}>
    <Link href={returnHref}>Back to schedule</Link>
    {contestId === null ? <p role="alert">Invalid game ID.</p>
      : load.status === "loading" ? <p role="status">Loading game…</p>
      : load.status === "error" ? <div>
        <p role="alert">{load.notFound ? "Game not found." : "Couldn’t load the game. Please try again."}</p>
        {!load.notFound && <button type="button" onClick={() => { setLoad({ status: "loading" }); setAttempt((value) => value + 1); }}>Try again</button>}
      </div> : game && <>
        <h2>{game.firstTeamName?.trim() || "Team unavailable"} versus {game.secondTeamName?.trim() || "Team unavailable"}</h2>
        <p>Contest ID: {game.contestId} · Round {game.round}</p>
        <p><time dateTime={game.time}>{formatCalendarDate(scheduleDate(game.time), { day: "numeric", month: "long", year: "numeric" })} · {formatTipoff(game.time)}</time> · Times in Serbia</p>
        <p>{game.gameStatus === "completed" ? "Final" : game.gameStatus === "unplayed" ? "Scheduled" : game.gameStatus === "postponed" ? "Postponed" : "Status unavailable"}{scores ? ` · ${scores[0]}–${scores[1]}` : ""}</p>
        {game.gameStatus === "unplayed" ? <p>Statistics will be available after the game. Scheduled times may be unconfirmed.</p>
          : game.gameStatus === "postponed" ? <p>This game has been postponed.</p> : null}
        {game.gameStatus === "completed" && !scores && <p>Final score unavailable.</p>}
        {(!game.firstTeam || !game.secondTeam) && <p>{!game.firstTeam && !game.secondTeam ? "Team statistics are unavailable." : "Team statistics are incomplete."}</p>}
        {!game.playersByTeam.some((group) => group.players.length) && <p>Player statistics are unavailable.</p>}
        <details>
          <summary>Retrieved game data</summary>
          <pre>{JSON.stringify(game, null, 2)}</pre>
        </details>
      </>}
  </section>;
}
