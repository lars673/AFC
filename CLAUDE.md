# CLAUDE.md

AFC (Advanced Flight Check): paragliding weather and launch-decision app for the Berner Oberland.

## Start

```bash
npm start    # http://localhost:8787
npm test     # must be green before anything goes live
```

No npm dependencies, no build step (Node >= 22.13).

## Important files

- `server.js`: HTTP server, API, data fetching
- `lib/scoring.js`: score and safety limits
- `lib/plan.js`: builds the daily plan
- `lib/sites.json`: launch sites and landings
- `app.js`, `app.css`, `index.html`: the app (PWA)

## Lars's rules

**Working with Lars**
- Lars is a pilot, not a developer. Reply in German (Swiss spelling: "ss", never "ß"), not in dialect, give copy-paste commands, use Cmd for Mac shortcuts.
- Never cut quality to save time.
- Perfect existing features before adding new ones.

**Product**
- Simple and smooth: calm screens, smooth animations, never complicated.
- Always show the pilot *why* a launch is or is not safe.
- UI texts in German with "ss".
- Goal: run without Open-Meteo.
- Check a data source's licence before using it (commercial launch March 2027).
- New data or models enter the score only after a backtest shows no extra dangerous cases.

**Releases**
- Going live needs Lars's OK. Exception: items from the agreed update plan, if all tests are green.
- Live means pushing to both `main` and `feature/autostart-terrain-score` (fast-forward only). Never delete the feature branch. Pushing to `main` deploys to Railway.

## Current status
- At the start of a session, read STAND.md (imported below).
- After larger changes, update STAND.md: at most 10 lines, replace old content.

@STAND.md
