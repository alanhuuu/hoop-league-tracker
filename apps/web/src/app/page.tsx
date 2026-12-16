import { games } from "@courtside/db/schema";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const gameCount = await getDb().$count(games);

  return (
    <main className="mx-auto max-w-5xl space-y-4 px-6 py-12">
      <h1 className="text-3xl font-semibold tracking-tight">Courtside</h1>
      <p className="text-muted-foreground">Serbian basketball league tracker</p>
      <p className="text-sm">Games in database: {gameCount}</p>
    </main>
  );
}
