"""gradio_midilane.MidiLane: a MIDI player for Gradio apps."""

from __future__ import annotations

import hashlib
import io
import os
import re
import tempfile
import wave
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal

import gradio as gr
import numpy as np
from gradio import processing_utils
from gradio.data_classes import FileData

from . import __version__

if TYPE_CHECKING:
    from gradio.components import Component, Timer

_STATIC = Path(__file__).parent / "static"
_ENTRY = _STATIC / "index.js"
gr.set_static_paths([_STATIC])

_AUDIO_SUFFIXES = {".wav", ".mp3", ".flac", ".ogg", ".oga", ".opus", ".m4a", ".mp4", ".aac"}

# The entry's URL comes with the value (Gradio resolves it there, also behind a proxy or a root_path). A cleared
# value has none, so the page remembers it.
_JS_ON_LOAD = """
const url = (window.__gradioMidiLane ??= props.value?.lib?.url);
import(new URL(url, document.baseURI).href + "?v=" + props.version)
  .then((m) => m.mount({ element, props, trigger, watch, upload }))
  .catch((e) => { console.error("[midilane]", e); element.textContent = "MidiLane failed to load: " + e; });
"""


def _is_url(value: Any) -> bool:
    return isinstance(value, str) and value.startswith(("http://", "https://"))


def _suffix(value: str | Path) -> str:
    name = re.split(r"[?#]", value)[0] if _is_url(value) else str(value)
    return Path(name).suffix.lower()


def _camel(key: str) -> str:
    return re.sub(r"_(\w)", lambda m: m[1].upper(), key)


def _file(path: str | Path) -> dict[str, Any]:
    if _is_url(path):
        return FileData(path=str(path), url=str(path)).model_dump()
    if not Path(path).is_file():
        raise FileNotFoundError(f"MidiLane: no such file: {path}")
    return FileData(path=str(path), orig_name=Path(path).name).model_dump()


class MidiLane(gr.HTML):
    """
    Plays MIDI in the browser with a SoundFont synth and shows it as tracks, a piano roll or falling notes. Audio
    tracks can play along. With `interactive=True` people can also upload a MIDI file.
    """

    def __init__(
        self,
        value: Any | Callable | None = None,
        *,
        layout: Literal["tracks", "pianoroll", "tracks+pianoroll", "falling"] = "tracks+pianoroll",
        theme: Literal["auto", "dark", "light"] | dict[str, Any] = "auto",
        height: int | None = None,
        interactive: bool = False,
        autoplay: bool = False,
        soundfont: str | Path | None = None,
        options: dict[str, Any] | None = None,
        label: str | None = None,
        show_label: bool | None = None,
        every: Timer | float | None = None,
        inputs: Component | Sequence[Component] | set[Component] | None = None,
        **kwargs: Any,
    ):
        """
        Parameters:
            value: What to play: a path or URL of a MIDI (or audio) file, MIDI bytes, a `pretty_midi`, `mido`, `miditoolkit` or `symusic` object, or a dict with `midi` or `notes`, `audio`, `bpm`, `title`, ... (see the README). A function is called when the app loads.
            layout: "tracks", "pianoroll", "tracks+pianoroll" (piano roll of the selected track below the tracks) or "falling".
            theme: "auto" follows Gradio's light / dark mode. "dark", "light" or a dict of MidiLane theme tokens fix it.
            height: Height in pixels. In "pianoroll" and "falling" it is the height of the note area. By default the tracks layouts grow with the number of tracks.
            interactive: If True, a MIDI file can be uploaded by click or drag and drop.
            autoplay: If True, a new value set by an event starts playing. Browsers block this until the page was clicked.
            soundfont: Path or URL of an SF2 / SF3 / DLS soundfont. By default a General MIDI soundfont is downloaded from a CDN. Can't be changed by an event.
            options: Any other JSON option of MidiLane's `createMidiLane()`, named as in its docs, e.g. `{"pianoRoll": {"colorBy": "velocity"}}`.
            label: Label above the player.
            show_label: Whether to show the label. By default it is shown when there is one.
            every: Calls `value` again at this interval (seconds or a Timer) if it is a function.
            inputs: Components passed to `value` if it is a function; it is called again when they change.
            kwargs: Other parameters of `gr.HTML`: `scale`, `min_width`, `visible`, `elem_id`, `elem_classes`, `render`, `key`, ...
        """
        if not _ENTRY.is_file():
            raise RuntimeError(f"{_ENTRY} is missing. In a clone of the repository, run `npm run build:gradio` first.")
        self._soundfont = soundfont
        if soundfont is not None and not _is_url(soundfont):
            # served from where it is: soundfonts are big, and every value refers to it
            gr.set_static_paths([_file(soundfont)["path"]])
        if show_label is None:
            show_label = label is not None
        # overridable: gr.load() and gr.render() pass these back in
        kwargs = {
            "html_template": '<div class="ml-gradio"></div>',
            "js_on_load": _JS_ON_LOAD,
            "apply_default_css": False,
            "version": __version__,
            # Gradio only draws the label on a container
            "container": show_label,
            **kwargs,
        }
        super().__init__(
            value,
            label=label,
            show_label=show_label,
            every=every,
            inputs=inputs,
            layout=layout,
            theme=theme,
            height=height,
            interactive=interactive,
            autoplay=autoplay,
            options=options or {},
            **kwargs,
        )

    def postprocess(self, value: Any) -> dict[str, Any]:
        """
        Parameters:
            value: See `value` of the constructor.
        Returns:
            What the browser gets: the source to load, with its files, and the URLs of the script and the soundfont.
        """
        payload: dict[str, Any] = {"lib": _file(_ENTRY), "source": self._source(value)}
        if self._soundfont is not None:
            payload["soundfont"] = _file(self._soundfont)
        return payload

    def preprocess(self, payload: dict[str, Any] | None) -> str | None:
        """
        Parameters:
            payload: What the browser holds, see `postprocess`.
        Returns:
            Passes the path of the MIDI file as a `str`, or None if there is none (e.g. only `notes` or audio).
        """
        midi = ((payload or {}).get("source") or {}).get("midi")
        if not midi:
            return None
        # A request can be made by hand: only hand over files that were uploaded or shown by the app, also when the
        # payload lacks the marker that makes Gradio check this itself
        path = midi["path"] if isinstance(midi, dict) else midi
        file = FileData(path=str(path)).model_dump()
        return processing_utils.move_files_to_cache(file, self, check_in_upload_folder=True)["path"]

    def api_info(self) -> dict[str, Any]:
        return {
            "type": "object",
            "properties": {"source": {"type": "object", "description": "{ midi: FileData, audio: [{ src: FileData, name }], notes, bpm, title, ... }"}},
        }

    def example_payload(self) -> Any:
        return None

    def example_value(self) -> Any:
        return {"notes": [{"notes": [{"pitch": 60, "start": 0, "end": 1}]}]}

    # -- value → PlayerSource (src/core/player.ts), with FileData where that takes a URL

    def _source(self, value: Any) -> dict[str, Any] | None:
        if value is None or value == "":
            return None
        if isinstance(value, (str, Path)) and _suffix(value) in _AUDIO_SUFFIXES:
            return {"audio": [self._audio(value)]}
        if not isinstance(value, dict):
            return {"midi": self._midi(value)}
        source = {_camel(k): v for k, v in value.items() if v is not None}
        if "midi" in source:
            source["midi"] = self._midi(source["midi"])
        if "notes" in source:
            source["notes"] = _lanes_by_key(source["notes"])
        if "audio" in source:
            audio = source["audio"]
            source["audio"] = [self._audio(a) for a in (audio if isinstance(audio, list) else [audio])]
        return source

    def _midi(self, midi: Any) -> dict[str, Any]:
        if isinstance(midi, (str, Path)):
            return _file(midi)
        if not isinstance(midi, (bytes, bytearray)):
            # symusic, pretty_midi, miditoolkit, mido
            write = next((f for name in ("dump_midi", "write", "dump", "save") if callable(f := getattr(midi, name, None))), None)
            if write is None:
                raise TypeError(f"MidiLane can't read a MIDI file from {type(midi).__name__}")
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "midi.mid"
                write(str(path))
                midi = path.read_bytes()
        return _file(_cached(bytes(midi), "midi.mid", self.GRADIO_CACHE))

    def _audio(self, audio: Any) -> dict[str, Any]:
        track = {_camel(k): v for k, v in audio.items()} if isinstance(audio, dict) else {"src": audio}
        src = track.get("src")
        if isinstance(src, tuple):
            rate, data = src
            track["src"] = _file(_cached(_wav(int(rate), np.asarray(data)), "audio.wav", self.GRADIO_CACHE))
            track.setdefault("name", "Audio")
        elif isinstance(src, (str, Path)):
            track["src"] = _file(src)
        else:
            raise TypeError("MidiLane: an audio track is a path, a URL, (sample_rate, array), or a dict with one of them as `src`")
        return track


def _lanes_by_key(lanes: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """
    The note lanes as a dict, and their order. Gradio sends a generator's steps as differences, and gets those wrong
    when a list inside a list gets shorter (`gradio.utils.diff` shifts the index of a delete once per list around it).
    That happens to a list of lanes when an instrument comes in before others: notes ended up in the wrong lanes.
    """
    by_key: dict[str, Any] = {}
    for lane in lanes:
        name = f"{lane.get('name', '')}|{'drums' if lane.get('isDrum') else lane.get('program', 0)}"
        n = 0
        while f"{name}|{n}" in by_key:
            n += 1
        by_key[f"{name}|{n}"] = lane
    return {"order": list(by_key), "lanes": by_key}


def _cached(data: bytes, name: str, cache: str) -> Path:
    """
    Save `data` in Gradio's cache. Unlike Gradio's own functions this never touches a file that is there already: when
    two people get the same output, one may be downloading it while it is saved for the other.
    """
    path = Path(cache) / hashlib.sha256(data).hexdigest() / name
    if path.is_file():
        os.utime(path)  # `delete_cache` goes by age
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    os.replace(tmp, path)
    return path


def _wav(rate: int, data: np.ndarray) -> bytes:
    """
    A 16-bit WAV file of samples of shape (n,) or (n, channels). Floats are taken as -1..1. (Gradio's own conversion
    scales to the peak, which changes the mix of stems, and earlier audio when it grows.)
    """
    if np.issubdtype(data.dtype, np.floating):
        data = (np.clip(np.nan_to_num(data), -1, 1) * 32767).astype(np.int16)
    elif data.dtype == np.int32:
        data = (data >> 16).astype(np.int16)
    elif data.dtype != np.int16:
        raise TypeError(f"MidiLane: audio samples must be float, int16 or int32, not {data.dtype}")
    if data.ndim not in (1, 2):
        raise ValueError(f"MidiLane: audio must have the shape (samples,) or (samples, channels), not {data.shape}")
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1 if data.ndim == 1 else data.shape[1])
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(data.astype("<i2").tobytes())
    return out.getvalue()
