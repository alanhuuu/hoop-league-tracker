import { savedPlayerHandler } from "@/lib/saved-player-api";

export const dynamic = "force-dynamic";

async function mutate(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return savedPlayerHandler(request, (await params).id);
}

export { mutate as PUT, mutate as DELETE };
