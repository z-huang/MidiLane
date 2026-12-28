"""python -m pytest gradio-component/tests (needs `npm run build:gradio` first)."""

import copy
import io
import wave
from pathlib import Path

import gradio as gr
import numpy as np
import pytest
from gradio.exceptions import InvalidPathError
from gradio.utils import diff
from gradio_midilane import MidiLane

MEDIA = Path(__file__).parents[2] / "demo" / "public" / "media"
MIDI = MEDIA / "band.mid"


def source(value, **kwargs):
    return MidiLane(**kwargs).postprocess(value)["source"]


def test_empty():
    assert source(None) is None
    assert MidiLane().preprocess(None) is None
    assert MidiLane().preprocess(MidiLane().postprocess(None)) is None


@pytest.mark.parametrize("value", [MIDI, str(MIDI), {"midi": MIDI}])
def test_midi_path(value):
    assert source(value)["midi"]["path"] == str(MIDI)


def test_url_is_left_to_the_browser():
    midi = source("https://example.com/a.mid?x=1")["midi"]
    assert midi["path"] == midi["url"] == "https://example.com/a.mid?x=1"


def test_missing_file():
    with pytest.raises(FileNotFoundError):
        source("nope.mid")


def test_bytes():
    assert Path(source(MIDI.read_bytes())["midi"]["path"]).read_bytes() == MIDI.read_bytes()


@pytest.mark.parametrize("library", ["pretty_midi", "mido"])
def test_midi_objects(library):
    module = pytest.importorskip(library)
    midi = module.PrettyMIDI(str(MIDI)) if library == "pretty_midi" else module.MidiFile(str(MIDI))
    assert Path(source(midi)["midi"]["path"]).read_bytes()[:4] == b"MThd"


def test_unknown_object():
    with pytest.raises(TypeError):
        source(object())


def test_audio_file_alone():
    assert source(MEDIA / "room-mic.wav")["audio"][0]["src"]["path"].endswith("room-mic.wav")


def test_audio_arrays_keep_their_level():
    quiet = np.full((800, 2), 0.25, dtype=np.float32)
    track = source({"audio": [{"src": (8000, quiet), "name": "Stem", "gain_db": -3}]})["audio"][0]
    assert (track["name"], track["gainDb"]) == ("Stem", -3)
    with wave.open(io.BytesIO(Path(track["src"]["path"]).read_bytes())) as w:
        assert (w.getframerate(), w.getnchannels(), w.getnframes()) == (8000, 2, 800)
        assert np.frombuffer(w.readframes(1), np.int16)[0] == int(0.25 * 32767)


def apply_diff(value, edits):
    """What Gradio's client does with the differences between two steps."""
    for action, path, new in copy.deepcopy(edits):
        if not path:
            value = value + new if action == "append" else new
            continue
        at = value
        for key in path[:-1]:
            at = at[key]
        last = path[-1]
        if action == "delete":
            del at[last]
        elif action == "append":
            at[last] += new
        elif action == "add" and isinstance(at, list):
            at.insert(last, new)
        else:
            at[last] = new
    return value


def test_steps_survive_gradios_diff():
    """An instrument that comes in before others shifts them; gradio.utils.diff breaks lists in lists that get shorter."""
    lane = lambda name, n: {"name": name, "notes": [{"pitch": 60 + i, "start": i} for i in range(n)]}
    steps = [[lane("Bells", 8)], [lane("Drums", 3), lane("Bells", 9)], [lane("Drums", 4), lane("Bass", 1), lane("Bells", 9)], [lane("Bass", 2)]]
    sent = [source({"notes": lanes}) for lanes in steps]
    got = copy.deepcopy(sent[0])
    for before, after in zip(sent, sent[1:]):
        got = apply_diff(got, diff(before, after))
        assert got == after


def test_same_lanes_twice():
    notes = source({"notes": [{"name": "A"}, {"name": "A", "color": "red"}]})["notes"]
    assert [notes["lanes"][k] for k in notes["order"]] == [{"name": "A"}, {"name": "A", "color": "red"}]


def test_growing_audio_keeps_its_beginning():
    audio = np.linspace(-1, 1, 1000, dtype=np.float32)
    first, longer = (Path(source({"audio": [(8000, audio[:n])]})["audio"][0]["src"]["path"]).read_bytes() for n in (500, 1000))
    assert longer[44:].startswith(first[44:])


@pytest.mark.parametrize("value", [{"audio": [(8000, np.ones(100, np.float32))]}, MIDI.read_bytes()])
def test_same_output_again_leaves_the_file_alone(value):
    """Someone may be downloading it: rewriting it would cut that off."""

    def path():
        s = source(value)
        return Path((s["audio"][0]["src"] if "audio" in s else s["midi"])["path"])

    first = path()
    first.chmod(0o444)  # opening it for writing would fail
    try:
        assert path() == first
    finally:
        first.chmod(0o644)


@pytest.mark.parametrize("data", [np.zeros(8, np.uint8), np.zeros((2, 2, 2), np.float32)])
def test_bad_arrays(data):
    with pytest.raises((TypeError, ValueError)):
        source({"audio": [(8000, data)]})


def test_snake_case_keys():
    s = source({"notes": [], "time_signature": [3, 4], "title": None})
    assert s == {"notes": {"order": [], "lanes": {}}, "timeSignature": [3, 4]}


def test_preprocess_only_returns_files_of_the_app(tmp_path):
    c = MidiLane()
    shown = c.postprocess(MIDI.read_bytes())
    assert c.preprocess(shown) == shown["source"]["midi"]["path"]
    # a request made by hand, without the marker that makes Gradio check the path
    secret = tmp_path / "secret.txt"
    secret.write_text("x")
    with gr.Blocks() as demo:
        MidiLane()
    demo.launch(prevent_thread_lock=True, quiet=True)
    try:
        from gradio.context import LocalContext

        LocalContext.blocks.set(demo)
        with pytest.raises(InvalidPathError):
            c.preprocess({"source": {"midi": {"path": str(secret)}}})
        with pytest.raises(InvalidPathError):
            c.preprocess({"source": {"midi": str(secret)}})
    finally:
        LocalContext.blocks.set(None)
        demo.close()


def test_soundfont_is_served_in_place(tmp_path):
    sf = tmp_path / "a.sf3"
    sf.write_bytes(b"x")
    c = MidiLane(soundfont=sf)
    assert c.value["soundfont"]["path"] == str(sf)
