# gradio_midilane

[![PyPI](https://img.shields.io/pypi/v/gradio-midilane?label=PyPI)](https://pypi.org/project/gradio-midilane/)

A [Gradio](https://www.gradio.app) component that plays MIDI in the browser and shows it as tracks, a piano roll or falling
notes. Made for demos of music models: return a MIDI file from your function and people can hear it, see it, and mute or
solo each track. It is [MidiLane](https://github.com/z-huang/MidiLane) as a Python package.

```python
import gradio as gr
from gradio_midilane import MidiLane

def generate(prompt):
    ...                      # your model
    return "output.mid"

with gr.Blocks() as demo:
    prompt = gr.Textbox(label="Prompt")
    midi = MidiLane(label="Result")
    prompt.submit(generate, prompt, midi)

demo.launch()
```

## Install

```bash
pip install gradio_midilane
```

It needs Python 3.10+ and Gradio 6.10+.

### From the repository

Building it needs Node.js 22+:

```bash
npm ci
npm run build:worklet
npm run build:gradio
pip install ./gradio-component
```

Install it into a virtual environment (Homebrew's Python refuses packages outside one). To try the demo, with a player,
a generator and an upload, using [uv](https://docs.astral.sh/uv/):

```bash
uv venv --python 3.12 gradio-component/.venv
uv pip install --python gradio-component/.venv/bin/python -e gradio-component
gradio-component/.venv/bin/python gradio-component/demo.py
```

## What it plays

Return any of these from your function, or pass it as `value`:

| Value | |
|---|---|
| `"song.mid"`, `Path`, URL | A MIDI file. A WAV, MP3, FLAC, Ogg or M4A file shows as a waveform |
| `bytes` | The contents of a MIDI file |
| `pretty_midi`, `mido`, `miditoolkit`, `symusic` object | |
| `dict` | MIDI with audio, or plain notes (below) |
| `None` | Empties the player |

A dict can have `midi` (any of the above) or `notes`, plus `audio`, `bpm`, `time_signature`, `title`, and the other JSON
fields of [`PlayerSource`](https://github.com/z-huang/MidiLane/blob/master/docs/api/player.md):

```python
# MIDI next to audio: a path, a URL or (sample_rate, array)
{"midi": "song.mid", "audio": ["mix.wav", {"src": (44100, vocals), "name": "Vocals", "gain_db": -3}]}

# no MIDI file at all; times are in seconds
{"notes": [{"name": "Lead", "program": 80, "notes": [{"pitch": 60, "start": 0, "end": 0.5, "velocity": 90}]}], "bpm": 120}
```

Arrays have the shape `(samples,)` or `(samples, channels)`. Floats are taken as -1 to 1 and are not normalized, so stems
keep their balance.

## Parameters

| Parameter | Default | |
|---|---|---|
| `layout` | `"tracks+pianoroll"` | `"tracks"`, `"pianoroll"`, `"tracks+pianoroll"` or `"falling"` |
| `theme` | `"auto"` | `"auto"` follows Gradio's light / dark mode. Or `"dark"`, `"light"`, or a dict of [theme tokens](https://github.com/z-huang/MidiLane/blob/master/docs/THEMING.md) |
| `height` | | Pixels. For `"pianoroll"` and `"falling"`, the height of the note area |
| `interactive` | `False` | Lets people upload a MIDI file by click or drag and drop |
| `autoplay` | `False` | Play a new value as soon as it arrives |
| `soundfont` | General MIDI, from a CDN | Path or URL of an SF2, SF3 or DLS file. Give a path if your app must work offline |
| `options` | | Any other JSON option of the [web widget](https://github.com/z-huang/MidiLane/blob/master/docs/api/widget.md), e.g. `{"pianoRoll": {"colorBy": "velocity"}}` |

The volume faders show the level of their track. For plain faders: `options={"tracks": {"meter": False}}`.

`label`, `scale`, `visible`, `elem_id`, `every`, … work as in other components. To change a parameter from an event, return
the component: `return MidiLane(layout="falling")`. The music keeps playing. (`soundfont` can't be changed this way.)

## Streaming

Yield the whole song so far from a generator. What is new is added to the song that plays; playback, mute, solo and volume
stay as they are:

```python
def generate(prompt):
    notes = []
    for note in model.stream(prompt):  # {"pitch": 60, "start": 0, "end": 0.5}
        notes.append(note)
        yield {"notes": [{"name": "Piano", "notes": notes}], "bpm": 120}

prompt.submit(generate, prompt, MidiLane(autoplay=True))
```

- It works with `notes`, with MIDI files or objects, and with audio. New tracks can appear at any step.
- A step continues the song when the notes so far are still there. Only notes at the very end may get longer. If anything
  else changes (other notes, other audio, `bpm`), the song is loaded again from the start.
- When playback catches up with the model it stops, and goes on with the next step (without `autoplay`, if that comes
  within 10 seconds). Each time it stops, `stop` fires.
- Pedals and pitch bends of a MIDI file are not heard while it grows. They are back once it is complete and playback has
  been paused or stopped for a moment.

Audio grows the same way, alone or next to notes. Yield all of it so far; the browser only downloads what is new:

```python
def generate(prompt):
    audio = np.zeros(0, np.float32)
    for chunk in model.stream(prompt):
        audio = np.concatenate([audio, chunk])
        yield {"audio": [{"src": (32000, audio), "name": "Model"}]}
```

- The audio so far must stay the same (tiny rounding differences are fine). If your model changes the last moments of it
  with each step, leave those out until they are final. Don't normalize each step: that changes everything before it.
- Arrays and 16-bit WAV files can grow. Other formats are loaded again at each step.
- Each step saves a WAV file with all audio so far in Gradio's cache. For long audio, yield every few seconds and set
  `gr.Blocks(delete_cache=(3600, 3600))`.

## As an input

Your function gets the path of the MIDI file, or `None` if there is none (nothing uploaded, or only `notes` or audio):

```python
gr.Interface(continue_midi, MidiLane(interactive=True), MidiLane())
```

## Events

`change`, `play`, `pause`, `stop` (the song ended), `upload` and `clear`.

## Good to know

- Players on a page share one synth, and starting one pauses the others.
- Browsers only allow the synth on HTTPS pages and on `localhost`. From another machine, open the app through
  `launch(share=True)`, Hugging Face Spaces or HTTPS, not `http://192.168.…`.
- A new value replaces the old one and rewinds, unless it continues it (see [Streaming](#streaming)).
- A URL is loaded by the visitor's browser, so its server must allow that (CORS).
