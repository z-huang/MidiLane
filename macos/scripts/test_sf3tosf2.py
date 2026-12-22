"""python3 scripts/test_sf3tosf2.py: regression test for the SF3 → SF2 converter (needs ffmpeg)."""
import os, struct, sys, unittest
sys.path.insert(0, os.path.dirname(__file__))
from sf3tosf2 import chunks, decode

SF3 = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../demo/public/soundfonts/GeneralUserGS.sf3")

# name, frames, index, 6 frames from there, last 6 frames: as the web player decodes them (× 32768).
# Samples with 256 and 512 frame short blocks, and ones ffmpeg cuts at the end by default.
WEB = [
    ('Accordion-A#2', 13847, 1000, [-5536, -3423, -1485, 257, 1866, 3333], [12747, 10309, 7996, -1118, -1185, -1418]),
    ('Agogo-xt', 1585, 1000, [-615, 856, -3604, 4424, 251, 1040], [-249, -228, -147, -102, -85, -110]),
    ('Bone Crunch', 12026, 1000, [-6082, -6347, -5579, -3654, -2260, -2795], [43, 68, 23, -57, -96, -17]),
    ('Celeste-A4', 7344, 1000, [-7629, -8006, -8325, -8483, -8459, -8141], [-1199, -551, 101, 727, 1372, 1977]),
    ('Fretless Bass-D3', 14369, 1000, [28328, 28556, 28735, 28822, 28919, 28881], [-4591, -3906, -3144, -2360, -1495, -589]),
]

class Decode(unittest.TestCase):
    # Regression: samples came out 128 or 256 frames late, off their loop points, so looped notes sounded different.
    def test_frames_match_the_web_player(self):
        data = open(SF3, "rb").read()
        found = {}
        for cid, off, size in chunks(data, 12, len(data)):
            if cid == b"LIST":
                found.update({c: (o, s) for c, o, s in chunks(data, off + 4, off + size)})
        smpl, (at, size) = found[b"smpl"][0], found[b"shdr"]
        records = {}
        for i in range(size // 46 - 1):
            r = struct.unpack_from("<20sII", data, at + i * 46)
            records[r[0].split(b"\0")[0].decode("latin1")] = data[smpl + r[1]:smpl + r[2]]
        for name, count, index, middle, end in WEB:
            pcm = decode(records[name])
            frames = struct.unpack(f"<{len(pcm) // 2}h", pcm)
            self.assertEqual(len(frames), count, name)
            for got, want in zip(frames[index:index + 6] + frames[-6:], middle + end):
                self.assertAlmostEqual(got, want, delta=2, msg=name)

if __name__ == "__main__":
    unittest.main()
