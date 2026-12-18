import { GamesSchedule } from "@/components/games-schedule";
import { scheduleDate } from "@/lib/games";

export const dynamic = "force-dynamic";

export default function GamesPage() {
  return <GamesSchedule initialToday={scheduleDate(new Date())} />;
}
