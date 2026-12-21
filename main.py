import asyncio
import json
import random
import re
import time
from pathlib import Path
from typing import Dict, List, Optional, Set
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
STATIC_DIR.mkdir(exist_ok=True)

app = FastAPI(
    title="El Ahorcado Online - Duelo Simultáneo",
    description="Duelo simultáneo de El Ahorcado en tiempo real con FastAPI y WebSockets.",
    version="2.0.0",
)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

MAX_ERRORS = 6
ROUND_SECONDS = 90


class PlayerBoard:
    """Representa la palabra que 'owner' puso para que la adivine el otro jugador."""
    def __init__(self, owner: str):
        self.owner = owner
        self.secret_word: str = ""
        self.hint: str = ""
        self.guessed_letters: Set[str] = set()
        self.wrong_letters: List[str] = []
        self.last_guess: Optional[dict] = None  # {"letter": "A", "correct": True}
        self.finished: bool = False
        self.won: bool = False

    def masked_word(self, reveal_all: bool = False) -> List[Optional[str]]:
        result = []
        for ch in self.secret_word:
            if ch == " " or ch in self.guessed_letters or reveal_all:
                result.append(ch)
            else:
                result.append(None)
        return result


class GameRoom:
    def __init__(self, code: str):
        self.code = code
        self.connections: Dict[str, WebSocket] = {}  # {"p1": ws, "p2": ws}
        self.boards: Dict[str, PlayerBoard] = {
            "p1": PlayerBoard("p1"),
            "p2": PlayerBoard("p2"),
        }
        self.status: str = "setting_words"  # setting_words | playing | finished
        self.scores: Dict[str, int] = {"p1": 0, "p2": 0}
        self.started_at: Optional[float] = None
        self.elapsed_seconds: int = 0
        self.round_duration: int = ROUND_SECONDS
        self.timer_task: Optional[asyncio.Task] = None

    def available_player_id(self) -> Optional[str]:
        if "p1" not in self.connections:
            return "p1"
        if "p2" not in self.connections:
            return "p2"
        return None

    def current_elapsed(self) -> int:
        if self.status == "playing" and self.started_at is not None:
            return min(self.round_duration, int(time.monotonic() - self.started_at))
        return self.elapsed_seconds

    def _serialize_board(self, owner: str, viewer: str, reveal_secret: bool) -> dict:
        b = self.boards[owner]
        has_word = bool(b.secret_word)
        return {
            "owner": owner,
            "has_word": has_word,
            "word_display": b.masked_word(reveal_all=reveal_secret) if has_word else [],
            "word_length": len(b.secret_word),
            "secret_word": b.secret_word if (owner == viewer or reveal_secret) else "",
            "hint": b.hint,
            "guessed_letters": sorted(list(b.guessed_letters)),
            "wrong_letters": b.wrong_letters,
            "errors": len(b.wrong_letters),
            "max_errors": MAX_ERRORS,
            "last_guess": b.last_guess,
            "finished": b.finished,
            "won": b.won,
        }

    def build_state_for(self, player_id: str) -> dict:
        opponent = "p2" if player_id == "p1" else "p1"
        reveal_all = self.status == "finished"
        return {
            "type": "state",
            "room_code": self.code,
            "player_id": player_id,
            "opponent_id": opponent,
            "players": list(self.connections.keys()),
            "status": self.status,
            "elapsed_seconds": self.current_elapsed(),
            "round_duration": self.round_duration,
            "scores": self.scores,
            "my_authored_board": self._serialize_board(player_id, player_id, reveal_secret=True),
            "target_board": self._serialize_board(opponent, player_id, reveal_secret=reveal_all),
            "opponent_authored_board": self._serialize_board(opponent, player_id, reveal_secret=reveal_all),
            "my_guess_board": self._serialize_board(opponent, player_id, reveal_secret=reveal_all),
        }

    async def broadcast_state(self):
        for pid, ws in list(self.connections.items()):
            try:
                await ws.send_text(json.dumps(self.build_state_for(pid)))
            except Exception:
                pass

    async def broadcast_tick(self):
        elapsed = self.current_elapsed()
        remaining = max(0, self.round_duration - elapsed)
        payload = json.dumps({
            "type": "tick",
            "elapsed_seconds": elapsed,
            "remaining_seconds": remaining,
        })
        for ws in list(self.connections.values()):
            try:
                await ws.send_text(payload)
            except Exception:
                pass

    def start_timer(self):
        self.stop_timer()
        self.started_at = time.monotonic()
        self.elapsed_seconds = 0
        self.timer_task = asyncio.create_task(self._run_timer())

    def stop_timer(self):
        if self.timer_task and not self.timer_task.done():
            self.timer_task.cancel()
        self.timer_task = None

    async def _run_timer(self):
        try:
            while self.status == "playing":
                await asyncio.sleep(1)
                if self.status != "playing":
                    break
                elapsed = self.current_elapsed()
                self.elapsed_seconds = elapsed
                await self.broadcast_tick()
                if elapsed >= self.round_duration:
                    self._finish_by_timeout()
                    await self.broadcast_state()
                    break
        except asyncio.CancelledError:
            pass

    def _finish_by_timeout(self):
        self.status = "finished"
        self.elapsed_seconds = self.round_duration
        for pid in ("p1", "p2"):
            b = self.boards[pid]
            if not b.finished:
                b.finished = True
                b.won = False

    def _check_round_finished(self):
        p1_b = self.boards["p1"]
        p2_b = self.boards["p2"]
        if p1_b.finished and p2_b.finished and self.status == "playing":
            self.status = "finished"
            self.elapsed_seconds = self.current_elapsed()
            self.stop_timer()
            # Puntaje: +1 por cada palabra que lograste adivinar del rival
            if p2_b.won:
                self.scores["p1"] += 1
            if p1_b.won:
                self.scores["p2"] += 1

    def reset_round(self):
        self.stop_timer()
        self.boards = {
            "p1": PlayerBoard("p1"),
            "p2": PlayerBoard("p2"),
        }
        self.status = "setting_words"
        self.started_at = None
        self.elapsed_seconds = 0


rooms: Dict[str, GameRoom] = {}


def _generate_room_code(length: int = 5) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(50):
        code = "".join(random.choices(alphabet, k=length))
        if code not in rooms:
            return code
    return "".join(random.choices(alphabet, k=length + 2))


def _normalize_text(text: str) -> str:
    text = text.strip().upper()
    replacements = {"Á": "A", "É": "E", "Í": "I", "Ó": "O", "Ú": "U", "Ü": "U"}
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    text = re.sub(r"[^A-ZÑ ]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


@app.get("/", include_in_schema=False)
def serve_game():
    estructura_file = STATIC_DIR / "estructura.html"
    if not estructura_file.exists():
        raise HTTPException(status_code=404, detail="Falta static/estructura.html")
    return FileResponse(estructura_file)


@app.get("/health")
def health_check():
    return {"status": "ok", "active_rooms": len(rooms)}


@app.post("/api/rooms")
def create_room():
    code = _generate_room_code()
    rooms[code] = GameRoom(code)
    return {"room_code": code}


@app.websocket("/ws/{room_code}")
async def websocket_endpoint(websocket: WebSocket, room_code: str):
    code = room_code.strip().upper()
    room = rooms.get(code)
    if room is None:
        room = GameRoom(code)
        rooms[code] = room

    pid = room.available_player_id()
    if pid is None:
        await websocket.accept()
        await websocket.send_text(json.dumps({
            "type": "error",
            "message": "La sala ya está llena (máximo 2 jugadores)."
        }))
        await websocket.close(code=4000)
        return

    await websocket.accept()
    room.connections[pid] = websocket
    await room.broadcast_state()

    try:
        while True:
            raw = await websocket.receive_text()
            data = json.loads(raw)
            msg_type = data.get("type")

            if msg_type == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))

            elif msg_type == "set_word":
                if room.status != "setting_words":
                    continue
                word = _normalize_text(str(data.get("word", "")))
                hint = str(data.get("hint", "")).strip()[:80]
                if len(word.replace(" ", "")) < 2 or len(word) > 20:
                    await websocket.send_text(json.dumps({
                        "type": "notice",
                        "message": "La palabra debe tener entre 2 y 20 letras."
                    }))
                    continue

                board = room.boards[pid]
                board.secret_word = word
                board.hint = hint
                board.guessed_letters.clear()
                board.wrong_letters.clear()
                board.last_guess = None
                board.finished = False
                board.won = False

                # Cuando ambos enviaron su palabra, arranca el duelo simultáneo + cronómetro
                if room.boards["p1"].secret_word and room.boards["p2"].secret_word:
                    room.status = "playing"
                    room.start_timer()

                await room.broadcast_state()

            elif msg_type == "guess":
                if room.status != "playing":
                    continue
                letter = _normalize_text(str(data.get("letter", "")))
                if len(letter) != 1 or letter == " ":
                    continue

                opponent = "p2" if pid == "p1" else "p1"
                target = room.boards[opponent]
                if target.finished or not target.secret_word:
                    continue
                if letter in target.guessed_letters or letter in target.wrong_letters:
                    continue

                if letter in target.secret_word:
                    target.guessed_letters.add(letter)
                    target.last_guess = {"letter": letter, "correct": True}
                    all_found = all(
                        ch == " " or ch in target.guessed_letters
                        for ch in target.secret_word
                    )
                    if all_found:
                        target.finished = True
                        target.won = True
                else:
                    target.wrong_letters.append(letter)
                    target.last_guess = {"letter": letter, "correct": False}
                    if len(target.wrong_letters) >= MAX_ERRORS:
                        target.finished = True
                        target.won = False

                room._check_round_finished()
                await room.broadcast_state()

            elif msg_type == "new_round":
                room.reset_round()
                await room.broadcast_state()

    except WebSocketDisconnect:
        pass
    finally:
        if room.connections.get(pid) is websocket:
            del room.connections[pid]
        if not room.connections:
            room.stop_timer()
            rooms.pop(code, None)
        else:
            await room.broadcast_state()