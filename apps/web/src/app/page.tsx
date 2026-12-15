import { games } from "@courtside/db/schema";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const gameCount = await getDb().$count(games);

  return (
    <main>
      <h1>Courtside</h1>
      <p>Serbian basketball league tracker</p>
      <p>Games in database: {gameCount}</p>
    </main>
  );
}
