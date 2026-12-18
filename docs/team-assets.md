# Team names and logos

Team names come from DScore schedule ingestion. The existing parser extracts
`first_team.name` and `second_team.name`; schedule upserts save them as
`games.first_team_name` and `games.second_team_name`. Every refresh replaces
them with the source's latest values, including accents and sponsor text.
Both Games endpoints return `firstTeamName` and `secondTeamName` independently
of the nested box-score teams.

The initial schema includes both name columns. Run
`refresh_schedule(league_id=290, season="2026-27")` to populate them.
Names are nullable until ingestion supplies them. Missing names should be shown
as unavailable. Box-score identity and statistics are preserved separately.

Logos are downloaded static assets for league `290`, season `2026-27`.
Construct the image path as `/team-logos/${teamId}.png` using `firstTeamId` or
`secondTeamId` from the API. Box-score team IDs use a different namespace and
must not be used in the image path.

Original PNG files live in `apps/web/public/team-logos/<schedule-team-id>.png`
and are served at `/team-logos/<schedule-team-id>.png`, without upstream image
requests. Images have different aspect ratios; display them with a fixed box
and `object-fit: contain`. Use a fallback for missing logos or image load errors.

The logo sources below were obtained from the
[public schedule](https://new-api.dscore.live/leagues/290/public-schedule)
on December 17, 2026. All 12 URLs returned PNG images with HTTP 200.
Schedule ingestion updates names automatically; updating downloaded logos is a
manual asset refresh. Review the downloaded assets when changing competition or season.

| Schedule team ID | Original logo |
| --- | --- |
| 4847 | [PNG](https://api-playerbase.dscore.live/storage/club/1049/logos/t8gJx30IIceoHYQjOvIFPnQpIcsYxSOOxfExN0VX.png) |
| 4848 | [PNG](https://api-playerbase.dscore.live/storage/club/447/logos/Am6B56PpKB2xEhlIERHpL95IK8Qh0zwLgJsSiwEj.png) |
| 4849 | [PNG](https://api-playerbase.dscore.live/storage/club/2/logos/QsEIQ8k00qeHMCwI1koxu4uf9kUlv8x9x13OsR0a.png) |
| 4850 | [PNG](https://api-playerbase.dscore.live/storage/club/1141/logos/fN7ahbv813ROx7gLeP46fvNQOPR1VPLwc4uf8sbt.png) |
| 4851 | [PNG](https://api-playerbase.dscore.live/storage/club/12/logos/tGe0uM7rQ7WfII2PctlugVPj17I2QKjzgdBHvbhR.png) |
| 4852 | [PNG](https://api-playerbase.dscore.live/storage/club/519/logos/Dgl3dGywn3cXsEUFIA9xcXowqNLyDJXzT748qNLu.png) |
| 4853 | [PNG](https://api-playerbase.dscore.live/storage/club/137/logos/9pRiXhvDe5t6NVi9wWjs7ZXCqyuiwTKbTmmHd5qa.png) |
| 4854 | [PNG](https://api-playerbase.dscore.live/storage/club/733/logos/RYye03bv9KEQMQmHRtFuYPwmcaZ7tCW8zpSjxfIm.png) |
| 4855 | [PNG](https://api-playerbase.dscore.live/storage/club/10/logos/qqRmOp2fpcP8HQafb0an6culApkNalI9bBJGs01U.png) |
| 4856 | [PNG](https://api-playerbase.dscore.live/storage/club/622/logos/MW75FoAuweb1Z6r4pvmyYIVtVRicI3SYXyoCiTFb.png) |
| 4857 | [PNG](https://api-playerbase.dscore.live/storage/club/4/logos/OhNB0ISYCm1XH7ZfLBil9yfuot5f4AV4RuOyBIvx.png) |
| 4858 | [PNG](https://api-playerbase.dscore.live/storage/club/983/logos/fTN04akziNNHFlY81PREfFBNIzebdtJMXogYwnby.png) |
