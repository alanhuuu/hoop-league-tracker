"""Client for KSS Live's player statistics pages."""

from ingestion.http_client import request


_BASE_URL = "https://kss-live.com/s2627/kls"


class KSSClient:
    """Fetch raw KSS HTML using the shared HTTP client."""

    def get_league_player_stats(self) -> str:
        """Return the expanded leaderboard for all played rounds (up to 999 players)."""
        return request(
            "POST",
            f"{_BASE_URL}/statistika_igraci.php",
            data={
                "ord": "...",
                "kolo_min": "",
                "kolo_max": "",
                "max_broj": "999",
                "Submit": "Izračunaj",
                "id": "1",
            },
        ).text

    def get_player_stats(self, player_id: int) -> str:
        """Return a player's game history, season totals and averages as HTML."""
        return request("GET", f"{_BASE_URL}/igrac_stat.php?igrac={player_id}").text
