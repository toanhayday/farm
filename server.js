const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname)));

const FIELD_LIMIT = 44;
const players = new Map();
const wolfGame = {
  active: false,
  endsAt: 0,
  spawnIn: 0,
  nextWolfId: 1,
  wolves: [],
  scores: new Map()
};

function randomWolf() {
  const angle = Math.random() * Math.PI * 2;
  const distance = 34 + Math.random() * 10;
  return {
    id: `wolf-${wolfGame.nextWolfId++}`,
    x: Math.cos(angle) * distance,
    z: Math.sin(angle) * distance,
    targetX: (Math.random() * 2 - 1) * FIELD_LIMIT,
    targetZ: (Math.random() * 2 - 1) * FIELD_LIMIT,
    speed: 2.3 + Math.random() * 1.1,
    nextAttackAt: 0
  };
}

function wolfSnapshot() {
  return {
    active: wolfGame.active,
    timeLeft: Math.max(0, (wolfGame.endsAt - Date.now()) / 1000),
    wolves: wolfGame.wolves.map(({ id, x, z }) => ({ id, x, z })),
    scores: Object.fromEntries(wolfGame.scores),
    players: [...players.entries()].map(([id, player]) => ({
      id,
      x: player.x,
      z: player.z,
      health: player.health,
      alive: player.alive
    }))
  };
}

function broadcastWolfState() {
  io.emit('wolf-state', wolfSnapshot());
}

function startWolfGame() {
  if (!wolfGame.active) {
    wolfGame.active = true;
    wolfGame.endsAt = Date.now() + 300_000;
    wolfGame.spawnIn = 0.5;
    wolfGame.wolves = Array.from({ length: 4 }, randomWolf);
    wolfGame.scores = new Map([...players.keys()].map(id => [id, 0]));
    for (const [id, player] of players) {
      player.health = 100;
      player.alive = true;
      io.emit('player-health', { id, health: player.health, alive: true });
    }
  }
  broadcastWolfState();
}

function normalizedName(name) {
  return typeof name === 'string' ? name.trim().slice(0, 32) || 'HiệpSĩ' : 'HiệpSĩ';
}

io.on('connection', (socket) => {
  const player = { name: 'HiệpSĩ', x: 0, z: 0, dir: 1, moving: false, health: 100, alive: true };
  if (wolfGame.active) wolfGame.scores.set(socket.id, 0);
  players.set(socket.id, player);
  socket.emit('players', [...players.entries()]
    .filter(([id]) => id !== socket.id)
    .map(([id, state]) => ({ ...state, id })));
  socket.emit('wolf-state', wolfSnapshot());
  socket.broadcast.emit('state', { ...player, id: socket.id });

  socket.on('state', (data) => {
    if (!player.alive || !data || !Number.isFinite(data.x) || !Number.isFinite(data.z)) return;
    player.name = normalizedName(data.name);
    player.x = Math.max(-FIELD_LIMIT, Math.min(FIELD_LIMIT, data.x));
    player.z = Math.max(-FIELD_LIMIT, Math.min(FIELD_LIMIT, data.z));
    player.dir = data.dir === -1 ? -1 : 1;
    player.moving = Boolean(data.moving);
    socket.broadcast.emit('state', { ...player, id: socket.id });
  });

  socket.on('wolf-start', startWolfGame);

  socket.on('wolf-attack', (data) => {
    if (!wolfGame.active || !player.alive) return;
    if (data && Number.isFinite(data.x) && Number.isFinite(data.z)) {
      player.x = Math.max(-FIELD_LIMIT, Math.min(FIELD_LIMIT, data.x));
      player.z = Math.max(-FIELD_LIMIT, Math.min(FIELD_LIMIT, data.z));
    }
    const penalty = Number.isInteger(data && data.wrongHits)
      ? Math.max(0, Math.min(36, data.wrongHits))
      : 0;
    let killed = 0;
    wolfGame.wolves = wolfGame.wolves.filter((wolf) => {
      const hit = Math.hypot(wolf.x - player.x, wolf.z - player.z) < 3.4;
      if (hit) killed++;
      return !hit;
    });
    const score = Math.max(0, (wolfGame.scores.get(socket.id) || 0) + killed - penalty);
    wolfGame.scores.set(socket.id, score);
    io.emit('wolf-attack', { id: socket.id, x: player.x, z: player.z });
    socket.emit('wolf-attack-result', {
      killed,
      penalty,
      score
    });
    broadcastWolfState();
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
    wolfGame.scores.delete(socket.id);
    io.emit('player-left', socket.id);
    if (wolfGame.active) broadcastWolfState();
  });
});

setInterval(() => {
  if (!wolfGame.active) return;

  const dt = 0.1;
  if (Date.now() >= wolfGame.endsAt) {
    wolfGame.active = false;
    wolfGame.wolves = [];
    broadcastWolfState();
    return;
  }

  wolfGame.spawnIn -= dt;
  if (wolfGame.spawnIn <= 0 && wolfGame.wolves.length < 14) {
    wolfGame.wolves.push(randomWolf());
    wolfGame.spawnIn = 2.6 + Math.random() * 1.4;
  }

  for (const wolf of wolfGame.wolves) {
    let targetPlayer = null;
    let targetPlayerId = null;
    let playerDistance = 15;
    for (const [playerId, player] of players) {
      if (!player.alive) continue;
      const distance = Math.hypot(player.x - wolf.x, player.z - wolf.z);
      if (distance < playerDistance) {
        targetPlayer = player;
        targetPlayerId = playerId;
        playerDistance = distance;
      }
    }

    let dx = wolf.targetX - wolf.x;
    let dz = wolf.targetZ - wolf.z;
    if (targetPlayer) {
      dx = targetPlayer.x - wolf.x;
      dz = targetPlayer.z - wolf.z;
      const distance = Math.hypot(dx, dz) || 1;
      if (distance < 2.25 && Date.now() >= wolf.nextAttackAt) {
        targetPlayer.health = Math.max(0, targetPlayer.health - 20);
        targetPlayer.alive = targetPlayer.health > 0;
        wolf.nextAttackAt = Date.now() + 900;
        io.emit('player-health', {
          id: targetPlayerId,
          health: targetPlayer.health,
          alive: targetPlayer.alive,
          damage: 20,
          attacker: wolf.id
        });
      }
      if (distance > 2.1) {
        wolf.x += (dx / distance) * wolf.speed * 1.35 * dt;
        wolf.z += (dz / distance) * wolf.speed * 1.35 * dt;
      }
      continue;
    }

    const distance = Math.hypot(dx, dz);
    if (distance < 1) {
      wolf.targetX = (Math.random() * 2 - 1) * FIELD_LIMIT;
      wolf.targetZ = (Math.random() * 2 - 1) * FIELD_LIMIT;
      continue;
    }
    wolf.x += (dx / distance) * wolf.speed * dt;
    wolf.z += (dz / distance) * wolf.speed * dt;
  }
  broadcastWolfState();
}, 100);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server NOSTRA Meadow đang chạy tại cổng ${PORT}`);
});
