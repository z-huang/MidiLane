"""Try the component: see "Install" in README.md."""

import random
import time
from pathlib import Path

import gradio as gr
from gradio_midilane import MidiLane

MEDIA = Path(__file__).parent.parent / "demo" / "public" / "media"
SONG = {"midi": MEDIA / "band.mid", "audio": [{"src": MEDIA / "vocal-take.wav", "name": "Vocal take"}], "title": "Band"}
LOOK = {"tracks": {"stripColor": "light"}}  # as on the MidiLane website

BARS = 32  # intro 4, verse 8, chorus 8, verse 4, chorus 6, outro 2
CHORDS = [(57, 60, 64), (53, 57, 60), (60, 64, 67), (55, 59, 62)]  # Am F C G
SCALE = [69, 72, 74, 76, 79, 81, 84]  # A minor pentatonic, with some room above


def compose(bpm: float) -> list[dict]:
    """A random song for a band, as MidiLane tracks."""
    beat = 60 / bpm
    names = {"Drums": None, "Bass": 33, "Piano": 0, "Guitar": 27, "Strings": 48, "Bells": 11, "Lead": 81}
    notes: dict[str, list[dict]] = {name: [] for name in names}

    def add(name: str, pitch: int, at: float, length: float, velocity: int) -> None:
        velocity += random.randint(-6, 6)
        notes[name].append({"pitch": pitch, "start": at * beat, "duration": length * beat * 0.95, "velocity": velocity})

    # the melody repeats every 4 bars, with another one for the chorus
    def melody(steps: int) -> list[tuple[float, float, int]]:
        line, at, i = [], 0.0, random.randrange(len(SCALE))
        while at < 16:
            length = min(random.choice([0.5, 0.5, 1, 1, 1.5, 2]), 16 - at)
            i = max(0, min(len(SCALE) - 1, i + random.randint(-steps, steps)))
            if random.random() < 0.85:
                line.append((at, length, SCALE[i]))
            at += length
        return line

    verse_line, chorus_line = melody(1), melody(2)
    for bar in range(BARS):
        t = bar * 4
        chord = CHORDS[bar % 4]
        chorus = 12 <= bar < 20 or 24 <= bar < 30
        intro, outro = bar < 4, bar >= 30
        root = chord[0] - 24 if chord[0] >= 57 else chord[0] - 12

        if not intro and not outro:
            for beat_no in range(4):
                add("Drums", 36 if beat_no % 2 == 0 else 38, t + beat_no, 0.25, 105)
            add("Drums", 36, t + 2.5, 0.25, 90)
            for i in range(8):
                add("Drums", 46 if chorus and i % 2 else 42, t + i / 2, 0.25, 80 if i % 2 == 0 else 60)
            if bar in (4, 12, 20, 24):
                add("Drums", 49, t, 1, 110)
            if bar in (11, 19, 23, 29):  # fill
                for i, drum in enumerate([50, 50, 47, 47, 45, 45, 43, 43]):
                    add("Drums", drum, t + 2 + i / 4, 0.25, 85 + 3 * i)
        if not intro:
            pattern = [(0, 4, 0)] if outro else [(0, 1, 0), (1.5, 0.5, 0), (2, 1, 0), (3, 0.5, 7), (3.5, 0.5, 12)]
            for at, length, up in pattern:
                add("Bass", root + up, t + at, length, 95)
        for at, length in [(0, 4)] if intro or outro else [(0, 1.5), (1.5, 1.5), (3, 1)]:
            for pitch in chord:
                add("Piano", pitch, t + at, length, 72)
        if 8 <= bar < 30:
            for i, k in enumerate([0, 1, 2, 1, 0, 1, 2, 1]):
                add("Guitar", chord[k] + 12, t + i / 2, 0.5, 66)
        if chorus or outro:
            for pitch in chord:
                add("Strings", pitch + 12, t, 4, 62)
        if intro or chorus:
            for i in range(4):
                add("Bells", chord[i % 3] + 24, t + i + 0.5, 0.5, 60)
        if not intro and not outro:
            for at, length, pitch in chorus_line if chorus else verse_line:
                if bar % 4 * 4 <= at < bar % 4 * 4 + 4:
                    add("Lead", pitch, t - bar % 4 * 4 + at, length, 92 if chorus else 80)

    return [{"name": n, "notes": notes[n], **({"isDrum": True} if p is None else {"program": p})} for n, p in names.items()]


def generate(bpm: float):
    """Stands in for a model."""
    return {"notes": compose(bpm), "bpm": bpm, "title": "Generated"}


def stream(bpm: float):
    """Stands in for a model that generates step by step: yield the whole song so far."""
    song = compose(bpm)
    for bar in range(2, BARS + 1):
        end = bar * 4 * 60 / bpm
        tracks = [{**t, "notes": [n for n in t["notes"] if n["start"] < end - 0.001]} for t in song]
        yield {"notes": [t for t in tracks if t["notes"]], "bpm": bpm, "title": "Streamed"}
        time.sleep(0.5)


with gr.Blocks(title="MidiLane") as demo:
    with gr.Tab("Player"):
        layout = gr.Radio(["tracks", "pianoroll", "tracks+pianoroll", "falling"], value="tracks+pianoroll", label="Layout")
        player = MidiLane(SONG, label="Song", elem_id="player", options=LOOK)
        layout.change(lambda x: MidiLane(layout=x), layout, player)
    with gr.Tab("Generate"):
        bpm = gr.Slider(60, 180, 112, label="BPM")
        with gr.Row():
            button = gr.Button("Generate", variant="primary")
            stream_button = gr.Button("Stream")
        output = MidiLane(layout="tracks", autoplay=True, elem_id="output", options=LOOK)
        button.click(generate, bpm, output)
        stream_button.click(stream, bpm, output)
    with gr.Tab("Upload"):
        upload = MidiLane(interactive=True, label="Your MIDI file", elem_id="upload", options=LOOK)
        path = gr.Textbox(label="Your function gets")
        upload.change(lambda p: p, upload, path)

if __name__ == "__main__":
    demo.launch()
