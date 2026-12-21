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
    title="El Ahorcado Online - Multijugador",
    description="Juego de El Ahorcado para N jugadores en tiempo real con FastAPI y WebSockets.",
    version="3.2.0",
)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

MAX_ERRORS = 6
SECONDS_PER_PLAYER = 90  # 1:30 por cada jugador conectado


class PlayerBoard:
    """Representa la palabra que 'owner' puso para que la adivine otro jugador."""
    def __init__(self, owner: str):
        self.owner = owner
        self.secret_word: str = ""
        self.hint: str = ""
        self.guessed_letters: Set[str] = set()
        self.wrong_letters: List[str] = []
        self.last_guess: Optional[dict] = None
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
        self.connections: Dict[str, WebSocket] = {}
        self.player_order: List[str] = []
        self.next_player_num: int = 1
        self.usernames: Dict[str, str] = {}
        self.boards: Dict[str, PlayerBoard] = {}
        # assignments[guesser] = owner (palabra de 'owner' asignada a 'guesser')
        self.assignments: Dict[str, str] = {}
        self.status: str = "setting_words"  # setting_words | playing | finished
        self.scores: Dict[str, int] = {}
        self.started_at: Optional[float] = None
        self.elapsed_seconds: int = 0
        self.round_duration: int = SECONDS_PER_PLAYER
        self.timer_task: Optional[asyncio.Task] = None

    def add_player(self, ws: WebSocket, username: str = "") -> str:
        pid = f"J{self.next_player_num}"
        self.next_player_num += 1
        self.connections[pid] = ws
        self.player_order.append(pid)
        self.boards[pid] = PlayerBoard(pid)
        self.scores[pid] = 0

        clean_name = re.sub(r"\s+", " ", (username or "").strip())[:16]
        existing_lower = {u.lower() for u in self.usernames.values()}
        if not clean_name or clean_name.lower() in existing_lower:
            clean_name = pid
        self.usernames[pid] = clean_name

        self._recalculate_duration()
        return pid

    def remove_player(self, pid: str):
        self.connections.pop(pid, None)
        if pid in self.player_order:
            self.player_order.remove(pid)
        self.boards.pop(pid, None)
        self.usernames.pop(pid, None)
        self.assignments.clear()
        self._recalculate_duration()

    def _recalculate_duration(self):
        if self.status == "setting_words":
            count = max(1, len(self.player_order))
            self.round_duration = SECONDS_PER_PLAYER * count

    def _generate_random_assignments(self) -> Dict[str, str]:
        """Asigna aleatoriamente a cada jugador la palabra de otro jugador (sin autoasignación)."""
        players = list(self.player_order)
        n = len(players)
        if n < 2:
            return {}

        owners = players[:]
        for _ in range(200):
            random.shuffle(owners)
            if all(guessers != owners[i] for i, guessers in enumerate(players)):
                return {players[i]: owners[i] for i in range(n)}

        # Respaldo determinista si el rechazo aleatorio no acertó en 200 intentos
        return {players[i]: players[(i + 1) % n] for i in range(n)}

    def get_target_owner(self, pid: str) -> Optional[str]:
        """Devuelve el dueño de la palabra que le toca adivinar a 'pid'."""
        return self.assignments.get(pid)

    def get_guesser_of(self, owner: str) -> Optional[str]:
        """Devuelve quién está asignado para adivinar la palabra de 'owner'."""
        for guesser, assigned_owner in self.assignments.items():
            if assigned_owner == owner:
                return guesser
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
            "guesser": self.get_guesser_of(owner),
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
        target_owner = self.get_target_owner(player_id)
        reveal_all = self.status == "finished"

        other_boards = []
        for pid in self.player_order:
            if pid != target_owner:
                other_boards.append(
                    self._serialize_board(
                        pid,
                        player_id,
                        reveal_secret=(pid == player_id or reveal_all),
                    )
                )

        return {
            "type": "state",
            "room_code": self.code,
            "player_id": player_id,
            "players": self.player_order,
            "usernames": {pid: self.usernames.get(pid, pid) for pid in self.player_order},
            "assignments": dict(self.assignments),
            "ready_count": sum(1 for pid in self.player_order if self.boards[pid].secret_word),
            "status": self.status,
            "elapsed_seconds": self.current_elapsed(),
            "round_duration": self.round_duration,
            "scores": {pid: self.scores.get(pid, 0) for pid in self.player_order},
            "my_authored_board": self._serialize_board(player_id, player_id, reveal_secret=True),
            "target_board": (
                self._serialize_board(target_owner, player_id, reveal_secret=reveal_all)
                if target_owner
                else None
            ),
            "other_boards": other_boards,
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
        self.round_duration = SECONDS_PER_PLAYER * max(2, len(self.player_order))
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
        for pid in self.player_order:
            b = self.boards[pid]
            if not b.finished:
                b.finished = True
                b.won = False
        self._award_points()

    def _award_points(self):
        for pid in self.player_order:
            target_owner = self.get_target_owner(pid)
            if target_owner and self.boards[target_owner].won:
                self.scores[pid] = self.scores.get(pid, 0) + 1

    def _check_round_finished(self):
        if self.status != "playing":
            return
        if all(self.boards[pid].finished for pid in self.player_order):
            self.status = "finished"
            self.elapsed_seconds = self.current_elapsed()
            self.stop_timer()
            self._award_points()

    def try_start_game(self):
        if len(self.player_order) >= 2 and all(
            self.boards[pid].secret_word for pid in self.player_order
        ):
            self.assignments = self._generate_random_assignments()
            self.status = "playing"
            self.start_timer()

    def reset_round(self):
        self.stop_timer()
        self.boards = {pid: PlayerBoard(pid) for pid in self.player_order}
        self.assignments.clear()
        self.status = "setting_words"
        self.started_at = None
        self.elapsed_seconds = 0
        self._recalculate_duration()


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

    if room.status == "playing":
        await websocket.accept()
        await websocket.send_text(json.dumps({
            "type": "error",
            "message": "La ronda ya comenzó. Espera a que termine para unirte.",
        }))
        await websocket.close(code=4001)
        return

    await websocket.accept()
    raw_username = websocket.query_params.get("username", "")
    pid = room.add_player(websocket, username=raw_username)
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
                        "message": "La palabra debe tener entre 2 y 20 letras.",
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

                room.try_start_game()
                await room.broadcast_state()

            elif msg_type == "guess":
                if room.status != "playing":
                    continue
                letter = _normalize_text(str(data.get("letter", "")))
                if len(letter) != 1 or letter == " ":
                    continue

                target_owner = room.get_target_owner(pid)
                if not target_owner:
                    continue
                target = room.boards[target_owner]
                if target.finished or not target.secret_word:
                    continue
                if letter in target.guessed_letters or letter in target.wrong_letters:
                    continue

                if letter in target.secret_word:
                    target.guessed_letters.add(letter)
                    target.last_guess = {"letter": letter, "correct": True}
                    if all(ch == " " or ch in target.guessed_letters for ch in target.secret_word):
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
            room.remove_player(pid)
        if not room.connections:
            room.stop_timer()
            rooms.pop(code, None)
        else:
            if room.status == "setting_words":
                room.try_start_game()
            elif room.status == "playing" and len(room.player_order) < 2:
                room.reset_round()
            await room.broadcast_state()