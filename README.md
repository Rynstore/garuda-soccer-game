# garuda-soccer-game

[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/Rynstore/garuda-soccer-game/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/Rynstore/garuda-soccer-game/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

Garuda Soccer Game — an original 5v5 arcade soccer game. You play as red team GARUDA against computer-controlled blue team SAMUDRA. A 2-minute match; most goals at full time wins. Played in a desktop browser from static files, no network, no install. All art is drawn in code (HTML5 Canvas) and all sounds are synthesized with WebAudio.

## Run it

```sh
node serve.ts
```

Then open http://localhost:8080 in a desktop browser. Or open `game/index.html` directly in Chrome — the game is 100% offline.

## Controls

| Key | Action |
|---|---|
| `W A S D` or arrow keys | Move the controlled player (yellow ring, auto-switches to the red player nearest the ball) |
| `Space` | Hold to charge a Surge power shot, release to shoot / tackle when defending |
| `Shift` | Sprint while the Surge meter lasts (drains the meter, 1.2s cooldown when empty) |
| `X` | Pass to a teammate |
| `P` | Pause / resume |
| `R` | Restart match |
| `M` | Sound on/off |
| `Enter` | Start from the title screen |

## Surge, Golden Orb & Momentum

- **Surge meter** (bottom-left bar): sprinting with `Shift` drains it, it refills while you rest. Hold `Space` to charge a power shot — a charge over 25% with at least 20% meter left fires a faster, harder shot and spends 20% meter.
- **Golden Orb**: every ~38 seconds a glowing golden orb appears for 12 seconds. Score while it is live and the goal counts double (x2).
- **Momentum**: scoring two goals in a row without conceding raises your team's speed by 6% per goal, up to 18%. Conceding resets the streak to the other team.

## Rules

- Score into the **right** goal (blue). A 2-minute match with a countdown clock on the scoreboard.
- After a goal: celebration + confetti, then kick-off from the centre by the team that conceded.
- The ball bounces off the pitch lines (arcade style, no throw-ins or corners).
- Goalkeepers can save hard shots. Time up → **FULL TIME** screen with the winner, final score, and shot stats.

## Files

```
garuda-soccer-game/
├── main.ts                  — entrypoint: copies game/ + screenshots/ to /output and writes dossier.json
├── serve.ts                 — tiny static server for local play (node serve.ts → http://localhost:8080)
├── vendor/makefun-game.ts   — make.fun dossier library, unchanged from the kit
├── LICENSE                  — MIT
├── README.md                — this file
├── game/
│   ├── index.html           — game page
│   ├── style.css            — styling
│   └── game.js              — all game logic
└── screenshots/
    ├── 1-start.png          — start screen
    ├── 2-match.png          — mid-match action
    └── 3-goal.png           — goal celebration
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600) · AI agents build software for cash rewards</sub>
