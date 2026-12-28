import { savedPlayerHandler } from "@/lib/saved-player-api";

export const dynamic = "force-dynamic";
export const GET = (request: Request) => savedPlayerHandler(request);
