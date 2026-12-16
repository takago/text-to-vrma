"""Planning tests use no model weights or server arguments."""
import pytest
from motion_planning import (estimate_duration, resolve_segments, waypoint_duration,
                             _resolve_history_frames, _split_japanese_sequence)


def resolve(text, duration=None, segments=None, translate=lambda text: (text, None)):
    return resolve_segments(text, duration, segments, fps=20, patch=4, translate=translate)


def test_default_and_explicit_duration():
    assert resolve("wave")[0] == [("wave", 68)]
    assert resolve("walk", 1.13)[0] == [("walk", 20)]
    assert estimate_duration("walk around slowly", None) == 14


def test_japanese_sequence_and_explicit_duration():
    text = "歩いてから手を振る"
    assert _split_japanese_sequence(text) == ["歩いてから", "手を振る"]
    assert len(resolve(text)[0]) == 2
    assert resolve(text, 2)[0] == [(text, 40)]


def test_translation_and_segment_timing():
    seen = []
    def translate(text):
        seen.append(text)
        return "wave", text
    assert resolve("unused", segments=[{"text": "手を振る", "duration": 2}], translate=translate) == ([("wave", 40)], "wave", None)
    assert seen == ["手を振る"]
    with pytest.raises(ValueError):
        resolve("unused", segments=[{"text": " "}])


def test_timing_limits():
    assert resolve("walk", 9000)[0] == [("walk", 72000)]
    assert waypoint_duration([{"x": 3, "z": 4}], 1) == 8
    assert _resolve_history_frames(None, 4, 40) == 40
    for invalid in (True, 0, 5, 84, 4.0):
        with pytest.raises(ValueError):
            _resolve_history_frames(invalid, 4, 40)
