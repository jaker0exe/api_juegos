import json
import random
import string
from pathlib import Path
from typing import Dict, Optional, Set
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse

BASE_DIR = Path(__file__).resolve().parent

app = FastAPI(
    title="Fuego y Agua Online",
    description="Videojuego cooperativo multijugador en tiempo real con FastAPI y WebSockets.",
    version="1.0.0",
)


class GameRoom:
    def __init__(self, code: str):
        self.code = code
        self.connections: Dict[str, WebSocket] = {}
        self.at_door: Dict[str, bool] = {"fire": False, "water": False}
        self.level: int = 0
        self.collected_gems: Set[str] = set()
        self.levers: Dict[str, bool] = {}

    def reset_level_state(self):
        self.at_door = {"fire": False, "water": False}
        self.collected_gems.clear()
        self.levers.clear()

    def available_role(self) -> Optional[str]:
        if "fire" not in self.connections:
            return "fire"
        if "water" not in self.connections:
            return "water"
        return None

    async def send_to(self, role: str, payload: dict):
        ws = self.connections.get(role)
        if ws is not None:
            await ws.send_text(json.dumps(payload))

    async def broadcast(self, payload: dict, exclude: Optional[str] = None):
        msg = json.dumps(payload)
        for role, ws in list(self.connections.items()):
            if role != exclude:
                try:
                    await ws.send_text(msg)
                except Exception:
                    pass


rooms: Dict[str, GameRoom] = {}


def _generate_room_code(length: int = 5) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(50):
        code = "".join(random.choices(alphabet, k=length))
        if code not in rooms:
            return code
    return "".join(random.choices(alphabet, k=length + 2))


@app.get("/", include_in_schema=False)
def serve_game():
    return FileResponse(BASE_DIR / "index.html")


@app.get("/health")
def health_check():
    return {"status": "ok", "active_rooms": len(rooms)}


@app.post("/api/rooms")
def create_room():
    code = _generate_room_code()
    rooms[code] = GameRoom(code)
    return {"room_code": code}


@app.get("/api/rooms/{room_code}")
def get_room_status(room_code: str):
    code = room_code.strip().upper()
    room = rooms.get(code)
    if not room:
        raise HTTPException(status_code=404, detail="La sala no existe")
    players = list(room.connections.keys())
    return {
        "room_code": code,
        "players": players,
        "full": len(players) >= 2,
        "level": room.level,
    }


@app.websocket("/ws/{room_code}")
async def websocket_endpoint(websocket: WebSocket, room_code: str):
    code = room_code.strip().upper()
    room = rooms.get(code)
    if room is None:
        room = GameRoom(code)
        rooms[code] = room

    role = room.available_role()
    if role is None:
        await websocket.accept()
        await websocket.send_text(json.dumps({
            "type": "error",
            "message": "La sala ya está llena (máximo 2 jugadores)."
        }))
        await websocket.close(code=4000)
        return

    await websocket.accept()
    room.connections[role] = websocket

    await room.send_to(role, {
        "type": "init",
        "role": role,
        "room_code": code,
        "level": room.level,
        "players": list(room.connections.keys()),
        "collected_gems": list(room.collected_gems),
        "levers": room.levers,
    })

    await room.broadcast({
        "type": "room_status",
        "players": list(room.connections.keys()),
    })

    try:
        while True:
            raw = await websocket.receive_text()
            data = json.loads(raw)
            msg_type = data.get("type")

            if msg_type == "ping":
                await room.send_to(role, {"type": "pong"})

            elif msg_type == "state":
                room.at_door[role] = bool(data.get("at_door", False))
                await room.broadcast({
                    "type": "peer_state",
                    "role": role,
                    "x": data.get("x", 0),
                    "y": data.get("y", 0),
                    "vx": data.get("vx", 0),
                    "vy": data.get("vy", 0),
                    "facing": data.get("facing", 1),
                    "dead": bool(data.get("dead", False)),
                    "at_door": room.at_door[role],
                }, exclude=role)

                if (
                    "fire" in room.connections
                    and "water" in room.connections
                    and room.at_door.get("fire")
                    and room.at_door.get("water")
                ):
                    room.at_door = {"fire": False, "water": False}
                    await room.broadcast({"type": "level_complete", "level": room.level})

            elif msg_type == "collect_gem":
                gem_id = str(data.get("gem_id", ""))
                if gem_id and gem_id not in room.collected_gems:
                    room.collected_gems.add(gem_id)
                    await room.broadcast({"type": "gem_collected", "gem_id": gem_id})

            elif msg_type == "toggle_lever":
                lever_id = str(data.get("lever_id", ""))
                if lever_id:
                    room.levers[lever_id] = not room.levers.get(lever_id, False)
                    await room.broadcast({
                        "type": "lever_toggled",
                        "lever_id": lever_id,
                        "active": room.levers[lever_id],
                    })

            elif msg_type == "plates":
                await room.broadcast({
                    "type": "peer_plates",
                    "role": role,
                    "plates": data.get("plates", []),
                }, exclude=role)

            elif msg_type == "died":
                room.reset_level_state()
                await room.broadcast({"type": "player_died", "role": role})

            elif msg_type == "restart_level":
                room.reset_level_state()
                await room.broadcast({"type": "restart_level"})

            elif msg_type == "next_level":
                total_levels = int(data.get("total_levels", 3))
                room.level = (room.level + 1) % max(total_levels, 1)
                room.reset_level_state()
                await room.broadcast({"type": "load_level", "level": room.level})

            elif msg_type == "select_level":
                room.level = max(0, int(data.get("level", 0)))
                room.reset_level_state()
                await room.broadcast({"type": "load_level", "level": room.level})

    except WebSocketDisconnect:
        pass
    finally:
        if room.connections.get(role) is websocket:
            del room.connections[role]
        room.at_door[role] = False
        if not room.connections:
            rooms.pop(code, None)
        else:
            await room.broadcast({
                "type": "room_status",
                "players": list(room.connections.keys()),
            })
