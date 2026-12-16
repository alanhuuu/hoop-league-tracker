import { games } from "@courtside/db/schema";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const gameCount = await getDb().$count(games);

  return (
    <div className="home-summary">
      <p>Serbian basketball league tracker</p>
      <p>Games in database: {gameCount}</p>
    </div>
  );
}
