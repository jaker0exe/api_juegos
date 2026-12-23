import json
import random
import re
from pathlib import Path
from typing import Dict, List, Optional
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
STATIC_DIR.mkdir(exist_ok=True)

app = FastAPI(
    title="Dota Monopoly 3D Online",
    description="Juego de monopolio temático de Dota 2 en 3D con FastAPI y WebSockets.",
    version="2.2.0",
)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

BOARD_SIZE = 40
STARTING_GOLD = 15000
SOURCE_BONUS = 2000
ROSHAN_BAIL = 1500
ROSHAN_POS = 10
SECRET_SHOP_POS = 20
GO_TO_ROSHAN_POS = 30

HERO_POOL = [
    {"id": "juggernaut", "name": "Juggernaut", "color": "#ff3b5c"},
    {"id": "lina", "name": "Lina", "color": "#ff7a1a"},
    {"id": "pudge", "name": "Pudge", "color": "#4cff4c"},
    {"id": "invoker", "name": "Invoker", "color": "#b84dff"},
]


def _build_40_tiles() -> List[dict]:
    corners = {
        0: ("Fuente (Nexo)", "source", "#00f5ff"),
        10: ("Pozo de Roshan", "roshan", "#ff4500"),
        20: ("Tienda Secreta", "secret_shop", "#f39c12"),
        30: ("Ir a Roshan", "go_roshan", "#ff3158"),
    }
    groups = [
        ("Carril Bot", "#2ecc71", 1000),
        ("Río", "#3498db", 1400),
        ("Jungla", "#1abc9c", 1800),
        ("Carril Mid", "#e67e22", 2200),
        ("Offlane", "#9b59b6", 2600),
        ("Torre T2", "#e74c3c", 3000),
        ("Base Dire", "#f1c40f", 3500),
        ("Trono / Ancestral", "#ff2bd6", 4000),
    ]
    tiles = []
    prop_idx = 0
    for i in range(BOARD_SIZE):
        if i in corners:
            name, ttype, color = corners[i]
            tiles.append({
                "id": i,
                "name": name,
                "type": ttype,
                "price": 0,
                "rent": 0,
                "group": "special",
                "color": color,
            })
        elif i % 10 in (2, 7):
            tiles.append({
                "id": i,
                "name": "Runa de Oro",
                "type": "gold_rune",
                "price": 0,
                "rent": 0,
                "group": "rune",
                "color": "#ffd700",
            })
        elif i % 10 == 4:
            tiles.append({
                "id": i,
                "name": "Runa Aleatoria",
                "type": "random_rune",
                "price": 0,
                "rent": 0,
                "group": "ability",
                "color": "#ff2bd6",
            })
        else:
            g_name, g_color, base_price = groups[(prop_idx // 3) % len(groups)]
            price = base_price + (prop_idx % 3) * 200
            rent = max(300, int(price * 0.35))
            tiles.append({
                "id": i,
                "name": f"{g_name} #{(prop_idx % 3) + 1}",
                "type": "property",
                "price": price,
                "rent": rent,
                "group": g_name.lower(),
                "color": g_color,
            })
            prop_idx += 1
    return tiles


BOARD_TILES = _build_40_tiles()

GOLD_RUNE_CARDS = [
    {"text": "Bounty Rune de la jungla: +1500 de oro.", "gold": 1500},
    {"text": "Aseguraste Last Hits perfectos: +1000 de oro.", "gold": 1000},
    {"text": "Compraste Sentry Wards para el equipo: -800 de oro (al pozo de Tienda Secreta).", "gold": -800, "to_pot": True},
    {"text": "Muerte por Gank en río: -1200 de oro (al pozo de Tienda Secreta).", "gold": -1200, "to_pot": True},
    {"text": "Botín del equipo por matar torre: +2000 de oro.", "gold": 2000},
]

RANDOM_RUNE_CARDS = [
    {"code": "haste", "name": "Runa de Prisa (Haste)", "text": "¡Velocidad máxima! Avanzas +3 casillas."},
    {"code": "regen", "name": "Runa de Regeneración", "text": "Recuperas fuerzas en la batalla: +1800 de oro."},
    {"code": "invis", "name": "Runa de Invisibilidad", "text": "Te vuelves invisible: evitas el próximo pago de renta."},
    {"code": "double", "name": "Runa de Doble Daño", "text": "Tu próxima renta cobrada será doble (x2)."},
    {"code": "illusion", "name": "Runa de Ilusión", "text": "Confusión en el mapa: teletransporte directo a la Tienda Secreta."},
]


class PlayerState:
    def __init__(self, pid: str, username: str, hero: dict):
        self.pid = pid
        self.username = username
        self.hero = hero
        self.gold: int = STARTING_GOLD
        self.position: int = 0
        self.in_roshan: bool = False
        self.roshan_turns: int = 0
        self.bankrupt: bool = False
        self.buff_invis: bool = False
        self.buff_double: bool = False

    def to_dict(self) -> dict:
        return {
            "pid": self.pid,
            "username": self.username,
            "hero": self.hero,
            "gold": self.gold,
            "position": self.position,
            "in_roshan": self.in_roshan,
            "roshan_turns": self.roshan_turns,
            "bankrupt": self.bankrupt,
            "buff_invis": self.buff_invis,
            "buff_double": self.buff_double,
        }


class MonopolyRoom:
    def __init__(self, code: str):
        self.code = code
        self.connections: Dict[str, WebSocket] = {}
        self.player_order: List[str] = []
        self.players: Dict[str, PlayerState] = {}
        self.next_player_num: int = 1
        self.status: str = "lobby"
        self.turn_index: int = 0
        self.has_rolled: bool = False
        self.last_dice: List[int] = [1, 1]
        self.secret_shop_pot: int = 2000
        self.owners: Dict[int, str] = {}
        self.towers: Dict[int, int] = {}
        self.logs: List[str] = ["Sala creada. Esperando héroes..."]
        self.last_event: Optional[dict] = None
        self.winner_id: Optional[str] = None

    def add_log(self, text: str):
        self.logs.append(text)
        if len(self.logs) > 25:
            self.logs = self.logs[-25:]

    def add_player(self, ws: WebSocket, username: str = "") -> str:
        pid = f"J{self.next_player_num}"
        self.next_player_num += 1
        self.connections[pid] = ws
        self.player_order.append(pid)

        clean_name = re.sub(r"\s+", " ", (username or "").strip())[:16]
        if not clean_name:
            clean_name = pid

        hero = HERO_POOL[(len(self.player_order) - 1) % len(HERO_POOL)]
        self.players[pid] = PlayerState(pid, clean_name, hero)
        self.add_log(f"{clean_name} se unió como {hero['name']}.")
        return pid

    def remove_player(self, pid: str):
        was_current = self.current_player_id() == pid
        self.connections.pop(pid, None)
        p = self.players.pop(pid, None)
        if pid in self.player_order:
            idx = self.player_order.index(pid)
            self.player_order.remove(pid)
            if not self.player_order:
                self.turn_index = 0
            elif idx < self.turn_index:
                self.turn_index -= 1
            self.turn_index %= max(1, len(self.player_order))
            if was_current:
                self.has_rolled = False
        for tid in [k for k, v in self.owners.items() if v == pid]:
            del self.owners[tid]
            self.towers.pop(tid, None)
        if p:
            self.add_log(f"{p.username} abandonó la partida.")
        self.check_winner()

    def current_player_id(self) -> Optional[str]:
        if not self.player_order:
            return None
        return self.player_order[self.turn_index % len(self.player_order)]

    def alive_players(self) -> List[str]:
        return [pid for pid in self.player_order if not self.players[pid].bankrupt]

    def check_winner(self):
        alive = self.alive_players()
        if self.status == "playing" and len(alive) == 1:
            self.status = "finished"
            self.winner_id = alive[0]
            self.add_log(f"🏆 ¡{self.players[self.winner_id].username} gana Dota Monopoly!")

    def build_state(self, viewer_id: str) -> dict:
        return {
            "type": "state",
            "room_code": self.code,
            "player_id": viewer_id,
            "status": self.status,
            "board": BOARD_TILES,
            "players": [self.players[pid].to_dict() for pid in self.player_order],
            "current_turn": self.current_player_id(),
            "has_rolled": self.has_rolled,
            "last_dice": self.last_dice,
            "secret_shop_pot": self.secret_shop_pot,
            "owners": {str(k): v for k, v in self.owners.items()},
            "towers": {str(k): v for k, v in self.towers.items()},
            "logs": self.logs[-10:],
            "last_event": self.last_event,
            "winner_id": self.winner_id,
        }

    async def broadcast_state(self):
        for pid, ws in list(self.connections.items()):
            try:
                await ws.send_text(json.dumps(self.build_state(pid)))
            except Exception:
                pass

    def _apply_tile_effect(self, p: PlayerState, depth: int = 0):
        # Las runas de movimiento (Prisa / Ilusión) pueden encadenar efectos;
        # limitamos la profundidad para evitar recursiones infinitas.
        if depth > 4:
            return
        tile = BOARD_TILES[p.position]
        ttype = tile["type"]
        self.last_event = {"pid": p.pid, "tile_id": tile["id"], "kind": ttype, "text": tile["name"]}

        if ttype == "source":
            p.gold += 1000
            self.add_log(f"💧 {p.username} cayó en la Fuente (Nexo) y recibe +1000 de oro extra.")
        elif ttype == "secret_shop":
            if self.secret_shop_pot > 0:
                p.gold += self.secret_shop_pot
                self.add_log(f"🛒 {p.username} visita la Tienda Secreta y recoge {self.secret_shop_pot} de oro del pozo.")
                self.last_event["text"] = f"Tienda Secreta: +{self.secret_shop_pot} oro"
                self.secret_shop_pot = 0
            else:
                self.add_log(f"🛒 {p.username} descansa en la Tienda Secreta.")
        elif ttype == "go_roshan":
            p.position = ROSHAN_POS
            p.in_roshan = True
            p.roshan_turns = 0
            self.add_log(f"👹 ¡Roshan atrapó a {p.username}! Va directo al Pozo de Roshan.")
            self.last_event = {"pid": p.pid, "tile_id": ROSHAN_POS, "kind": "roshan_trap", "text": "¡Atrapado por Roshan!"}
        elif ttype == "gold_rune":
            card = random.choice(GOLD_RUNE_CARDS)
            p.gold += card["gold"]
            if card.get("to_pot") and card["gold"] < 0:
                self.secret_shop_pot += abs(card["gold"])
            self.add_log(f"🪙 Runa de Oro ({p.username}): {card['text']}")
            self.last_event["text"] = card["text"]
        elif ttype == "random_rune":
            card = random.choice(RANDOM_RUNE_CARDS)
            self.add_log(f"✨ {card['name']} ({p.username}): {card['text']}")
            self.last_event = {"pid": p.pid, "tile_id": tile["id"], "kind": card["code"], "text": f"{card['name']}: {card['text']}"}
            if card["code"] == "regen":
                p.gold += 1800
            elif card["code"] == "invis":
                p.buff_invis = True
            elif card["code"] == "double":
                p.buff_double = True
            elif card["code"] == "haste":
                old = p.position
                p.position = (p.position + 3) % len(BOARD_TILES)
                if p.position < old:
                    p.gold += SOURCE_BONUS
                self._apply_tile_effect(p, depth + 1)
                return
            elif card["code"] == "illusion":
                p.position = SECRET_SHOP_POS
                self._apply_tile_effect(p, depth + 1)
                return
        elif ttype == "property":
            owner_id = self.owners.get(tile["id"])
            if owner_id and owner_id != p.pid:
                owner = self.players.get(owner_id)
                if owner and not owner.bankrupt:
                    if p.buff_invis:
                        p.buff_invis = False
                        self.add_log(f"👻 {p.username} usó Invisibilidad y evitó pagar renta a {owner.username}.")
                        self.last_event["text"] = "¡Invisibilidad! Renta evitada"
                    else:
                        level = self.towers.get(tile["id"], 0)
                        rent = tile["rent"] + (level * int(tile["rent"] * 0.6))
                        if owner.buff_double:
                            rent *= 2
                            owner.buff_double = False
                            self.add_log(f"⚔️ ¡Doble Daño de {owner.username}! La renta se duplicó.")
                        p.gold -= rent
                        owner.gold += rent
                        self.add_log(f"💸 {p.username} paga {rent} de oro a {owner.username} por {tile['name']}.")
                        self.last_event["text"] = f"Pagó {rent} oro a {owner.username}"

        if depth == 0 and p.gold < 0:
            p.bankrupt = True
            self.add_log(f"💀 {p.username} se quedó sin oro y fue eliminado.")
            for tid in [k for k, v in self.owners.items() if v == p.pid]:
                del self.owners[tid]
                self.towers.pop(tid, None)
            self.check_winner()

    def advance_turn(self):
        alive = self.alive_players()
        if len(alive) <= 1:
            self.check_winner()
            return
        self.has_rolled = False
        for _ in range(len(self.player_order)):
            self.turn_index = (self.turn_index + 1) % len(self.player_order)
            pid = self.player_order[self.turn_index]
            if not self.players[pid].bankrupt:
                break


rooms: Dict[str, MonopolyRoom] = {}


def _generate_room_code(length: int = 5) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(50):
        code = "".join(random.choices(alphabet, k=length))
        if code not in rooms:
            return code
    return "".join(random.choices(alphabet, k=length + 2))


@app.get("/", include_in_schema=False)
def serve_game():
    estructura_file = STATIC_DIR / "estructura.html"
    if not estructura_file.exists():
        raise HTTPException(status_code=404, detail="Falta static/estructura.html")
    return FileResponse(estructura_file)


@app.post("/api/rooms")
def create_room():
    code = _generate_room_code()
    rooms[code] = MonopolyRoom(code)
    return {"room_code": code}


@app.websocket("/ws/{room_code}")
async def websocket_endpoint(websocket: WebSocket, room_code: str):
    code = room_code.strip().upper()
    room = rooms.get(code)
    if room is None:
        room = MonopolyRoom(code)
        rooms[code] = room

    await websocket.accept()
    raw_username = websocket.query_params.get("username", "")
    pid = room.add_player(websocket, username=raw_username)
    await room.broadcast_state()

    try:
        while True:
            raw = await websocket.receive_text()
            try:
                data = json.loads(raw)
            except (ValueError, TypeError):
                await websocket.send_text(json.dumps({"type": "error", "detail": "Mensaje JSON inválido"}))
                continue
            if not isinstance(data, dict):
                continue
            msg_type = data.get("type")

            if msg_type == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))
                continue

            if msg_type == "start_game":
                if room.status == "lobby" and len(room.player_order) >= 2:
                    room.status = "playing"
                    room.turn_index = 0
                    room.has_rolled = False
                    room.add_log("⚔️ ¡La batalla en el tablero Dota Monopoly ha comenzado!")
                    await room.broadcast_state()
                continue

            if room.status != "playing":
                continue

            if msg_type == "pay_roshan":
                p = room.players[pid]
                if room.current_player_id() == pid and p.in_roshan and p.gold >= ROSHAN_BAIL:
                    p.gold -= ROSHAN_BAIL
                    room.secret_shop_pot += ROSHAN_BAIL
                    p.in_roshan = False
                    p.roshan_turns = 0
                    room.add_log(f"🛡️ {p.username} pagó {ROSHAN_BAIL} de oro y salió del Pozo de Roshan.")
                    await room.broadcast_state()

            elif msg_type == "roll":
                if room.current_player_id() != pid or room.has_rolled:
                    continue
                p = room.players[pid]
                d1, d2 = random.randint(1, 6), random.randint(1, 6)
                room.last_dice = [d1, d2]
                room.has_rolled = True

                if p.in_roshan:
                    if d1 == d2:
                        p.in_roshan = False
                        p.roshan_turns = 0
                        room.add_log(f"🎲 ¡Dobles ({d1},{d2})! {p.username} escapó de Roshan.")
                    else:
                        p.roshan_turns += 1
                        if p.roshan_turns >= 2:
                            p.in_roshan = False
                            p.roshan_turns = 0
                            room.add_log(f"⏳ {p.username} cumplió su tiempo y salió del Pozo de Roshan.")
                        else:
                            room.has_rolled = False  # debe volver a tirar (o pagar fianza), no saltarse el turno
                            room.add_log(f"👹 {p.username} sacó ({d1},{d2}) y sigue atrapado en Roshan.")
                            room.last_event = {"pid": p.pid, "tile_id": ROSHAN_POS, "kind": "roshan_stay", "text": "Sigues en Roshan"}
                            await room.broadcast_state()
                            continue

                total = d1 + d2
                old_pos = p.position
                p.position = (old_pos + total) % len(BOARD_TILES)
                room.add_log(f"🎲 {p.username} sacó {d1} + {d2} = {total}.")

                if p.position < old_pos:
                    p.gold += SOURCE_BONUS
                    room.add_log(f"💧 {p.username} pasó por la Fuente (Nexo) y ganó +{SOURCE_BONUS} de oro.")

                room._apply_tile_effect(p)
                await room.broadcast_state()

            elif msg_type == "buy_property":
                if room.current_player_id() != pid:
                    continue
                p = room.players[pid]
                tile = BOARD_TILES[p.position]
                if tile["type"] == "property" and tile["id"] not in room.owners and p.gold >= tile["price"]:
                    p.gold -= tile["price"]
                    room.owners[tile["id"]] = pid
                    room.towers[tile["id"]] = 0
                    room.add_log(f"🏰 {p.username} compró {tile['name']} por {tile['price']} de oro.")
                    room.last_event = {"pid": pid, "tile_id": tile["id"], "kind": "buy", "text": f"Compró {tile['name']}"}
                    await room.broadcast_state()

            elif msg_type == "upgrade_tower":
                if room.current_player_id() != pid:
                    continue
                p = room.players[pid]
                tile = BOARD_TILES[p.position]
                tid = tile["id"]
                cost = max(600, int(tile["price"] * 0.5))
                if room.owners.get(tid) == pid and room.towers.get(tid, 0) < 3 and p.gold >= cost:
                    p.gold -= cost
                    room.towers[tid] = room.towers.get(tid, 0) + 1
                    room.add_log(f"🗼 {p.username} mejoró Torre Nv.{room.towers[tid]} en {tile['name']}.")
                    room.last_event = {"pid": pid, "tile_id": tid, "kind": "upgrade", "text": f"Torre Nv.{room.towers[tid]}"}
                    await room.broadcast_state()

            elif msg_type == "end_turn":
                if room.current_player_id() != pid or not room.has_rolled:
                    continue
                room.advance_turn()
                await room.broadcast_state()

    except WebSocketDisconnect:
        pass
    finally:
        if room.connections.get(pid) is websocket:
            room.remove_player(pid)
        if not room.connections:
            rooms.pop(code, None)
        else:
            await room.broadcast_state()