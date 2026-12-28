import "server-only";
import { getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createSavedPlayerHandlers } from "@/lib/saved-player-handler";
import { listSavedPlayers, savePlayer, removeSavedPlayer } from "@/lib/saved-player-service";

export const savedPlayerHandler = createSavedPlayerHandlers({
  getUserId: async (request) => (await getAuth().api.getSession({ headers: request.headers }))?.user.id ?? null,
  getOrigin: () => new URL(process.env.BETTER_AUTH_URL!).origin,
  list: (userId) => listSavedPlayers(getDb(), userId),
  save: (userId, playerId) => savePlayer(getDb(), userId, playerId),
  remove: (userId, playerId) => removeSavedPlayer(getDb(), userId, playerId),
});
