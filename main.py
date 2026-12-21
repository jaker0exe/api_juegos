import json
import random
import re
from pathlib import Path
from typing import Dict, List, Optional, Set
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
STATIC_DIR.mkdir(exist_ok=True)

app = FastAPI(
    title="El Ahorcado Online",
    description="Juego multijugador de El Ahorcado en tiempo real con FastAPI y WebSockets.",
    version="1.0.0",
)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

MAX_ERRORS = 6


class GameRoom:
    def __init__(self, code: str):
        self.code = code
        self.connections: Dict[str, WebSocket] = {}  # {"p1": ws, "p2": ws}
        self.setter: str = "p1"  # Quién pone la palabra en esta ronda
        self.secret_word: str = ""
        self.hint: str = ""
        self.guessed_letters: Set[str] = set()
        self.wrong_letters: List[str] = []
        self.status: str = "waiting_word"  # waiting_word | playing | won | lost
        self.scores: Dict[str, int] = {"p1": 0, "p2": 0}

    def available_player_id(self) -> Optional[str]:
        if "p1" not in self.connections:
            return "p1"
        if "p2" not in self.connections:
            return "p2"
        return None

    def masked_word(self) -> List[Optional[str]]:
        result = []
        for ch in self.secret_word:
            if ch == " " or ch in self.guessed_letters or self.status in ("won", "lost"):
                result.append(ch)
            else:
                result.append(None)
        return result

    def build_state_for(self, player_id: str) -> dict:
        is_setter = player_id == self.setter
        return {
            "type": "state",
            "room_code": self.code,
            "player_id": player_id,
            "players": list(self.connections.keys()),
            "setter": self.setter,
            "role": "setter" if is_setter else "guesser",
            "status": self.status,
            "word_display": self.masked_word(),
            "word_length": len(self.secret_word),
            "secret_word": self.secret_word if (is_setter or self.status in ("won", "lost")) else "",
            "hint": self.hint,
            "guessed_letters": sorted(list(self.guessed_letters)),
            "wrong_letters": self.wrong_letters,
            "errors": len(self.wrong_letters),
            "max_errors": MAX_ERRORS,
            "scores": self.scores,
        }

    async def broadcast_state(self):
        for pid, ws in list(self.connections.items()):
            try:
                await ws.send_text(json.dumps(self.build_state_for(pid)))
            except Exception:
                pass

    def reset_round(self, swap_roles: bool = False):
        if swap_roles:
            self.setter = "p2" if self.setter == "p1" else "p1"
        self.secret_word = ""
        self.hint = ""
        self.guessed_letters.clear()
        self.wrong_letters.clear()
        self.status = "waiting_word"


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
                if pid != room.setter:
                    continue
                word = _normalize_text(str(data.get("word", "")))
                hint = str(data.get("hint", "")).strip()[:80]
                if len(word.replace(" ", "")) < 2 or len(word) > 20:
                    await websocket.send_text(json.dumps({
                        "type": "notice",
                        "message": "La palabra debe tener entre 2 y 20 letras."
                    }))
                    continue
                room.secret_word = word
                room.hint = hint
                room.guessed_letters.clear()
                room.wrong_letters.clear()
                room.status = "playing"
                await room.broadcast_state()

            elif msg_type == "guess":
                if pid == room.setter or room.status != "playing":
                    continue
                letter = _normalize_text(str(data.get("letter", "")))
                if len(letter) != 1 or letter == " ":
                    continue
                if letter in room.guessed_letters or letter in room.wrong_letters:
                    continue

                if letter in room.secret_word:
                    room.guessed_letters.add(letter)
                    all_found = all(
                        ch == " " or ch in room.guessed_letters
                        for ch in room.secret_word
                    )
                    if all_found:
                        room.status = "won"
                        room.scores[pid] = room.scores.get(pid, 0) + 1
                else:
                    room.wrong_letters.append(letter)
                    if len(room.wrong_letters) >= MAX_ERRORS:
                        room.status = "lost"
                        room.scores[room.setter] = room.scores.get(room.setter, 0) + 1

                await room.broadcast_state()

            elif msg_type == "new_round":
                swap = bool(data.get("swap", True))
                room.reset_round(swap_roles=swap)
                await room.broadcast_state()

    except WebSocketDisconnect:
        pass
    finally:
        if room.connections.get(pid) is websocket:
            del room.connections[pid]
        if not room.connections:
            rooms.pop(code, None)
        else:
            await room.broadcast_state()