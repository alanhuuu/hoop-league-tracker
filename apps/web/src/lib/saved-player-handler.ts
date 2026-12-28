import { parseSavedPlayerId } from "./saved-players.ts";

// Session identity is resolved by the server; clients never supply a user ID.
export function createSavedPlayerHandlers(deps: {
  getUserId: (request: Request) => Promise<string | null>;
  getOrigin: () => string;
  list: (userId: string) => Promise<number[]>;
  save: (userId: string, playerId: number) => Promise<boolean>;
  remove: (userId: string, playerId: number) => Promise<void>;
}) {
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  return async (request: Request, id?: string) => {
    try {
      if (request.method !== "GET" && request.headers.get("origin") !== deps.getOrigin()) {
        return json({ error: "Invalid request origin." }, 403);
      }
      const userId = await deps.getUserId(request);
      if (!userId) return json({ error: "Sign in to save players." }, 401);
      if (request.method === "GET") return json(await deps.list(userId));
      const playerId = id ? parseSavedPlayerId(id) : null;
      if (playerId === null) return json({ error: "Invalid player ID." }, 400);
      if (request.method === "PUT") {
        if (!await deps.save(userId, playerId)) return json({ error: "Player not found." }, 404);
      } else if (request.method === "DELETE") {
        await deps.remove(userId, playerId);
      } else return json({ error: "Method not allowed." }, 405);
      return json({ playerId, saved: request.method === "PUT" });
    } catch {
      return json({ error: "Saved players are temporarily unavailable. Please try again." }, 503);
    }
  };
}
