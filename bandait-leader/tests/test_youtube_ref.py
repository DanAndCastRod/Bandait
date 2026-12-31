"""youtubeRef del hub (WORKSPACE_V2 2) -> SQLite -> setlist -> GET /songs/<id>.json
(CONTRACT_V3 9.1, ``youtube_ref``). Solo el id del video, nunca audio."""

import copy
import json
from pathlib import Path

import pytest

from src.cloud.workspace import parse_workspace
from src.db.cloud_import import import_band
from src.db.models import init_db, load_setlist_entries
from src.db.seed import seed_database
from src.domain.concurrent_control import normalize_setlist
from src.domain.models import YoutubeRef

ROOT = Path(__file__).resolve().parents[2] / "bandait-protocol" / "fixtures"
SONG_1 = "7b0e6c1e-4f5a-4c7d-9a1b-2c3d4e5f6a01"


def workspace():
    return json.loads((ROOT / "workspace_v2.json").read_text(encoding="utf-8"))


@pytest.fixture
def db(tmp_path):
    path = str(tmp_path / "bandait.db")
    seed_database(path)
    return path


def entries_for(db, raw):
    report = import_band(db, parse_workspace(raw).band("band_01"))
    Session = init_db(db)
    with Session() as s:
        return load_setlist_entries(s, report.setlist_ids["pl_01"])


def test_hub_youtube_ref_reaches_song_content(db):
    first, second = entries_for(db, workspace())
    assert first["youtube_ref"] == {
        "video_id": "dQw4w9WgXcQ", "title": "Intro (version de referencia)",
        "channel": "Canal de Prueba", "start_s": 12}
    assert second["youtube_ref"] is None
    one, two = normalize_setlist([first, second])
    assert one.content()["youtube_ref"]["video_id"] == "dQw4w9WgXcQ"
    assert "youtube_ref" not in two.content()  # sin referencia: etag de siempre


def test_removing_the_reference_in_the_hub_clears_it(db):
    entries_for(db, workspace())
    raw = workspace()
    del raw["songsMap"]["band_01"][0]["youtubeRef"]
    first, _ = entries_for(db, raw)
    assert first["youtube_ref"] is None


def test_etag_changes_only_with_the_reference():
    base = {"song_id": "a", "title": "A", "bpm": 120}
    plain = normalize_setlist([base])[0]
    with_ref = normalize_setlist([dict(base, youtube_ref={"video_id": "dQw4w9WgXcQ"})])[0]
    assert plain.content_etag != with_ref.content_etag
    assert normalize_setlist([plain])[0].youtube_ref is None
    assert normalize_setlist([with_ref])[0].youtube_ref == with_ref.youtube_ref


@pytest.mark.parametrize("raw", [
    None, "dQw4w9WgXcQ", {}, {"videoId": "corto"}, {"videoId": "dQw4w9WgXc!"},
    {"videoId": "https://youtu.be/dQw4w9WgXcQ"},
])
def test_invalid_references_are_ignored(raw):
    assert YoutubeRef.parse(copy.deepcopy(raw)) is None


def test_start_is_clamped_to_a_non_negative_integer():
    assert YoutubeRef.parse({"videoId": "dQw4w9WgXcQ", "startS": -4}).start_s == 0
    assert YoutubeRef.parse({"videoId": "dQw4w9WgXcQ", "startS": 12.7}).start_s == 12
    assert YoutubeRef.parse({"videoId": "dQw4w9WgXcQ", "startS": True}).start_s == 0
