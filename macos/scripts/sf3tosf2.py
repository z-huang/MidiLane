#!/usr/bin/env python3
"""Convert an SF3 SoundFont (Ogg Vorbis samples) to SF2 (16-bit PCM), which Apple's MIDISynth can load.

usage: sf3tosf2.py in.sf3 out.sf2      (needs ffmpeg on PATH)

SF3 layout (MuseScore): shdr start/end are byte offsets of each sample's Ogg stream in the smpl chunk, loop points
are frame offsets relative to the sample start, and sampleType has bit 0x10 set.
"""
import os, struct, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

def chunks(data, off, end):
    while off + 8 <= end:
        cid, size = data[off:off + 4], struct.unpack_from("<I", data, off + 4)[0]
        yield cid, off + 8, size
        off += 8 + size + (size & 1)

def decode(ogg: bytes) -> bytes:
    """Decode one sample. The PCM starts at the stream's first sample (`skip_manual`: ffmpeg would otherwise drop
    128 frames at the start, shifting every loop point) and ends at the last page's granule position (the true
    length; the last packet decodes to more)."""
    r = subprocess.run(["ffmpeg", "-v", "error", "-flags2", "+skip_manual", "-f", "ogg", "-i", "pipe:0",
                        "-f", "s16le", "-ac", "1", "pipe:1"], input=ogg, capture_output=True, check=True)
    last = ogg.rfind(b"OggS")
    frames = struct.unpack_from("<q", ogg, last + 6)[0] if last >= 0 else -1
    return r.stdout[:frames * 2] if frames > 0 else r.stdout

MARGIN = 8  # frames the SF2 spec wants before a loop's start and after its end

def loop_margins(raw: bytes, ls: int, le: int):
    """Give a loop at least MARGIN real frames on both sides. Apple's MIDISynth interpolates past the loop points and
    crashed reading outside a sample whose loop touched its edge (`KERN_INVALID_ADDRESS`, ~25 % of launches): zero
    frames go in before an early loop start, and the frames after a late loop end continue the loop (a copy of the
    frames after the loop start), so the wrap stays seamless."""
    if le - ls < 2:
        return raw, ls, le  # no loop
    if ls < MARGIN:
        pad = MARGIN - ls
        raw = b"\0" * (pad * 2) + raw
        ls, le = ls + pad, le + pad
    frames = len(raw) // 2
    if frames - le < MARGIN:
        tail = b""
        while len(tail) < MARGIN * 2:
            tail += raw[ls * 2:le * 2]
        raw = raw[:le * 2] + tail[:MARGIN * 2]
    return raw, ls, le

def main(src, dst):
    data = open(src, "rb").read()
    assert data[:4] == b"RIFF" and data[8:12] == b"sfbk", "not a SoundFont"
    lists = {}
    for cid, off, size in chunks(data, 12, len(data)):
        if cid == b"LIST":
            lists[data[off:off + 4]] = (off + 4, off + size)
    info_off, info_end = lists[b"INFO"]
    sdta_off, sdta_end = lists[b"sdta"]
    pdta_off, pdta_end = lists[b"pdta"]
    smpl = next(data[o:o + s] for c, o, s in chunks(data, sdta_off, sdta_end) if c == b"smpl")
    pdta = [(c, bytearray(data[o:o + s])) for c, o, s in chunks(data, pdta_off, pdta_end)]
    shdr = next(b for c, b in pdta if c == b"shdr")
    n = len(shdr) // 46 - 1  # last record is the EOS terminator
    recs = [list(struct.unpack_from("<20sIIIIIbbHH", shdr, i * 46)) for i in range(n)]
    jobs = [smpl[r[1]:r[2]] if r[9] & 0x10 else None for r in recs]
    with ThreadPoolExecutor(os.cpu_count() or 4) as ex:
        pcm = list(ex.map(lambda j: decode(j) if j is not None else None, jobs))
    out = bytearray()
    for i, r in enumerate(recs):
        if pcm[i] is None:  # already PCM (start/end/loops are absolute frames)
            raw = smpl[r[1] * 2:r[2] * 2]
            ls, le = r[3] - r[1], r[4] - r[1]
        else:
            raw = pcm[i]
            ls, le = r[3], r[4]
        frames = len(raw) // 2
        le = max(0, min(le, frames))
        ls = max(0, min(ls, le))
        raw, ls, le = loop_margins(raw, ls, le)
        start = len(out) // 2
        frames = len(raw) // 2
        out += raw + b"\0" * 92  # 46 zero frames after each sample (spec)
        r[1], r[2], r[3], r[4] = start, start + frames, start + ls, start + le
        r[9] &= ~0x10
        struct.pack_into("<20sIIIIIbbHH", shdr, i * 46, *r)
    info = bytearray()
    for c, o, s in chunks(data, info_off, info_end):
        body = bytearray(data[o:o + s])
        if c == b"ifil":
            body = bytearray(struct.pack("<HH", 2, 1))
        info += c + struct.pack("<I", len(body)) + body + (b"\0" if len(body) & 1 else b"")

    def lst(kind, body):
        return b"LIST" + struct.pack("<I", 4 + len(body)) + kind + body
    sdta = b"smpl" + struct.pack("<I", len(out)) + out
    pd = b"".join(c + struct.pack("<I", len(b)) + b for c, b in pdta)
    body = b"sfbk" + lst(b"INFO", info) + lst(b"sdta", sdta) + lst(b"pdta", pd)
    tmp = dst + ".tmp"
    with open(tmp, "wb") as f:
        f.write(b"RIFF" + struct.pack("<I", len(body)) + body)
    os.replace(tmp, dst)
    print(f"{n} samples, {len(out) / 1048576:.1f} MB PCM → {dst}")

if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
