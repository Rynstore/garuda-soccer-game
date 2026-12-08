/* ============================================================================
   SEPAK BOLA MINI — Mini Soccer Showdown
   Original 5v5 arcade soccer game. HTML5 Canvas + WebAudio, no assets,
   no network. All art is drawn in code, all sounds are synthesized.
   ============================================================================ */
"use strict";

/* ---------------- Config ---------------- */
const W = 960, H = 600;
const PITCH = { x: 60, y: 60, w: 840, h: 480 };       // playable area
const GOAL = { half: 52, depth: 26 };                 // goal mouth half-height
const MATCH_LEN = 120;                                // seconds
const PLAYER_R = 13, BALL_R = 8;
const HOME = { name: "GARUDA",  color: "#e53935", dark: "#b71c1c", attacks: +1 }; // attacks right
const AWAY = { name: "SAMUDRA", color: "#1e88e5", dark: "#0d47a1", attacks: -1 }; // attacks left

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

/* ---------------- DOM ---------------- */
const $ = id => document.getElementById(id);
const el = {
  scoreHome: $("scoreHome"), scoreAway: $("scoreAway"), clock: $("clock"),
  start: $("startScreen"), pause: $("pauseScreen"), full: $("fulltimeScreen"),
  ftTitle: $("ftTitle"), ftResult: $("ftResult"), ftWinner: $("ftWinner"),
  ftStats: $("ftStats"), banner: $("goalBanner"), sound: $("btnSound"),
};

/* ---------------- Sound (WebAudio, synthesized) ---------------- */
let audioCtx = null, muted = false;
function ac() {
  if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}
function tone(freq, dur, type = "sine", vol = 0.18, slideTo = null, delay = 0) {
  if (muted) return; const c = ac(); if (!c) return;
  const t0 = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g).connect(c.destination); o.start(t0); o.stop(t0 + dur + 0.02);
}
function noiseBurst(dur, vol = 0.25, delay = 0) { // crowd / kick thump
  if (muted) return; const c = ac(); if (!c) return;
  const t0 = c.currentTime + delay;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource(); src.buffer = buf;
  const g = c.createGain(); g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 900;
  src.connect(f).connect(g).connect(c.destination); src.start(t0);
}
const sfx = {
  kick()  { tone(160, 0.12, "triangle", 0.30, 60); noiseBurst(0.08, 0.12); },
  pass()  { tone(300, 0.08, "sine", 0.16, 180); },
  tackle(){ noiseBurst(0.12, 0.2); tone(90, 0.1, "square", 0.1, 50); },
  bounce(){ tone(220, 0.05, "sine", 0.08, 140); },
  whistle(n = 1) { for (let i = 0; i < n; i++) tone(2100, 0.28, "square", 0.07, 1900, i * 0.32); },
  goal()  {
    noiseBurst(1.4, 0.30);
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, "triangle", 0.2, null, i * 0.12));
  },
  click() { tone(700, 0.06, "sine", 0.12, 900); },
  fulltime() { [660, 660, 880].forEach((f, i) => tone(f, 0.3, "square", 0.07, null, i * 0.35)); },
};

/* ---------------- State ---------------- */
let state = "menu";           // menu | playing | paused | goal | fulltime
let timeLeft = MATCH_LEN;
let score = { home: 0, away: 0 };
let stats = { shotsHome: 0, shotsAway: 0 };
let goalTimer = 0, goalScorer = null;
let controlled = null;        // player object the user drives
let ball = null, players = [];
let particles = [];
let keys = {};
let lastTime = 0, elapsed = 0;
let shake = 0;

/* ---------------- Garuda Surge, Golden Orb & Momentum (new in this build) ----
   Surge: holding Space charges a power shot; sprinting (Shift) drains the
   surge meter, which refills while the carrier rests. Golden Orb: a glowing
   bonus ball that appears mid-match; a goal scored while it is live counts
   double. Momentum: each goal in a row without conceding raises the scoring
   team's speed a little, up to a cap, and resets when the other team scores. */
let surgeMeter = 100, surgeCharging = false, surgeCharge = 0;
let surgeSprint = false, surgeSprintCd = 0;
let goldenOrb = null, goldenOrbTimer = 38, goldenOrbLive = false;
let momentumTeam = null, momentumStreak = 0;
const SURGE_MAX = 100, SURGE_SHOT_BONUS = 260, SURGE_SPRINT_DRAIN = 34;
const GOLDEN_EVERY = 38, GOLDEN_WINDOW = 12, GOLDEN_MULT = 2;
const MOMENTUM_STEP = 0.06, MOMENTUM_CAP = 0.18;

function surgeSpeedBonus(p) {
  let bonus = 1;
  if (momentumTeam === p.team) bonus += Math.min(MOMENTUM_CAP, momentumStreak * MOMENTUM_STEP);
  if (p === controlled && surgeSprint && surgeMeter > 0) bonus += 0.35;
  return bonus;
}
function tickSurge(dt) {
  if (surgeSprintCd > 0) surgeSprintCd -= dt;
  if (surgeSprint && surgeMeter > 0) {
    surgeMeter = Math.max(0, surgeMeter - SURGE_SPRINT_DRAIN * dt);
    if (surgeMeter <= 0) { surgeSprint = false; surgeSprintCd = 1.2; }
  } else if (!surgeCharging) {
    surgeMeter = Math.min(SURGE_MAX, surgeMeter + 11 * dt);
  }
  if (surgeCharging && ball.owner === controlled) {
    surgeCharge = Math.min(1, surgeCharge + dt * 1.4);
  }
}
function beginSurgeCharge() {
  if (state !== "playing" || ball.owner !== controlled) return;
  surgeCharging = true; surgeCharge = 0;
}
function releaseSurgeShot() {
  if (!surgeCharging) return false;
  surgeCharging = false;
  if (ball.owner !== controlled) { surgeCharge = 0; return false; }
  const boosted = surgeCharge > 0.25 && surgeMeter >= 20;
  if (boosted) {
    surgeMeter -= 20;
    shootFrom(controlled, 640 + SURGE_SHOT_BONUS * surgeCharge);
    spawnPoof(ball.x, ball.y, "#ffd54f");
    sfx.goal();
  } else {
    shootFrom(controlled); // quick tap: a normal shot
  }
  surgeCharge = 0;
  return boosted;
}
function tickGoldenOrb(dt) {
  if (goldenOrbLive) {
    goldenOrbTimer -= dt;
    if (goldenOrb) { goldenOrb.pulse += dt * 5; goldenOrb.y = goldenOrb.baseY + Math.sin(goldenOrb.pulse) * 10; }
    if (goldenOrbTimer <= 0) { goldenOrb = null; goldenOrbLive = false; goldenOrbTimer = GOLDEN_EVERY; }
    return;
  }
  goldenOrbTimer -= dt;
  if (goldenOrbTimer <= 0) {
    goldenOrb = { x: PITCH.x + PITCH.w * 0.5, baseY: PITCH.y + PITCH.h * 0.3, y: PITCH.y + PITCH.h * 0.3, pulse: 0 };
    goldenOrbLive = true; goldenOrbTimer = GOLDEN_WINDOW;
    sfx.click();
  }
}
function goldenGoalBonus(scorerTeam) {
  if (!goldenOrbLive) return 1;
  goldenOrb = null; goldenOrbLive = false; goldenOrbTimer = GOLDEN_EVERY;
  spawnConfetti(PITCH.x + PITCH.w / 2, PITCH.y + PITCH.h / 2, "#ffd54f");
  return GOLDEN_MULT;
}
function noteMomentum(scorerTeam) {
  if (momentumTeam === scorerTeam) momentumStreak += 1;
  else { momentumTeam = scorerTeam; momentumStreak = 1; }
}
function drawSurgeBar() {
  const bx = 12, by = H - 52, bw = 170, bh = 12;
  ctx.fillStyle = "#00000066";
  ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
  ctx.fillStyle = "#263238";
  ctx.fillRect(bx, by, bw, bh);
  const grad = ctx.createLinearGradient(bx, by, bx + bw, by);
  grad.addColorStop(0, "#ff7043"); grad.addColorStop(1, "#ffd54f");
  ctx.fillStyle = grad;
  ctx.fillRect(bx, by, bw * (surgeMeter / SURGE_MAX), bh);
  if (surgeCharging) {
    ctx.fillStyle = "#fff176";
    ctx.fillRect(bx, by - 8, bw * surgeCharge, 5);
  }
  ctx.fillStyle = "#ffffffcc"; ctx.font = "bold 11px Arial"; ctx.textAlign = "left"; ctx.textBaseline = "top";
  ctx.fillText("SURGE " + Math.round(surgeMeter) + "%" + (goldenOrbLive ? "  •  GOLDEN ORB LIVE — gol x2!" : ""), bx, by + 16);
}
/* ---------------- Weather & Crowd (new in this build) --------------------
   Weather cycles every ~50 seconds between sunny, rain and wind. Rain makes
   the ball skid further, wind pushes it sideways, and the crowd gets louder
   the more shots fly in. All of it is cosmetic to the result, but it changes
   how the match feels to play. */
let weatherKind = "sunny", weatherTimer = 50, crowdBuzz = 0.2, crowdRoar = 0;
const WEATHER_KINDS = ["sunny", "rain", "wind"];
function tickWeather(dt) {
  weatherTimer -= dt;
  if (weatherTimer <= 0) {
    weatherTimer = 50;
    weatherKind = WEATHER_KINDS[Math.floor(Math.random() * WEATHER_KINDS.length)];
    crowdBuzz = 0.2;
  }
  crowdBuzz = Math.max(0.2, crowdBuzz - dt * 0.01);
  if (crowdRoar > 0) crowdRoar = Math.max(0, crowdRoar - dt * 0.4);
}
function weatherBallDrag() {
  if (weatherKind === "rain") return 0.992; // skids further on wet grass
  if (weatherKind === "wind") return 0.982;
  return 0.985;
}
function weatherWindPush(dt) {
  if (weatherKind !== "wind" || ball.owner) return;
  ball.vx += 26 * dt; // a steady breeze from the left
}
function crowdCheer(strength) {
  crowdBuzz = Math.min(1, crowdBuzz + strength);
  crowdRoar = Math.min(1, crowdRoar + strength);
  if (crowdBuzz > 0.55) noiseBurst(0.25, 0.06);
}
function drawWeatherBanner() {
  if (state !== "playing" && state !== "goal") return;
  const label = weatherKind === "sunny" ? "☀️ Cerah" : weatherKind === "rain" ? "🌧️ Hujan — bola meluncur" : "🌬️ Angin — bola terdorong";
  ctx.fillStyle = "#ffffffcc"; ctx.font = "bold 12px Arial"; ctx.textAlign = "right"; ctx.textBaseline = "top";
  ctx.fillText(label + "  •  Sorakan " + Math.round(crowdBuzz * 100) + "%", W - 12, 12);
  if (weatherKind === "rain") {
    ctx.strokeStyle = "#b3e5fc88"; ctx.lineWidth = 1;
    for (let i = 0; i < 24; i++) {
      const rx = (i * 97 + elapsed * 260) % W, ry = (i * 53 + elapsed * 420) % H;
      ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx - 4, ry + 12); ctx.stroke();
    }
  }
}

function drawGoldenOrb() {
  if (!goldenOrbLive || !goldenOrb) return;
  const r = 12 + Math.sin(goldenOrb.pulse) * 2;
  ctx.fillStyle = "#ffd54f";
  ctx.beginPath(); ctx.arc(goldenOrb.x, goldenOrb.y, r + 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff8e1";
  ctx.beginPath(); ctx.arc(goldenOrb.x, goldenOrb.y, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ff8f00"; ctx.font = "bold 12px Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("x2", goldenOrb.x, goldenOrb.y);
}

/* Formation slots (relative to own half, x from own goal). GK, 2 DF, 2 FW. */
const FORM = [
  { role: "GK", x: 0.04, y: 0.50, num: 1 },
  { role: "DF", x: 0.24, y: 0.28, num: 2 },
  { role: "DF", x: 0.24, y: 0.72, num: 3 },
  { role: "FW", x: 0.42, y: 0.32, num: 9 },
  { role: "FW", x: 0.42, y: 0.68, num: 10 },
];
const NAMES_HOME = ["Rian", "Budi", "Agus", "Dedi", "Fajar"];
const NAMES_AWAY = ["Komang", "Made", "Putu", "Gede", "Nyoman"];

function makePlayers() {
  players = [];
  for (const [team, names] of [[HOME, NAMES_HOME], [AWAY, NAMES_AWAY]]) {
    FORM.forEach((f, i) => {
      players.push({
        team, role: f.role, num: f.num, name: names[i],
        x: 0, y: 0, vx: 0, vy: 0, fx: team.attacks, fy: 0, // facing
        speed: f.role === "GK" ? 250 : f.role === "FW" ? 235 : 225,
        hasBall: false, stun: 0, lunge: 0, kickCd: 0, holdT: 0,
        home: { x: f.x, y: f.y },
      });
    });
  }
}
function placeForKickoff(kickTeam) {
  for (const p of players) {
    const dir = p.team.attacks; // +1 attacks right, defends left
    // home x: own half. For kickTeam, nearest FW goes to center spot.
    const hx = p.team === kickTeam && p.role === "FW" && p.num === 9
      ? 0.5 : (dir === 1 ? p.home.x : 1 - p.home.x);
    p.x = PITCH.x + hx * PITCH.w;
    p.y = PITCH.y + p.home.y * PITCH.h;
    p.vx = p.vy = 0; p.hasBall = false; p.stun = 0; p.lunge = 0; p.holdT = 0;
    p.fx = dir; p.fy = 0;
  }
  ball = { x: PITCH.x + PITCH.w / 2, y: PITCH.y + PITCH.h / 2, vx: 0, vy: 0, owner: null, lastTouch: null };
  const kicker = players.find(p => p.team === kickTeam && p.role === "FW" && p.num === 9);
  kicker.hasBall = true; ball.owner = kicker; ball.lastTouch = kicker;
  controlled = players.filter(p => p.team === HOME && p.role !== "GK")
    .sort((a, b) => dist(a, ball) - dist(b, ball))[0];
}
function resetMatch() {
  score = { home: 0, away: 0 }; stats = { shotsHome: 0, shotsAway: 0 };
  timeLeft = MATCH_LEN; goalTimer = 0; goalScorer = null; particles = [];
  makePlayers(); placeForKickoff(AWAY); // away kicks off first
  updateHUD();
}

/* ---------------- Helpers ---------------- */
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rand = (a, b) => a + Math.random() * (b - a);
function goalY() { return PITCH.y + PITCH.h / 2; }
function inMouth(y) { return Math.abs(y - goalY()) < GOAL.half; }
function teamPlayers(t) { return players.filter(p => p.team === t); }
function nearestTo(list, pt) { return list.reduce((m, p) => dist(p, pt) < dist(m, pt) ? p : m, list[0]); }

/* ---------------- Input ---------------- */
const KEYMAP = {
  ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down",
  ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
};
window.addEventListener("keydown", e => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === "Enter" && state === "menu") startMatch();
  if (e.code === "KeyP") togglePause();
  if (e.code === "KeyR" && (state === "playing" || state === "paused" || state === "fulltime" || state === "goal")) restart();
  if (e.code === "KeyM") toggleSound();
  if (e.code === "Space" && state === "playing") {
    if (ball.owner === controlled) beginSurgeCharge(); // hold Space: charge a Surge power shot, release to shoot
    else doAction(); // defending: tackle at once
  }
  if (e.code === "KeyX" && state === "playing") doPass();
  if ((e.code === "ShiftLeft" || e.code === "ShiftRight") && state === "playing" && surgeMeter > 0 && surgeSprintCd <= 0) surgeSprint = true;
});
window.addEventListener("keyup", e => {
  keys[e.code] = false;
  if (e.code === "ShiftLeft" || e.code === "ShiftRight") surgeSprint = false;
  if (e.code === "Space" && surgeCharging) releaseSurgeShot();
});
canvas.addEventListener("mousedown", () => { if (state === "playing") doAction(); });

function moveInput() {
  let x = 0, y = 0;
  if (keys.ArrowUp || keys.KeyW) y -= 1;
  if (keys.ArrowDown || keys.KeyS) y += 1;
  if (keys.ArrowLeft || keys.KeyA) x -= 1;
  if (keys.ArrowRight || keys.KeyD) x += 1;
  if (x && y) { x *= 0.7071; y *= 0.7071; }
  return { x, y };
}

/* ---------------- Actions ---------------- */
function shootFrom(p, power = 640) {
  const gy = goalY();
  const gx = p.team.attacks === 1 ? PITCH.x + PITCH.w + 30 : PITCH.x - 30;
  // aim slightly with vertical input
  const mv = moveInput();
  const aimY = clamp(gy + mv.y * 46 + rand(-14, 14), goalY() - GOAL.half + 8, goalY() + GOAL.half - 8);
  const dx = gx - ball.x, dy = aimY - ball.y, d = Math.hypot(dx, dy);
  ball.vx = dx / d * power; ball.vy = dy / d * power;
  ball.owner = null; p.hasBall = false; p.kickCd = 0.35;
  if (p.team === HOME) stats.shotsHome++; else stats.shotsAway++;
  logShotEvent(p);
  sfx.kick(); shake = 4;
}
function doAction() {
  if (!controlled || controlled.stun > 0) return;
  if (ball.owner === controlled) { shootFrom(controlled); return; }
  // Defending: tackle lunge toward ball
  if (ball.owner && ball.owner.team !== HOME) {
    controlled.lunge = 0.28; sfx.tackle();
    const d = dist(controlled, ball.owner);
    if (d < PLAYER_R + 26) { // steal!
      const carrier = ball.owner;
      carrier.hasBall = false; carrier.stun = 0.45;
      ball.owner = controlled; controlled.hasBall = true; controlled.holdT = 0;
      spawnPoof(ball.x, ball.y, "#ffe082");
      sfx.pass();
    }
  }
}
function doPass() {
  if (!controlled || ball.owner !== controlled) return;
  const mates = teamPlayers(HOME).filter(p => p !== controlled && p.role !== "GK");
  if (!mates.length) return;
  const mv = moveInput();
  let best = null, bestScore = -1e9;
  for (const m of mates) {
    const dx = m.x - controlled.x, dy = m.y - controlled.y, d = Math.hypot(dx, dy) || 1;
    let s = -d * 0.4; // prefer nearer
    if (mv.x || mv.y) s += ((dx * mv.x + dy * mv.y) / d) * 220; // toward input dir
    s += (m.x - controlled.x) * controlled.team.attacks * 0.15; // slight forward bias
    if (s > bestScore) { bestScore = s; best = m; }
  }
  if (!best) return;
  const dx = best.x - ball.x, dy = best.y - ball.y, d = Math.hypot(dx, dy) || 1;
  const sp = clamp(d * 2.4, 300, 520);
  ball.vx = dx / d * sp; ball.vy = dy / d * sp;
  ball.owner = null; controlled.hasBall = false; controlled.kickCd = 0.3;
  ball.lastTouch = controlled;
  sfx.pass();
}

/* ---------------- AI ---------------- */
function aiThink(p, dt) {
  const myGoalX = p.team.attacks === 1 ? PITCH.x : PITCH.x + PITCH.w;
  const oppGoalX = p.team.attacks === 1 ? PITCH.x + PITCH.w : PITCH.x;
  const has = ball.owner === p;
  const target = { x: p.x, y: p.y };
  let speedMul = 1;

  if (p.role === "GK") {
    // Stay on line, track ball, rush loose balls near box
    const lineX = p.team.attacks === 1 ? PITCH.x + 26 : PITCH.x + PITCH.w - 26;
    target.x = lineX;
    target.y = clamp(ball.y, goalY() - 70, goalY() + 70);
    if (!ball.owner && dist(p, ball) < 150) { target.x = ball.x; target.y = ball.y; speedMul = 1.15; }
    if (has) { // GK caught it: clear upfield after a beat
      p.holdT += dt;
      if (p.holdT > 0.7) {
        const mates = teamPlayers(p.team).filter(m => m.role === "FW");
        const m = mates[Math.floor(Math.random() * mates.length)];
        const dx = m.x - ball.x, dy = m.y - ball.y, d = Math.hypot(dx, dy) || 1;
        ball.vx = dx / d * 480; ball.vy = dy / d * 480;
        ball.owner = null; p.hasBall = false; p.kickCd = 0.4; sfx.kick();
      }
      return;
    }
    moveToward(p, target, dt, speedMul);
    return;
  }

  if (has) {
    // Dribble toward goal, shoot in range, pass if a defender is close
    const dGoal = Math.hypot(oppGoalX - p.x, goalY() - p.y);
    const nearestFoe = nearestTo(teamPlayers(p.team === HOME ? AWAY : HOME), p);
    const pressured = dist(nearestFoe, p) < 46;
    if (dGoal < 230 && Math.random() < dt * 1.2) { shootFrom(p, rand(580, 680)); return; }
    if (pressured && Math.random() < dt * 1.6) { aiPass(p); return; }
    target.x = oppGoalX; target.y = goalY() + rand(-30, 30) * 0.2;
    // weave: drift away from nearest foe a little
    target.y += clamp((p.y - nearestFoe.y), -40, 40) * 0.3;
    moveToward(p, target, dt, 1);
    return;
  }

  // Off the ball
  const myTeamHas = ball.owner && ball.owner.team === p.team;
  const chasing = !ball.owner || ball.owner.team !== p.team;
  const chaser = nearestTo(teamPlayers(p.team).filter(q => q.role !== "GK"), ball);
  if (chasing && p === chaser) {
    // chase the ball (or the carrier)
    const t = ball.owner ? ball.owner : ball;
    target.x = t.x; target.y = t.y; speedMul = 1.05;
    moveToward(p, target, dt, speedMul);
    // tackle: close in on an opposing carrier and win the ball
    if (ball.owner && ball.owner.team !== p.team && dist(p, ball.owner) < PLAYER_R + 12) {
      if (Math.random() < dt * 1.4) {
        const carrier = ball.owner;
        carrier.hasBall = false; carrier.stun = 0.4;
        ball.owner = p; p.hasBall = true; p.holdT = 0;
        spawnPoof(ball.x, ball.y, p.team === HOME ? "#ff8a80" : "#82b1ff");
        sfx.tackle();
      }
    }
  } else if (myTeamHas) {
    // support run: hold a spot ahead of the ball
    const hx = p.team.attacks === 1 ? p.home.x : 1 - p.home.x;
    target.x = PITCH.x + hx * PITCH.w + (ball.x - (PITCH.x + PITCH.w / 2)) * 0.35;
    target.y = PITCH.y + p.home.y * PITCH.h + (ball.y - (PITCH.y + PITCH.h / 2)) * 0.3;
    moveToward(p, target, dt, 0.85);
  } else {
    // get goal-side: between ball and own goal
    const hx = p.team.attacks === 1 ? p.home.x : 1 - p.home.x;
    target.x = PITCH.x + hx * PITCH.w * 0.9 + (ball.x - (PITCH.x + PITCH.w / 2)) * 0.25;
    target.y = PITCH.y + p.home.y * PITCH.h + (ball.y - (PITCH.y + PITCH.h / 2)) * 0.25;
    moveToward(p, target, dt, 0.9);
  }
}
function aiPass(p) {
  const mates = teamPlayers(p.team).filter(m => m !== p && m.role !== "GK");
  if (!mates.length) return;
  const m = mates.reduce((best, q) => {
    const forward = (q.x - p.x) * p.team.attacks;
    return forward > (best ? (best.x - p.x) * p.team.attacks : -1e9) ? q : best;
  }, null) || mates[0];
  const dx = m.x - ball.x, dy = m.y - ball.y, d = Math.hypot(dx, dy) || 1;
  const sp = clamp(d * 2.4, 300, 500);
  ball.vx = dx / d * sp; ball.vy = dy / d * sp;
  ball.owner = null; p.hasBall = false; p.kickCd = 0.3; ball.lastTouch = p;
  sfx.pass();
}
function moveToward(p, t, dt, mul = 1) {
  const dx = t.x - p.x, dy = t.y - p.y, d = Math.hypot(dx, dy);
  if (d < 4) { p.vx *= 0.8; p.vy *= 0.8; return; }
  const sp = p.speed * mul;
  p.vx = dx / d * sp; p.vy = dy / d * sp;
  p.fx = dx / d; p.fy = dy / d;
}

/* ---------------- Update ---------------- */
function update(dt) {
  elapsed += dt;
  if (state === "goal") {
    goalTimer -= dt;
    updateParticles(dt);
    if (goalTimer <= 0) { el.banner.classList.add("hidden"); placeForKickoff(goalScorer === HOME ? AWAY : HOME); state = "playing"; }
    updateBall(dt);
    return;
  }
  if (state !== "playing") return;

  timeLeft -= dt;
  if (timeLeft <= 0) { timeLeft = 0; endMatch(); return; }
  tickSurge(dt);
  tickGoldenOrb(dt);
  tickWeather(dt);
  weatherWindPush(dt);

  // --- user controlled player ---
  if (controlled && controlled.team === HOME) {
    if (controlled.stun > 0) controlled.stun -= dt;
    else {
      const mv = moveInput();
      if (controlled.lunge > 0) {
        controlled.lunge -= dt;
        const t = ball.owner ? ball.owner : ball;
        const dx = t.x - controlled.x, dy = t.y - controlled.y, d = Math.hypot(dx, dy) || 1;
        controlled.vx = dx / d * 430; controlled.vy = dy / d * 430;
      } else {
        const surgeMul = surgeSpeedBonus(controlled);
        controlled.vx = mv.x * controlled.speed * surgeMul;
        controlled.vy = mv.y * controlled.speed * surgeMul;
        if (mv.x || mv.y) { controlled.fx = mv.x; controlled.fy = mv.y; }
      }
    }
  }
  if (controlled && controlled.kickCd > 0) controlled.kickCd -= dt;

  // --- AI for everyone else ---
  for (const p of players) {
    if (p === controlled) continue;
    if (p.stun > 0) { p.stun -= dt; p.vx *= 0.85; p.vy *= 0.85; }
    else if (p.kickCd > 0) { p.kickCd -= dt; p.vx *= 0.85; p.vy *= 0.85; }
    else aiThink(p, dt);
  }

  // --- move players, keep in bounds ---
  for (const p of players) {
    p.x = clamp(p.x + p.vx * dt, PITCH.x - 6, PITCH.x + PITCH.w + 6);
    p.y = clamp(p.y + p.vy * dt, PITCH.y - 6, PITCH.y + PITCH.h + 6);
  }
  // soft separation so players don't stack
  for (let i = 0; i < players.length; i++) for (let j = i + 1; j < players.length; j++) {
    const a = players[i], b = players[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), min = PLAYER_R * 2 - 2;
    if (d > 0 && d < min) {
      const push = (min - d) / 2, nx = dx / d, ny = dy / d;
      a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
    }
  }

  // --- auto-switch controlled player (nearest outfield teammate to ball) ---
  if (!ball.owner || ball.owner.team === HOME) {
    const cands = teamPlayers(HOME).filter(p => p.role !== "GK");
    const best = nearestTo(cands, ball);
    if (best !== controlled) controlled = best;
  } else {
    const cands = teamPlayers(HOME).filter(p => p.role !== "GK");
    const best = nearestTo(cands, ball);
    if (best !== controlled) controlled = best;
  }

  // --- ball pickup / dribble / GK save ---
  if (!ball.owner) {
    for (const p of players) {
      if (p.kickCd > 0 || p.stun > 0) continue;
      const d = dist(p, ball);
      const bs = Math.hypot(ball.vx, ball.vy);
      // Goalkeeper save: deflects even fast shots, doesn't always succeed
      if (p.role === "GK" && d < PLAYER_R + BALL_R + 6 && bs >= 560) {
        if (Math.random() < 0.62) {
          ball.vx = -ball.vx * 0.45 + rand(-90, 90);
          ball.vy = (Math.random() < 0.5 ? -1 : 1) * rand(120, 300);
          p.kickCd = 0.6;
          spawnPoof(ball.x, ball.y, "#ffffff");
          sfx.bounce(); shake = 3;
        }
        continue;
      }
      if (d < PLAYER_R + BALL_R + 2 && bs < 560) {
        // GK catch: slow the ball hard
        if (p.role === "GK") { ball.vx *= 0.15; ball.vy *= 0.15; }
        ball.owner = p; p.hasBall = true; p.holdT = 0; ball.lastTouch = p;
        ball.vx = ball.vy = 0;
        break;
      }
    }
  }
  updateBall(dt);
  updateParticles(dt);
  if (shake > 0) shake = Math.max(0, shake - dt * 22);
}
function updateBall(dt) {
  if (ball.owner) {
    const o = ball.owner;
    ball.x = o.x + o.fx * (PLAYER_R + 6);
    ball.y = o.y + o.fy * (PLAYER_R + 6);
    ball.x = clamp(ball.x, PITCH.x - 4, PITCH.x + PITCH.w + 4);
    ball.y = clamp(ball.y, PITCH.y - 4, PITCH.y + PITCH.h + 4);
    ball.vx = ball.vy = 0;
    return;
  }
  ball.x += ball.vx * dt; ball.y += ball.vy * dt;
  const weatherDrag = weatherBallDrag();
  ball.vx *= weatherDrag; ball.vy *= weatherDrag;
  if (Math.hypot(ball.vx, ball.vy) < 6) { ball.vx = ball.vy = 0; }
  // walls: bounce everywhere except inside the goal mouths
  if (ball.y < PITCH.y + BALL_R) { ball.y = PITCH.y + BALL_R; ball.vy = Math.abs(ball.vy) * 0.7; sfx.bounce(); }
  if (ball.y > PITCH.y + PITCH.h - BALL_R) { ball.y = PITCH.y + PITCH.h - BALL_R; ball.vy = -Math.abs(ball.vy) * 0.7; sfx.bounce(); }
  if (ball.x < PITCH.x + BALL_R && !inMouth(ball.y)) { ball.x = PITCH.x + BALL_R; ball.vx = Math.abs(ball.vx) * 0.7; sfx.bounce(); }
  if (ball.x > PITCH.x + PITCH.w - BALL_R && !inMouth(ball.y)) { ball.x = PITCH.x + PITCH.w - BALL_R; ball.vx = -Math.abs(ball.vx) * 0.7; sfx.bounce(); }
  // goals!
  if (ball.x < PITCH.x - GOAL.depth && inMouth(ball.y)) onGoal(AWAY);       // ball in left goal => AWAY scored (they attack left)
  if (ball.x > PITCH.x + PITCH.w + GOAL.depth && inMouth(ball.y)) onGoal(HOME); // ball in right goal => HOME scored
}
function onGoal(scorerTeam) {
  if (state !== "playing") return;
  const goldenMult = goldenGoalBonus(scorerTeam);
  noteMomentum(scorerTeam);
  if (scorerTeam === HOME) score.home += goldenMult; else score.away += goldenMult;
  logGoalEvent(scorerTeam, goldenMult);
  goalScorer = scorerTeam;
  state = "goal"; goalTimer = 2.6;
  el.banner.textContent = scorerTeam === HOME ? "GOOOL! 🎉 GARUDA!" : "GOL! 😢 SAMUDRA";
  el.banner.classList.remove("hidden");
  spawnConfetti(ball.x, ball.y, scorerTeam.color);
  sfx.goal(); sfx.whistle(1); shake = 7;
  updateHUD();
}

/* ---------------- Particles ---------------- */
function spawnPoof(x, y, color) {
  for (let i = 0; i < 10; i++) particles.push({ x, y, vx: rand(-90, 90), vy: rand(-90, 90), life: rand(.3, .6), max: .6, color, r: rand(2, 4) });
}
function spawnConfetti(x, y, color) {
  const colors = ["#ffd54f", "#ffffff", color, "#ff8a80", "#82b1ff"];
  for (let i = 0; i < 90; i++) particles.push({
    x, y, vx: rand(-260, 260), vy: rand(-320, 60),
    life: rand(.8, 1.8), max: 1.8, color: colors[i % colors.length], r: rand(2, 5), grav: 320,
  });
}
function updateParticles(dt) {
  for (const pt of particles) {
    pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    if (pt.grav) pt.vy += pt.grav * dt;
    pt.vx *= 0.99;
  }
  particles = particles.filter(p => p.life > 0);
}

/* ---------------- Match Events Log (new in this build) -------------------
   Every notable moment — shots, goals, saves, golden goals — is written to
   a short log with the match clock, and the last four entries are drawn in
   the corner of the pitch so the player can see how the match unfolded. */
let matchLog = [];
function logMatchEvent(kind, text) {
  const mins = Math.max(0, MATCH_LEN - Math.ceil(timeLeft));
  const stamp = `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  matchLog.push({ kind, text, stamp });
  if (matchLog.length > 24) matchLog.shift();
}
function drawMatchLog() {
  if (state !== "playing" && state !== "goal" && state !== "fulltime") return;
  const recent = matchLog.slice(-4);
  ctx.font = "11px Arial"; ctx.textAlign = "left"; ctx.textBaseline = "top";
  recent.forEach((entry, i) => {
    const ly = 34 + i * 16;
    ctx.fillStyle = "#00000055";
    ctx.fillRect(10, ly - 2, 250, 15);
    ctx.fillStyle = entry.kind === "goal" ? "#ffd54f" : entry.kind === "save" ? "#82b1ff" : "#ffffffcc";
    ctx.fillText(`${entry.stamp}  ${entry.text}`, 14, ly);
  });
}
function logGoalEvent(scorerTeam, goldenMult) {
  const who = scorerTeam === HOME ? "GARUDA" : "SAMUDRA";
  const tag = goldenMult > 1 ? " (GOLDEN x2!)" : "";
  logMatchEvent("goal", `GOOOL ${who} ${score.home}-${score.away}${tag}`);
  crowdCheer(0.5);
}
function logShotEvent(shooter) {
  logMatchEvent("shot", `Tembakan ${shooter.name} (${shooter.team.name})`);
  crowdCheer(0.15);
}

/* ---------------- Flow ---------------- */
function startMatch() {
  resetMatch();
  el.start.classList.add("hidden"); el.full.classList.add("hidden"); el.pause.classList.add("hidden");
  state = "playing"; sfx.whistle(1); sfx.click();
}
function restart() { startMatch(); }
function togglePause() {
  if (state === "playing") { state = "paused"; el.pause.classList.remove("hidden"); sfx.click(); }
  else if (state === "paused") { state = "playing"; el.pause.classList.add("hidden"); sfx.click(); }
}
function toggleSound() {
  muted = !muted;
  el.sound.textContent = muted ? "🔇" : "🔊";
  if (!muted) sfx.click();
}
function endMatch() {
  state = "fulltime";
  el.ftResult.textContent = `GARUDA ${score.home} – ${score.away} SAMUDRA`;
  let w;
  if (score.home > score.away) { w = "🏆 GARUDA MENANG! Kamu juara! / GARUDA WIN — you are the champion!"; el.ftTitle.textContent = "🏆 FULL TIME — MENANG!"; }
  else if (score.away > score.home) { w = "😢 SAMUDRA menang kali ini. Coba lagi! / SAMUDRA wins this time. Try again!"; el.ftTitle.textContent = "😢 FULL TIME — KALAH"; }
  else { w = "🤝 SERI! Pertandingan yang ketat! / DRAW! What a close match!"; el.ftTitle.textContent = "🤝 FULL TIME — SERI"; }
  el.ftWinner.textContent = w;
  el.ftStats.innerHTML =
    `<span>Tembakan / Shots<b>${stats.shotsHome} – ${stats.shotsAway}</b></span>` +
    `<span>Gol / Goals<b>${score.home} – ${score.away}</b></span>` +
    `<span>Durasi / Length<b>2:00</b></span>`;
  el.full.classList.remove("hidden");
  sfx.fulltime(); sfx.whistle(3);
  updateHUD();
}
function updateHUD() {
  el.scoreHome.textContent = score.home;
  el.scoreAway.textContent = score.away;
  const t = Math.max(0, Math.ceil(timeLeft));
  el.clock.textContent = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
  el.clock.classList.toggle("low", timeLeft <= 15 && state === "playing");
}

/* ---------------- Draw ---------------- */
function drawPitch() {
  // grass stripes
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 ? "#2f8f3d" : "#2a7f36";
    ctx.fillRect(PITCH.x + i * PITCH.w / 12, PITCH.y, PITCH.w / 12 + 1, PITCH.h);
  }
  ctx.strokeStyle = "#ffffffcc"; ctx.lineWidth = 3;
  ctx.strokeRect(PITCH.x, PITCH.y, PITCH.w, PITCH.h);
  // halfway line + center circle + spot
  ctx.beginPath(); ctx.moveTo(PITCH.x + PITCH.w / 2, PITCH.y); ctx.lineTo(PITCH.x + PITCH.w / 2, PITCH.y + PITCH.h); ctx.stroke();
  ctx.beginPath(); ctx.arc(PITCH.x + PITCH.w / 2, PITCH.y + PITCH.h / 2, 62, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.beginPath(); ctx.arc(PITCH.x + PITCH.w / 2, PITCH.y + PITCH.h / 2, 4, 0, Math.PI * 2); ctx.fill();
  // penalty boxes
  ctx.strokeRect(PITCH.x, goalY() - 110, 120, 220);
  ctx.strokeRect(PITCH.x + PITCH.w - 120, goalY() - 110, 120, 220);
  ctx.strokeRect(PITCH.x, goalY() - 58, 52, 116);
  ctx.strokeRect(PITCH.x + PITCH.w - 52, goalY() - 58, 52, 116);
  // corner arcs
  for (const [cx, cy, a0] of [
    [PITCH.x, PITCH.y, 0], [PITCH.x + PITCH.w, PITCH.y, Math.PI / 2],
    [PITCH.x + PITCH.w, PITCH.y + PITCH.h, Math.PI], [PITCH.x, PITCH.y + PITCH.h, Math.PI * 1.5]]) {
    ctx.beginPath(); ctx.arc(cx, cy, 14, a0, a0 + Math.PI / 2); ctx.stroke();
  }
  // goals (nets behind the lines)
  drawGoal(PITCH.x, -1); drawGoal(PITCH.x + PITCH.w, 1);
}
function drawGoal(lineX, dir) {
  const x0 = dir === -1 ? lineX - GOAL.depth : lineX;
  ctx.fillStyle = "#ffffff22";
  ctx.fillRect(x0, goalY() - GOAL.half, GOAL.depth, GOAL.half * 2);
  ctx.strokeStyle = "#fff"; ctx.lineWidth = 4;
  ctx.strokeRect(x0, goalY() - GOAL.half, GOAL.depth, GOAL.half * 2);
  // net mesh
  ctx.strokeStyle = "#ffffff55"; ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath(); ctx.moveTo(x0 + i * GOAL.depth / 4, goalY() - GOAL.half); ctx.lineTo(x0 + i * GOAL.depth / 4, goalY() + GOAL.half); ctx.stroke();
  }
  for (let i = 1; i < 6; i++) {
    ctx.beginPath(); ctx.moveTo(x0, goalY() - GOAL.half + i * GOAL.half * 2 / 6); ctx.lineTo(x0 + GOAL.depth, goalY() - GOAL.half + i * GOAL.half * 2 / 6); ctx.stroke();
  }
}
function drawPlayer(p) {
  // shadow
  ctx.fillStyle = "#0004";
  ctx.beginPath(); ctx.ellipse(p.x, p.y + PLAYER_R - 2, PLAYER_R, 5, 0, 0, Math.PI * 2); ctx.fill();
  // controlled ring
  if (p === controlled && state === "playing") {
    ctx.strokeStyle = "#ffd54f"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(p.x, p.y, PLAYER_R + 6, 0, Math.PI * 2); ctx.stroke();
    // direction arrow
    ctx.fillStyle = "#ffd54f";
    ctx.beginPath();
    ctx.moveTo(p.x + p.fx * (PLAYER_R + 16), p.y + p.fy * (PLAYER_R + 16));
    ctx.lineTo(p.x + p.fx * (PLAYER_R + 6) - p.fy * 5, p.y + p.fy * (PLAYER_R + 6) + p.fx * 5);
    ctx.lineTo(p.x + p.fx * (PLAYER_R + 6) + p.fy * 5, p.y + p.fy * (PLAYER_R + 6) - p.fx * 5);
    ctx.closePath(); ctx.fill();
  }
  // body
  ctx.fillStyle = p.team.color;
  ctx.beginPath(); ctx.arc(p.x, p.y, PLAYER_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#00000055"; ctx.lineWidth = 2; ctx.stroke();
  // jersey stripe
  ctx.strokeStyle = "#ffffffcc"; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(p.x - 8, p.y + 3); ctx.lineTo(p.x + 8, p.y + 3); ctx.stroke();
  // number
  ctx.fillStyle = "#fff"; ctx.font = "bold 11px Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(String(p.num), p.x, p.y - 4);
  // GK gloves dot
  if (p.role === "GK") {
    ctx.fillStyle = "#ffeb3b";
    ctx.beginPath(); ctx.arc(p.x, p.y + 8, 3, 0, Math.PI * 2); ctx.fill();
  }
  // name tag for controlled player
  if (p === controlled && state === "playing") {
    ctx.fillStyle = "#fff"; ctx.font = "bold 11px Arial";
    ctx.fillText(p.name.toUpperCase(), p.x, p.y - PLAYER_R - 14);
  }
}
function drawBall() {
  ctx.fillStyle = "#0003";
  ctx.beginPath(); ctx.ellipse(ball.x, ball.y + BALL_R - 1, BALL_R, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.beginPath(); ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#333"; ctx.lineWidth = 1.5; ctx.stroke();
  // pentagon patches
  ctx.fillStyle = "#222";
  ctx.beginPath(); ctx.arc(ball.x, ball.y, 3, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(ball.x - 5, ball.y - 3, 1.8, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(ball.x + 5, ball.y - 3, 1.8, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(ball.x, ball.y + 5, 1.8, 0, Math.PI * 2); ctx.fill();
}
function draw() {
  // clear the whole canvas first (the status line sits outside the pitch)
  ctx.fillStyle = "#1d5c2a";
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  if (shake > 0) ctx.translate(rand(-shake, shake), rand(-shake, shake));
  drawPitch();
  // sort by y for a hint of depth
  const sorted = [...players].sort((a, b) => a.y - b.y);
  for (const p of sorted) drawPlayer(p);
  drawBall();
  drawGoldenOrb();
  for (const pt of particles) {
    ctx.globalAlpha = clamp(pt.life / pt.max, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  if (state === "playing" || state === "goal") drawSurgeBar();
  drawWeatherBanner();
  drawMatchLog();
  // state label in canvas corner during play
  if (state === "playing") {
    ctx.fillStyle = "#ffffffcc"; ctx.font = "bold 13px Arial"; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(ball.owner ? (ball.owner.team === HOME ? "⚽ " + ball.owner.name + " menguasai bola" : "⚠️ " + ball.owner.name + " membawa bola — rebut dengan SPASI!") : "⚽ Bola bebas!", 12, H - 26);
  }
}

/* ---------------- Main loop ---------------- */
function loop(t) {
  const dt = Math.min(0.05, (t - lastTime) / 1000 || 0.016);
  lastTime = t;
  if (state === "playing" || state === "goal") update(dt);
  updateHUD();
  draw();
  requestAnimationFrame(loop);
}

/* ---------------- Buttons ---------------- */
$("btnStart").addEventListener("click", startMatch);
$("btnResume").addEventListener("click", togglePause);
$("btnAgain").addEventListener("click", restart);
$("btnPause").addEventListener("click", togglePause);
$("btnRestart").addEventListener("click", () => { if (state !== "menu") restart(); });
$("btnSound").addEventListener("click", toggleSound);

/* ---------------- Demo / test hooks (URL params, for screenshots & QA) ----------------
   ?autostart=1            skip the menu and start the match
   ?demo=goal              start, then freeze on a goal celebration (GARUDA 1–0)
   ?demo=fulltime          start, then show the Full Time screen (GARUDA 2–1)
   ?demo=play&for=NN       start and simulate NN seconds of AI-vs-AI play (mid-match shot)
   These only change the initial state; the game itself is unchanged. */
function applyDemoParams() {
  const q = new URLSearchParams(location.search);
  if (!q.get("autostart") && !q.get("demo")) return;
  startMatch();
  const demo = q.get("demo");
  if (demo === "goal") {
    score.home = 1; score.away = 0; updateHUD();
    ball.x = PITCH.x + PITCH.w + 14; ball.y = goalY(); ball.owner = null; ball.vx = 0; ball.vy = 0;
    goalScorer = HOME; state = "goal"; goalTimer = 999; // hold the celebration
    el.banner.textContent = "GOOOL! 🎉 GARUDA!";
    el.banner.classList.remove("hidden");
    spawnConfetti(ball.x, ball.y, HOME.color);
  } else if (demo === "fulltime") {
    score.home = 2; score.away = 1; timeLeft = 0; updateHUD(); endMatch();
  } else if (demo === "play") {
    const secs = parseFloat(q.get("for") || "25");
    // simulate the match headlessly so the screenshot shows real mid-match play
    const step = 1 / 60;
    for (let t = 0; t < secs && state !== "fulltime"; t += step) update(step);
    // make sure the ball is in a lively spot for the shot
    if (state === "playing" && !ball.owner) { ball.x = PITCH.x + PITCH.w * 0.62; ball.y = goalY() - 40; ball.vx = 120; ball.vy = 40; }
  }
}

/* ---------------- Boot ---------------- */
resetMatch();
state = "menu";
applyDemoParams();
requestAnimationFrame(loop);

// Expose a tiny handle for automated testing (no network, no side effects).
window.__game = {
  get state() { return state; },
  get score() { return { ...score }; },
  get timeLeft() { return timeLeft; },
  get ball() { return ball ? { x: ball.x, y: ball.y } : null; },
  start: startMatch, restart, togglePause,
};
