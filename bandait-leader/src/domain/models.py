"""Pure domain models (immutable dataclasses)."""

import hashlib
import json
import uuid
from dataclasses import dataclass, field
from functools import cached_property
from typing import List, Optional, Tuple
from enum import Enum


class SessionStatus(str, Enum):
    IDLE = "IDLE"
    COUNTING = "COUNTING"
    PLAYING = "PLAYING"
    PAUSED = "PAUSED"


class MessageType(str, Enum):
    SYNC_BEACON = "SYNC_BEACON"
    STATE_UPDATE = "STATE_UPDATE"
    SONG_LOAD = "SONG_LOAD"
    PLAY = "PLAY"
    STOP = "STOP"
    PANIC = "PANIC"
    FULL_STATE = "FULL_STATE"
    SETLIST_JUMP = "SETLIST_JUMP"
    COMMAND_ACK = "COMMAND_ACK"


@dataclass(frozen=True)
class LyricLine:
    time: float
    text: str


@dataclass(frozen=True)
class ChordSegment:
    label: str
    bars: int


@dataclass(frozen=True)
class Song:
    id: str
    title: str
    bpm: int
    key: str = ""
    segments: List[ChordSegment] = field(default_factory=list)
    lyrics: List[LyricLine] = field(default_factory=list)
    audio_path: Optional[str] = None


@dataclass(frozen=True)
class Setlist:
    id: str
    name: str
    songs: List[Song] = field(default_factory=list)


class MemberRole(str, Enum):
    OWNER = "Owner"
    MUSIC_DIRECTOR = "MusicDirector"
    MUSICIAN = "Musician"
    SUBSTITUTE = "Substitute"
    SOUND_ENGINEER = "SoundEngineer"


class AuthProvider(str, Enum):
    GOOGLE = "google"
    OTP_WHATSAPP = "otp_whatsapp"
    OTP_SMS = "otp_sms"


@dataclass(frozen=True)
class UserProfile:
    id: str
    name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    auth_provider: AuthProvider = AuthProvider.GOOGLE
    created_at: str = ""


@dataclass(frozen=True)
class UserSession:
    token: str
    user_id: str
    user_name: str
    active_band_id: str
    role: MemberRole
    expires_at: float


class TransitionMode(str, Enum):
    MANUAL_CUE = "manual_cue"
    AUTO_COUNT_IN = "auto_count_in"
    GAPLESS = "gapless"


@dataclass(frozen=True)
class PlaylistItem:
    id: str
    playlist_id: str
    song_id: str
    order: int
    show_key: str = ""
    target_bpm: Optional[int] = None
    transition_mode: TransitionMode = TransitionMode.MANUAL_CUE
    count_in_bars: int = 2
    transition_notes: str = ""
    created_at: str = ""
    updated_at: str = ""


@dataclass(frozen=True)
class Band:
    id: str
    name: str
    owner_id: str
    created_at: str = ""


@dataclass(frozen=True)
class BandMember:
    id: str
    band_id: str = "band_default"
    user_id: str = ""
    name: str = ""
    phone: str = ""  # WhatsApp / SMS OTP
    email: str = ""
    role: MemberRole = MemberRole.MUSICIAN
    instrument: str = ""  # e.g., "vocals", "drums", "bass"
    color: str = "#00FFFF"


@dataclass(frozen=True)
class Gig:
    id: str
    name: str
    venue: str
    date: str
    setlist_id: str
    members: List[str] = field(default_factory=list)
    notes: str = ""


@dataclass(frozen=True)
class ExcelSongRow:
    id: str
    titulo: str
    artista: str
    bpm_original: int
    tono_original: str
    duracion_segundos: float
    letra_chordpro: str


@dataclass(frozen=True)
class ExcelSetlistRow:
    setlist_id: str
    nombre_show: str
    cancion_id: str
    orden: int
    tono_show: str
    modo_transicion: str
    notas: str


@dataclass(frozen=True)
class ExcelEquipoRow:
    usuario_id: str
    nombre: str
    telefono: str
    rol: str


@dataclass(frozen=True)
class ExcelMasterWorkbook:
    canciones: List[ExcelSongRow] = field(default_factory=list)
    setlists: List[ExcelSetlistRow] = field(default_factory=list)
    equipo: List[ExcelEquipoRow] = field(default_factory=list)


class CommandType(str, Enum):
    """CONTRACT_V3 section 3. Anything else is rejected with ``invalid_type``."""

    PLAY = "PLAY"
    STOP = "STOP"
    PAUSE = "PAUSE"
    RESUME = "RESUME"
    CUE_NEXT = "CUE_NEXT"
    CUE_PREV = "CUE_PREV"
    JUMP_SONG = "JUMP_SONG"
    TEMPO_NUDGE = "TEMPO_NUDGE"
    PANIC = "PANIC"

    @classmethod
    def parse(cls, value: object) -> Optional["CommandType"]:
        """Strict parse: exact upper-case names only, never a fallback."""
        if not isinstance(value, str):
            return None
        try:
            return cls(value)
        except ValueError:
            return None


class CommandOrigin(str, Enum):
    DIRECTOR_MOBILE = "director_mobile"
    LAPTOP_FOH = "laptop_foh"
    HUB = "hub"


class ClientRole(str, Enum):
    MUSICIAN = "musician"
    DIRECTOR = "director"
    FOH = "foh"
    HUB = "hub"


PROTOCOL_VERSION = 3

# CONTRACT_V3 section 4: one UUID per leader process. state_version restarts at 1
# when the leader restarts; followers detect the restart by this id changing.
LEADER_INSTANCE_ID = str(uuid.uuid4())


@dataclass(frozen=True)
class SetlistSection:
    """One song section on a setlist entry (CONTRACT_V3 9.1). Bars, not seconds."""

    id: str
    kind: str
    label: str
    bars: int
    start_bar: int  # 1-based, cumulative
    chordpro: str = ""
    cue_text: Optional[str] = None  # resolved spoken cue; None = no cue


_YOUTUBE_ID_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")


@dataclass(frozen=True)
class YoutubeRef:
    """Reference recording to study a cover (WORKSPACE_V2 2 ``youtubeRef``, CONTRACT_V3 9.1
    ``youtube_ref``). Only the video id is kept, never audio and never the URL."""

    video_id: str
    title: str = ""
    channel: str = ""
    start_s: int = 0

    @classmethod
    def parse(cls, raw: object) -> Optional["YoutubeRef"]:
        """Hub camelCase (videoId/startS), wire snake_case or an instance; invalid -> None."""
        if isinstance(raw, YoutubeRef):
            return raw
        if not isinstance(raw, dict):
            return None
        vid = raw.get("videoId", raw.get("video_id"))
        if not isinstance(vid, str) or len(vid) != 11 or not set(vid) <= _YOUTUBE_ID_CHARS:
            return None
        start = raw.get("startS", raw.get("start_s"))
        if isinstance(start, bool) or not isinstance(start, (int, float)) or start != start or start < 0:
            start = 0
        start = int(min(start, 86_400))

        def text(key: str) -> str:
            value = raw.get(key)
            return value.strip()[:200] if isinstance(value, str) else ""

        return cls(video_id=vid, title=text("title"), channel=text("channel"), start_s=start)

    def to_wire(self) -> dict:
        return {"video_id": self.video_id, "title": self.title, "channel": self.channel, "start_s": self.start_s}


@dataclass(frozen=True)
class SetlistEntry:
    song_id: str
    title: str
    bpm: float
    order_index: int
    transition_mode: str = TransitionMode.MANUAL_CUE.value
    # How the band enters this item and what the song contains (WORKSPACE_V2 3-4,
    # CONTRACT_V3 9). The content (sections with ChordPro) is not in the state: phones
    # fetch it from GET /songs/<song_id>.json and the state carries only content_etag.
    count_in_bars: int = 0
    count_in_voice: bool = True
    gap_sec: float = 0.0
    beats_per_bar: int = 4
    total_bars: Optional[int] = None  # None: no known end (manual_cue only)
    sections: Tuple[SetlistSection, ...] = ()
    artist: str = ""
    key: str = ""
    show_key: str = ""
    youtube_ref: Optional[YoutubeRef] = None

    def content(self) -> dict:
        """Song content for the prompter (CONTRACT_V3 9.1), without content_etag.
        ``youtube_ref`` only when set, so songs without it keep their etag."""
        out = {
            "song_id": self.song_id,
            "title": self.title,
            "artist": self.artist,
            "bpm": self.bpm,
            "beats_per_bar": self.beats_per_bar,
            "key": self.key,
            "show_key": self.show_key or self.key,
            "total_bars": self.total_bars,
            "sections": [
                {
                    "id": s.id,
                    "kind": s.kind,
                    "label": s.label,
                    "bars": s.bars,
                    "start_bar": s.start_bar,
                    "chordpro": s.chordpro,
                    "cue_text": s.cue_text,
                }
                for s in self.sections
            ],
        }
        if self.youtube_ref is not None:
            out["youtube_ref"] = self.youtube_ref.to_wire()
        return out

    @cached_property
    def content_etag(self) -> str:
        """First 16 hex of SHA-1 over the canonical JSON of content() (CONTRACT_V3 9.1)."""
        canonical = json.dumps(self.content(), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        return hashlib.sha1(canonical.encode("utf-8")).hexdigest()[:16]

    def content_wire(self) -> dict:
        return dict(self.content(), content_etag=self.content_etag)

    def to_wire(self) -> dict:
        return {
            "song_id": self.song_id,
            "title": self.title,
            "bpm": self.bpm,
            "order_index": self.order_index,
            "transition_mode": self.transition_mode,
            "content_etag": self.content_etag,
        }


@dataclass(frozen=True)
class LastCommand:
    command_id: str
    type: str
    origin: str

    def to_wire(self) -> dict:
        return {"command_id": self.command_id, "type": self.type, "origin": self.origin}


@dataclass(frozen=True)
class SetlistJumpAlert:
    song_id: str
    title: str
    order_index: int  # 0-based, same as SessionState.current_order_index
    previous_song_id: Optional[str] = None
    triggered_by: str = "laptop_foh"
    timestamp_ns: int = 0

    def to_wire(self, session_id: str) -> dict:
        return {
            "session_id": session_id,
            "song_id": self.song_id,
            "title": self.title,
            "order_index": self.order_index,
            "previous_song_id": self.previous_song_id,
            "triggered_by": self.triggered_by,
            "timestamp_ns": self.timestamp_ns,
        }


@dataclass(frozen=True)
class ConcurrentCommand:
    """A validated transport command.

    ``received_ns`` is the leader clock at receipt. It is the only time used for
    ordering (last-write-wins, rule 10); client clocks never participate.
    """

    command_id: str
    command_type: CommandType
    origin: str
    sender_id: str
    session_id: str
    received_ns: int
    payload: dict = field(default_factory=dict)


@dataclass(frozen=True)
class SessionState:
    """CONTRACT_V3 SessionState. ``leader_time_ns`` is stamped by ``to_wire``."""

    session_id: str
    status: SessionStatus = SessionStatus.IDLE
    state_version: int = 1
    current_song_id: Optional[str] = None
    current_order_index: Optional[int] = None
    bpm: float = 120
    beats_per_bar: int = 4
    anchor_ns: Optional[int] = None
    bar_offset: int = 1
    paused_bar: Optional[int] = None
    setlist: Tuple[SetlistEntry, ...] = ()
    last_command: Optional[LastCommand] = None

    def to_wire(self, leader_time_ns: int) -> dict:
        return {
            "protocol_version": PROTOCOL_VERSION,
            "leader_instance_id": LEADER_INSTANCE_ID,
            "session_id": self.session_id,
            "status": self.status.value,
            "state_version": self.state_version,
            "current_song_id": self.current_song_id,
            "current_order_index": self.current_order_index,
            "bpm": self.bpm,
            "beats_per_bar": self.beats_per_bar,
            "anchor_ns": self.anchor_ns,
            "bar_offset": self.bar_offset,
            "paused_bar": self.paused_bar,
            "leader_time_ns": int(leader_time_ns),
            "setlist": [entry.to_wire() for entry in self.setlist],
            "last_command": self.last_command.to_wire() if self.last_command else None,
        }
