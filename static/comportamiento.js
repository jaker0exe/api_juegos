const myCanvas = document.getElementById("myCanvas");
const myCtx = myCanvas.getContext("2d");
const rivalCanvas = document.getElementById("rivalCanvas");
const rivalCtx = rivalCanvas.getContext("2d");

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

function updateTimerUI(elapsed, duration) {
  const remaining = Math.max(0, duration - elapsed);
  const timerBox = document.querySelector(".timer-box");
  document.getElementById("timerText").textContent = formatTime(elapsed);
  document.getElementById("remainingText").textContent = `/ ${formatTime(duration)}`;
  timerBox.classList.toggle("urgent", remaining <= 15 && currentState?.status === "playing");
}

function drawHangman(ctx, canvas, errors) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const isRival = canvas.id === "rivalCanvas";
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
  try {
    const res = await fetch("/api/rooms", { method: "POST" });
    const data = await res.json();
    conectarSala(data.room_code);
  } catch {
    document.getElementById("lobbyMsg").textContent = "No se pudo crear la sala.";
  }
}

function unirseSala() {
  const code = document.getElementById("joinCode").value.trim().toUpperCase();
  if (!code) {
    document.getElementById("lobbyMsg").textContent = "Escribe un código de sala.";
    return;
  }
  conectarSala(code);
}

function conectarSala(code) {
  roomCode = code.toUpperCase();
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws/${roomCode}`);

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

function renderWordSlots(containerId, wordDisplay) {
  const wrap = document.getElementById(containerId);
  wrap.innerHTML = "";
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
}

function renderLastGuess(elId, lastGuess) {
  const el = document.getElementById(elId);
  el.classList.remove("ok", "bad");
  if (!lastGuess) {
    el.textContent = "";
    return;
  }
  if (lastGuess.correct) {
    el.textContent = `✔ Acertó la letra "${lastGuess.letter}"`;
    el.classList.add("ok");
  } else {
    el.textContent = `✘ Falló con la letra "${lastGuess.letter}"`;
    el.classList.add("bad");
  }
}

function renderKeyboard(state) {
  const kb = document.getElementById("keyboardPanel");
  kb.innerHTML = "";
  const target = state.target_board;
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
  document.getElementById("scoreP1").textContent = state.scores.p1 ?? 0;
  document.getElementById("scoreP2").textContent = state.scores.p2 ?? 0;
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
  const rivalBoard = state.my_authored_board;
  const twoPlayers = state.players.length >= 2;

  if (state.status === "setting_words") {
    banner.textContent = twoPlayers
      ? "Fase de palabras: ambos deben poner una palabra para iniciar"
      : "Esperando al jugador 2... (ya puedes escribir tu palabra)";
    setterPanel.classList.remove("hidden");
    const statusEl = document.getElementById("setterStatus");
    if (mine.has_word && rivalBoard.has_word) {
      statusEl.textContent = "¡Ambos listos! Iniciando...";
    } else if (mine.has_word) {
      statusEl.textContent = "✔ Tu palabra está guardada. Esperando a que tu rival escriba la suya...";
    } else if (rivalBoard.has_word) {
      statusEl.textContent = "Tu rival ya puso su palabra. ¡Ahora escribe la tuya!";
    } else {
      statusEl.textContent = "";
    }
    return;
  }

  duelBoards.classList.remove("hidden");

  drawHangman(myCtx, myCanvas, target.errors);
  drawHangman(rivalCtx, rivalCanvas, rivalBoard.errors);

  const rivalGuessedSet = new Set(rivalBoard.guessed_letters || []);
  const rivalProgressDisplay = (rivalBoard.secret_word || "").split("").map((ch) => {
    if (ch === " ") return " ";
    if (rivalGuessedSet.has(ch)) return ch;
    if (state.status === "finished") return ch; // Revela al final si no la completó
    return null;
  });

  renderWordSlots("myWordDisplay", target.word_display);
  renderWordSlots("rivalWordDisplay", rivalProgressDisplay);

  const myHint = document.getElementById("myHintDisplay");
  if (target.hint) {
    myHint.textContent = `Pista: ${target.hint}`;
    myHint.classList.remove("hidden");
  } else {
    myHint.classList.add("hidden");
  }

  document.getElementById("rivalSecretLabel").textContent =
    state.status === "finished"
      ? `Tu palabra era: ${mine.secret_word}`
      : `Tu palabra (${mine.word_length} letras) · Aciertos del rival: ${rivalGuessedSet.size}`;

  renderLastGuess("myLastGuess", target.last_guess);
  renderLastGuess("rivalLastGuess", rivalBoard.last_guess);

  const myBadge = document.getElementById("myBoardBadge");
  myBadge.className = "badge";
  if (target.finished) {
    myBadge.textContent = target.won ? "✔ Adivinaste" : "✘ Ahorcado";
    myBadge.classList.add(target.won ? "ok" : "bad");
  } else {
    myBadge.textContent = `${target.errors}/${target.max_errors} fallos`;
  }

  const rivalBadge = document.getElementById("rivalBoardBadge");
  rivalBadge.className = "badge";
  if (rivalBoard.finished) {
    rivalBadge.textContent = rivalBoard.won ? "✔ Acertó" : "✘ Se ahorcó";
    rivalBadge.classList.add(rivalBoard.won ? "ok" : "bad");
  } else {
    rivalBadge.textContent = `${rivalBoard.errors}/${rivalBoard.max_errors} fallos`;
  }

  if (state.status === "playing") {
    banner.textContent = target.finished
      ? "¡Terminaste tu palabra! Esperando a que termine tu rival..."
      : "¡Duelo en curso! Adivina la palabra de tu rival";
    keyboardPanel.classList.remove("hidden");
    renderKeyboard(state);
  } else if (state.status === "finished") {
    banner.textContent = "¡Ronda terminada!";
    resultPanel.classList.remove("hidden");
    const title = document.getElementById("resultTitle");
    const summary = document.getElementById("resultSummary");

    if (target.won && !rivalBoard.won) title.textContent = "🏆 ¡Ganaste el duelo!";
    else if (!target.won && rivalBoard.won) title.textContent = "😵 Ganó tu rival";
    else title.textContent = "🤝 ¡Empate!";

    summary.textContent =
      `Tiempo: ${formatTime(state.elapsed_seconds)} · ` +
      `Tú: ${target.won ? "Adivinaste" : "No lograste"} (${target.secret_word}) · ` +
      `Rival: ${rivalBoard.won ? "Adivinó" : "No logró"} (${mine.secret_word})`;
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

const params = new URLSearchParams(location.search);
const salaParam = params.get("sala");
if (salaParam) {
  document.getElementById("joinCode").value = salaParam.toUpperCase();
  conectarSala(salaParam.toUpperCase());
}