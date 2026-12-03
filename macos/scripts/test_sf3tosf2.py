"""python3 scripts/test_sf3tosf2.py: regression tests for the SF3 → SF2 converter's loop margins."""
import os, struct, sys, unittest
sys.path.insert(0, os.path.dirname(__file__))
from sf3tosf2 import MARGIN, loop_margins

def pcm(*v): return struct.pack(f"<{len(v)}h", *v)
def frames(b): return list(struct.unpack(f"<{len(b) // 2}h", b))

class LoopMargins(unittest.TestCase):
    # Regression: loops touching a sample's edge crashed Apple's MIDISynth render thread (reads outside the sample).
    def test_loop_ending_at_the_last_frame_continues_the_loop(self):
        raw = pcm(*range(1, 21))  # 20 frames, loop 12..20 (end = last frame)
        out, ls, le = loop_margins(raw, 12, 20)
        f = frames(out)
        self.assertEqual((ls, le), (12, 20))
        self.assertEqual(len(f) - le, MARGIN)
        self.assertEqual(f[le:], f[ls:ls + MARGIN])  # seamless wrap

    def test_short_loop_is_repeated_into_the_margin(self):
        out, ls, le = loop_margins(pcm(*range(1, 13)), 9, 12)  # 3-frame loop at the end
        f = frames(out)
        self.assertEqual(f[le:], [10, 11, 12, 10, 11, 12, 10, 11])

    def test_loop_starting_at_the_first_frame_gets_leading_frames(self):
        out, ls, le = loop_margins(pcm(*range(1, 41)), 2, 30)
        self.assertEqual(ls, MARGIN)
        self.assertEqual(frames(out)[ls], 3)  # same loop data, shifted
        self.assertEqual(le - ls, 28)

    def test_unlooped_and_roomy_samples_are_unchanged(self):
        raw = pcm(*range(1, 41))
        self.assertEqual(loop_margins(raw, 0, 0), (raw, 0, 0))
        self.assertEqual(loop_margins(raw, 10, 30), (raw, 10, 30))

if __name__ == "__main__":
    unittest.main()
