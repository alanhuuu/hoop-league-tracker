import { GameDetailsSetup } from "@/components/game-details-setup";

export const dynamic = "force-dynamic";

export default async function GamePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <GameDetailsSetup key={id} id={id} />;
}
