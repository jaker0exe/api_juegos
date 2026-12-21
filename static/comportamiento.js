const canvas = document.getElementById("hangmanCanvas");
const ctx = canvas.getContext("2d");

const ALPHABET = "ABCDEFGHIJKLMNÑOPQRSTUVWXYZ".split("");
let ws = null;
let pingTimer = null;
let roomCode = "";
let currentState = null;

function drawHangman(errors) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#1b3168";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Base de la horca (estilo rectángulo simple como la imagen)
  ctx.strokeRect(42, 184, 78, 16);
  // Poste vertical
  ctx.beginPath();
  ctx.moveTo(81, 184);
  ctx.lineTo(81, 24);
  ctx.lineTo(156, 24);
  ctx.lineTo(156, 48);
  ctx.stroke();

  // 1: Cabeza
  if (errors >= 1) {
    ctx.beginPath();
    ctx.arc(156, 66, 18, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 2: Cuerpo
  if (errors >= 2) {
    ctx.beginPath();
    ctx.moveTo(156, 84);
    ctx.lineTo(156, 134);
    ctx.stroke();
  }
  // 3: Brazo izquierdo
  if (errors >= 3) {
    ctx.beginPath();
    ctx.moveTo(156, 94);
    ctx.lineTo(136, 120);
    ctx.stroke();
  }
  // 4: Brazo derecho
  if (errors >= 4) {
    ctx.beginPath();
    ctx.moveTo(156, 94);
    ctx.lineTo(176, 120);
    ctx.stroke();
  }
  // 5: Pierna izquierda
  if (errors >= 5) {
    ctx.beginPath();
    ctx.moveTo(156, 134);
    ctx.lineTo(138, 174);
    ctx.stroke();
  }
  // 6: Pierna derecha
  if (errors >= 6) {
    ctx.beginPath();
    ctx.moveTo(156, 134);
    ctx.lineTo(174, 174);
    ctx.stroke();
  }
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
    if (msg.type === "state") {
      currentState = msg;
      renderState(msg);
    }
  };

  ws.onclose = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  };
}

function salirSala() {
  if (ws) {
    ws.close();
    ws = null;
  }
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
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

function nuevaRonda(swap) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "new_round", swap }));
  }
}

function renderWordSlots(wordDisplay) {
  const wrap = document.getElementById("wordDisplay");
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

function renderKeyboard(state) {
  const kb = document.getElementById("keyboardPanel");
  kb.innerHTML = "";
  const guessedSet = new Set(state.guessed_letters);
  const wrongSet = new Set(state.wrong_letters);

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
    } else if (state.status !== "playing" || state.role !== "guesser") {
      btn.disabled = true;
    }

    btn.onclick = () => enviarLetra(letter);
    kb.appendChild(btn);
  });
}

function renderState(state) {
  document.getElementById("scoreP1").textContent = state.scores.p1 ?? 0;
  document.getElementById("scoreP2").textContent = state.scores.p2 ?? 0;

  drawHangman(state.errors);
  renderWordSlots(state.word_display);

  const banner = document.getElementById("statusBanner");
  const hintEl = document.getElementById("hintDisplay");
  const setterPanel = document.getElementById("setterPanel");
  const waitingPanel = document.getElementById("waitingPanel");
  const waitingText = document.getElementById("waitingText");
  const keyboardPanel = document.getElementById("keyboardPanel");
  const resultPanel = document.getElementById("resultPanel");

  setterPanel.classList.add("hidden");
  waitingPanel.classList.add("hidden");
  keyboardPanel.classList.add("hidden");
  resultPanel.classList.add("hidden");

  if (state.hint && state.status !== "waiting_word") {
    hintEl.textContent = `Pista: ${state.hint}`;
    hintEl.classList.remove("hidden");
  } else {
    hintEl.classList.add("hidden");
  }

  const twoPlayers = state.players.length >= 2;

  if (state.status === "waiting_word") {
    if (state.role === "setter") {
      banner.textContent = twoPlayers
        ? "Tu turno: escribe una palabra para tu compañero"
        : "Esperando al jugador 2... (ya puedes escribir la palabra)";
      setterPanel.classList.remove("hidden");
    } else {
      banner.textContent = "Turno de tu compañero";
      waitingText.textContent = "Tu compañero está escribiendo la palabra secreta...";
      waitingPanel.classList.remove("hidden");
    }
  } else if (state.status === "playing") {
    if (state.role === "guesser") {
      banner.textContent = `¡Adivina la palabra! Te quedan ${state.max_errors - state.errors} intentos`;
      keyboardPanel.classList.remove("hidden");
      renderKeyboard(state);
    } else {
      banner.textContent = `Tu compañero está adivinando (${state.errors}/${state.max_errors} errores)`;
      waitingText.textContent = `Palabra secreta: ${state.secret_word}`;
      waitingPanel.classList.remove("hidden");
    }
  } else if (state.status === "won" || state.status === "lost") {
    const title = document.getElementById("resultTitle");
    const wordInfo = document.getElementById("resultWord");

    if (state.status === "won") {
      banner.textContent = "¡Palabra adivinada!";
      title.textContent = state.role === "guesser" ? "🎉 ¡Ganaste!" : "Tu compañero adivinó la palabra";
    } else {
      banner.textContent = "¡Ahorcado!";
      title.textContent = state.role === "setter" ? "🎉 ¡Ganaste la ronda!" : "😵 Se acabaron los intentos";
    }
    wordInfo.textContent = `La palabra era: ${state.secret_word}`;
    resultPanel.classList.remove("hidden");
  }
}

// Soporte para teclado físico al adivinar
window.addEventListener("keydown", (e) => {
  if (!currentState || currentState.status !== "playing" || currentState.role !== "guesser") return;
  const key = e.key.toUpperCase();
  if (ALPHABET.includes(key)) {
    enviarLetra(key);
  }
});

// Entrar directo si el enlace trae ?sala=CODIGO
const params = new URLSearchParams(location.search);
const salaParam = params.get("sala");
if (salaParam) {
  document.getElementById("joinCode").value = salaParam.toUpperCase();
  conectarSala(salaParam.toUpperCase());
}