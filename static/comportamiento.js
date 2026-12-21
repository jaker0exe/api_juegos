const ALPHABET = "ABCDEFGHIJKLMNÑOPQRSTUVWXYZ".split("");
let ws = null;
let pingTimer = null;
let roomCode = "";
let currentState = null;

function formatTime(totalSeconds) {
  const s = Math.max(0, Number(totalSeconds) || 0);
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function getUsername() {
  const input = document.getElementById("usernameInput");
  const raw = (input?.value || "").trim().slice(0, 16);
  if (raw) {
    localStorage.setItem("ahorcado_username", raw);
    return raw;
  }
  return localStorage.getItem("ahorcado_username") || "";
}

function labelForPlayer(state, pid) {
  if (!pid) return "";
  return state?.usernames?.[pid] || pid;
}

function updateTimerUI(elapsed, duration) {
  const remaining = Math.max(0, duration - elapsed);
  const timerBox = document.querySelector(".timer-box");
  document.getElementById("timerText").textContent = formatTime(elapsed);
  document.getElementById("remainingText").textContent = `/ ${formatTime(duration)}`;
  timerBox.classList.toggle("urgent", remaining <= 15 && currentState?.status === "playing");
}

function drawHangman(canvas, errors, isRival = false) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const color = isRival ? "#ff2bd6" : "#00f5ff";

  ctx.save();
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.strokeRect(36, 162, 68, 14);
  ctx.beginPath();
  ctx.moveTo(70, 162);
  ctx.lineTo(70, 20);
  ctx.lineTo(142, 20);
  ctx.lineTo(142, 42);
  ctx.stroke();

  if (errors >= 1) { ctx.beginPath(); ctx.arc(142, 58, 16, 0, Math.PI * 2); ctx.stroke(); }
  if (errors >= 2) { ctx.beginPath(); ctx.moveTo(142, 74); ctx.lineTo(142, 118); ctx.stroke(); }
  if (errors >= 3) { ctx.beginPath(); ctx.moveTo(142, 84); ctx.lineTo(123, 106); ctx.stroke(); }
  if (errors >= 4) { ctx.beginPath(); ctx.moveTo(142, 84); ctx.lineTo(161, 106); ctx.stroke(); }
  if (errors >= 5) { ctx.beginPath(); ctx.moveTo(142, 118); ctx.lineTo(125, 154); ctx.stroke(); }
  if (errors >= 6) { ctx.beginPath(); ctx.moveTo(142, 118); ctx.lineTo(159, 154); ctx.stroke(); }

  ctx.restore();
}

async function crearSala() {
  document.getElementById("lobbyMsg").textContent = "";
  const username = getUsername();
  if (!username) {
    document.getElementById("lobbyMsg").textContent = "Escribe tu nombre de usuario antes de crear la sala.";
    return;
  }
  try {
    const res = await fetch("/api/rooms", { method: "POST" });
    const data = await res.json();
    conectarSala(data.room_code, username);
  } catch {
    document.getElementById("lobbyMsg").textContent = "No se pudo crear la sala.";
  }
}

function unirseSala() {
  const code = document.getElementById("joinCode").value.trim().toUpperCase();
  const username = getUsername();
  if (!username) {
    document.getElementById("lobbyMsg").textContent = "Escribe tu nombre de usuario antes de unirte.";
    return;
  }
  if (!code) {
    document.getElementById("lobbyMsg").textContent = "Escribe un código de sala.";
    return;
  }
  conectarSala(code, username);
}

function conectarSala(code, username = getUsername()) {
  roomCode = code.toUpperCase();
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const query = username ? `?username=${encodeURIComponent(username)}` : "";
  ws = new WebSocket(`${proto}//${location.host}/ws/${roomCode}${query}`);

  ws.onopen = () => {
    document.getElementById("lobbyView").classList.add("hidden");
    document.getElementById("gameView").classList.remove("hidden");
    document.getElementById("roomCodeText").textContent = roomCode;
    pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
      }
    }, 20000);
  };

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "error") {
      document.getElementById("lobbyMsg").textContent = msg.message;
      salirSala();
      return;
    }
    if (msg.type === "notice") {
      document.getElementById("setterMsg").textContent = msg.message;
      return;
    }
    if (msg.type === "tick") {
      updateTimerUI(msg.elapsed_seconds, msg.remaining_seconds + msg.elapsed_seconds);
      return;
    }
    if (msg.type === "state") {
      currentState = msg;
      renderState(msg);
    }
  };

  ws.onclose = () => {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
  };
}

function salirSala() {
  if (ws) { ws.close(); ws = null; }
  if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
  document.getElementById("gameView").classList.add("hidden");
  document.getElementById("lobbyView").classList.remove("hidden");
}

function copiarEnlace() {
  const url = `${location.origin}/?sala=${roomCode}`;
  navigator.clipboard.writeText(url).then(() => {
    const btn = document.getElementById("copyBtn");
    btn.textContent = "¡Copiado!";
    setTimeout(() => { btn.textContent = "Copiar enlace"; }, 1800);
  });
}

function enviarPalabra() {
  const word = document.getElementById("secretWordInput").value.trim();
  const hint = document.getElementById("hintInput").value.trim();
  document.getElementById("setterMsg").textContent = "";
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "set_word", word, hint }));
    document.getElementById("secretWordInput").value = "";
    document.getElementById("hintInput").value = "";
  }
}

function enviarLetra(letter) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "guess", letter }));
  }
}

function nuevaRonda() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "new_round" }));
  }
}

function createWordSlotsElement(wordDisplay) {
  const wrap = document.createElement("div");
  wrap.className = "word-display compact";
  wordDisplay.forEach((ch) => {
    const div = document.createElement("div");
    if (ch === " ") {
      div.className = "letter-slot space";
    } else {
      div.className = "letter-slot";
      div.textContent = ch ? ch : "";
    }
    wrap.appendChild(div);
  });
  return wrap;
}

function createBoardCard({ title, badgeText, badgeClass, board, isRival, labelText }) {
  const card = document.createElement("article");
  card.className = `panel board-card${isRival ? " rival-card" : ""}`;

  const header = document.createElement("div");
  header.className = "board-header";
  const h3 = document.createElement("h3");
  h3.textContent = title;
  const badge = document.createElement("span");
  badge.className = `badge ${badgeClass}`;
  badge.textContent = badgeText;
  header.append(h3, badge);

  const canvas = document.createElement("canvas");
  canvas.width = 220;
  canvas.height = 190;
  drawHangman(canvas, board.errors, isRival);

  const wordSlots = createWordSlotsElement(board.word_display);

  const label = document.createElement("p");
  label.className = "hint-display";
  label.textContent = labelText || "";
  if (!labelText) label.classList.add("hidden");

  const last = document.createElement("p");
  last.className = "last-guess";
  if (board.last_guess) {
    if (board.last_guess.correct) {
      last.textContent = `✔ Acertó la letra "${board.last_guess.letter}"`;
      last.classList.add("ok");
    } else {
      last.textContent = `✘ Falló con la letra "${board.last_guess.letter}"`;
      last.classList.add("bad");
    }
  }

  card.append(header, canvas, wordSlots, label, last);
  return card;
}

function renderScores(state) {
  const box = document.getElementById("scoreBox");
  box.innerHTML = "";
  state.players.forEach((pid, idx) => {
    if (idx > 0) {
      const sep = document.createElement("span");
      sep.textContent = "|";
      box.appendChild(sep);
    }
    const item = document.createElement("span");
    const isMe = pid === state.player_id;
    const name = labelForPlayer(state, pid);
    item.innerHTML = `${name}${isMe ? " (Tú)" : ""}: <strong>${state.scores[pid] ?? 0}</strong>`;
    box.appendChild(item);
  });
}

function renderKeyboard(state) {
  const kb = document.getElementById("keyboardPanel");
  kb.innerHTML = "";
  const target = state.target_board;
  if (!target) return;

  const guessedSet = new Set(target.guessed_letters);
  const wrongSet = new Set(target.wrong_letters);
  const canGuess = state.status === "playing" && !target.finished;

  ALPHABET.forEach((letter) => {
    const btn = document.createElement("button");
    btn.className = "key-btn";
    btn.textContent = letter;

    if (guessedSet.has(letter)) {
      btn.classList.add("correct");
      btn.disabled = true;
    } else if (wrongSet.has(letter)) {
      btn.classList.add("wrong");
      btn.disabled = true;
    } else if (!canGuess) {
      btn.disabled = true;
    }

    btn.onclick = () => enviarLetra(letter);
    kb.appendChild(btn);
  });
}

function renderState(state) {
  renderScores(state);
  updateTimerUI(state.elapsed_seconds, state.round_duration);

  const banner = document.getElementById("statusBanner");
  const setterPanel = document.getElementById("setterPanel");
  const duelBoards = document.getElementById("duelBoards");
  const keyboardPanel = document.getElementById("keyboardPanel");
  const resultPanel = document.getElementById("resultPanel");

  setterPanel.classList.add("hidden");
  duelBoards.classList.add("hidden");
  keyboardPanel.classList.add("hidden");
  resultPanel.classList.add("hidden");

  const mine = state.my_authored_board;
  const target = state.target_board;
  const totalPlayers = state.players.length;
  const myName = labelForPlayer(state, state.player_id);

  if (state.status === "setting_words") {
    banner.textContent =
      totalPlayers >= 2
        ? `Fase de palabras (${state.ready_count}/${totalPlayers} listos) · Tiempo total: ${formatTime(state.round_duration)}`
        : "Esperando más jugadores... (ya puedes escribir tu palabra)";
    setterPanel.classList.remove("hidden");
    const statusEl = document.getElementById("setterStatus");
    if (mine.has_word) {
      statusEl.textContent = `✔ ${myName}, tu palabra está guardada. Esperando a los demás (${state.ready_count}/${totalPlayers})...`;
    } else {
      statusEl.textContent = `${myName}, escribe tu palabra secreta. (${totalPlayers} conectado${totalPlayers === 1 ? "" : "s"})`;
    }
    return;
  }

  duelBoards.classList.remove("hidden");
  duelBoards.innerHTML = "";

  if (target) {
    const targetOwnerName = labelForPlayer(state, target.owner);
    const myBadgeText = target.finished
      ? (target.won ? "✔ Adivinaste" : "✘ Ahorcado")
      : `${target.errors}/${target.max_errors} fallos`;
    const myBadgeClass = target.finished ? (target.won ? "ok" : "bad") : "";
    const myCard = createBoardCard({
      title: `Tu intento (palabra de ${targetOwnerName})`,
      badgeText: myBadgeText,
      badgeClass: myBadgeClass,
      board: target,
      isRival: false,
      labelText: target.hint ? `Pista: ${target.hint}` : "",
    });
    duelBoards.appendChild(myCard);
  }

  state.other_boards.forEach((b) => {
    const isMyWord = b.owner === state.player_id;
    const ownerName = labelForPlayer(state, b.owner);
    const guesserName = labelForPlayer(state, b.guesser);
    const badgeText = b.finished
      ? (b.won ? "✔ Acertó" : "✘ Se ahorcó")
      : `${b.errors}/${b.max_errors} fallos`;
    const badgeClass = b.finished ? (b.won ? "ok" : "bad") : "";
    const labelText = isMyWord
      ? (state.status === "finished"
          ? `Tu palabra era: ${b.secret_word}`
          : `Tu palabra (${b.word_length} letras) · Adivina ${guesserName}`)
      : (state.status === "finished"
          ? `Palabra de ${ownerName}: ${b.secret_word}`
          : `Palabra de ${ownerName} · Adivina ${guesserName}`);

    const card = createBoardCard({
      title: isMyWord ? `${guesserName} (tu palabra)` : `${guesserName} (palabra de ${ownerName})`,
      badgeText,
      badgeClass,
      board: b,
      isRival: true,
      labelText,
    });
    duelBoards.appendChild(card);
  });

  if (state.status === "playing") {
    const targetOwnerName = labelForPlayer(state, target?.owner);
    banner.textContent = target?.finished
      ? "¡Terminaste tu palabra! Esperando a que terminen los demás..."
      : `¡En curso! ${myName}, adivina la palabra de ${targetOwnerName}`;
    keyboardPanel.classList.remove("hidden");
    renderKeyboard(state);
  } else if (state.status === "finished") {
    banner.textContent = "¡Ronda terminada!";
    resultPanel.classList.remove("hidden");
    const allBoards = [...state.other_boards, ...(target ? [target] : [])];
    const winners = state.players.filter((pid) => {
      const idx = state.players.indexOf(pid);
      const owner = state.players[(idx + 1) % state.players.length];
      return allBoards.find((b) => b && b.owner === owner)?.won;
    });
    const winnerNames = winners.map((pid) => labelForPlayer(state, pid));
    document.getElementById("resultTitle").textContent =
      winnerNames.length > 0 ? `🏆 Adivinaron: ${winnerNames.join(", ")}` : "😵 Nadie completó su palabra";
    document.getElementById("resultSummary").textContent =
      `Tiempo total: ${formatTime(state.elapsed_seconds)} / ${formatTime(state.round_duration)}`;
  }
}

window.addEventListener("keydown", (e) => {
  if (!currentState || currentState.status !== "playing") return;
  if (document.activeElement && document.activeElement.tagName === "INPUT") return;
  const key = e.key.toUpperCase();
  if (ALPHABET.includes(key)) {
    enviarLetra(key);
  }
});

const savedUsername = localStorage.getItem("ahorcado_username");
if (savedUsername) {
  document.getElementById("usernameInput").value = savedUsername;
}

const params = new URLSearchParams(location.search);
const salaParam = params.get("sala");
if (salaParam) {
  document.getElementById("joinCode").value = salaParam.toUpperCase();
  if (savedUsername) {
    conectarSala(salaParam.toUpperCase(), savedUsername);
  }
}