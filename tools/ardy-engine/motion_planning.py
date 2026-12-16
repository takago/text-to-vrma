"""Motion request planning without model, HTTP, or GPU state."""
import re

AUTO_MAX_DURATION = 60.0
MAX_DURATION = 3600.0
JP_SEQUENCE_RE = re.compile(r"てから|それから|そのあと|その後|、そして|。そして|、次に|。次に")

def estimate_duration(english: str, original: str | None) -> float:
    """プロンプト内容からモーション長 (秒) を推定する。"""
    t = english.lower()
    base = 5.0
    # 連続動作 (「〜してから〜」等) は接続表現の数だけ延長
    seq = len(re.findall(r"\b(then|after that|afterwards|next|followed by)\b|,| and ", t))
    base += 3.0 * min(seq, 6)
    # 移動・リズム系はサイクルを見せるため長めに
    if re.search(r"danc|run|jog|walk|march|stroll|wander|sneak|stagger", t):
        base += 4.0
    if re.search(r"in a circle|around|back and forth|repeatedly|keep", t):
        base += 3.0
    if re.search(r"slowly|slow|gradually", t):
        base += 2.0
    # 単発ジェスチャは短く
    if seq == 0 and re.search(r"^\s*(a person )?(wave|bow|nod|clap|salute|point)s?\b", t):
        base = 3.5
    return max(3.0, min(AUTO_MAX_DURATION, base))



def _locomotion_speed(english: str) -> float:
    """テキストから移動速度 (m/s) を推定する。経路制約のペース配分に使う。"""
    t = english.lower()
    if re.search(r"run|dash|sprint", t):
        return 2.5
    if re.search(r"jog", t):
        return 1.8
    if re.search(r"skip|hop", t):
        return 1.4
    if re.search(r"sneak|crawl|tip.?toe|creep|stagger", t):
        return 0.5
    return 1.0



def waypoint_duration(waypoints, speed: float = 1.0) -> float:
    """経由地の合計距離から所要時間を見積もる (開始1秒+移動+停止余白2秒)。"""
    prev, dist = (0.0, 0.0), 0.0
    for w in waypoints:
        p = (float(w["x"]), float(w["z"]))
        dist += ((p[0] - prev[0]) ** 2 + (p[1] - prev[1]) ** 2) ** 0.5
        prev = p
    return max(4.0, min(MAX_DURATION, dist / speed + 3.0))



def _resolve_history_frames(value, patch, default):
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, int) or not 4 <= value <= 80 or value % patch:
        raise ValueError(f"historyFrames must be an integer from 4 to 80, divisible by {patch}")
    return value



def _split_japanese_sequence(text: str):
    """日本語の連続動作表現を分割する。分割できなければ [text] を返す。"""
    parts = []
    rest = text
    while True:
        m = JP_SEQUENCE_RE.search(rest)
        if not m:
            break
        head = rest[: m.end()].rstrip("、。 ")
        if head:
            parts.append(head)
        rest = rest[m.end():].lstrip("、。 ")
    if rest.strip():
        parts.append(rest.strip())
    return parts if len(parts) > 1 else [text]



def resolve_segments(text, duration, segments_req, *, fps, patch, translate):
    """リクエストを [(english, num_frames), ...] と表示名に正規化する。"""
    if segments_req:
        segments, originals = [], []
        for seg in segments_req[:12]:
            seg_text = str(seg.get("text", "")).strip()
            if not seg_text:
                continue
            english, original = translate(seg_text)
            seg_dur = seg.get("duration") or estimate_duration(english, original)
            nf = max(patch, int(float(seg_dur) * fps) // patch * patch)
            segments.append((english, nf))
            originals.append(original or english)
        if not segments:
            raise ValueError("segments に有効なテキストがありません")
        # 合計が安全上限を超える場合のみ比例縮小する (通常は指定どおり)
        total = sum(nf for _, nf in segments)
        max_frames = int(MAX_DURATION * fps)
        if total > max_frames:
            ratio = max_frames / total
            segments = [(en, max(patch, int(nf * ratio) // patch * patch)) for en, nf in segments]
        name = " / ".join(en for en, _ in segments)
        return segments, name, None
    # GPT計画なしでも「〜してから」等の連続動作はセグメント分割する
    parts = _split_japanese_sequence(text.strip())
    if len(parts) > 1 and duration is None:
        return resolve_segments(text, None, [{"text": p} for p in parts],
                                fps=fps, patch=patch, translate=translate)
    english, original = translate(text.strip())
    if duration is None:
        duration = estimate_duration(english, original)
        print(f"auto duration: {duration:.1f}s for '{english[:50]}'", flush=True)
    # 下限は0.1秒 (実際は下の num_frames が最小PATCHフレーム=約0.2秒に丸める)
    duration = max(0.1, min(MAX_DURATION, float(duration)))
    num_frames = max(patch, int(duration * fps) // patch * patch)
    return [(english, num_frames)], english, original



def _apply_motion_context(segments, context):
    """Add bounded acting qualities, never a selected gesture or a new action.

    The motion descriptions remain primary. Only validated categorical/numeric
    evidence may add a quality that is not already stated in that segment.
    """
    info = {"bodyApplied": False, "fields": [], "segmentsApplied": 0}
    if not isinstance(context, dict):
        return segments, info
    confidences = context.get("confidences")
    confidences = confidences if isinstance(confidences, dict) else {}

    def number(value):
        return (isinstance(value, (int, float)) and not isinstance(value, bool)
                and 0 <= value <= 1)

    def reliable(name):
        score = confidences.get(name, context.get("confidence", 0))
        uncertain = context.get("uncertain_fields", [])
        return number(score) and score >= 0.55 and name not in (uncertain if isinstance(uncertain, list) else [])

    # These describe execution qualities, not an action library. Missing,
    # neutral, or uncertain evidence leaves the requested motion untouched.
    patterns = {
        "emotion": r"\b(happy|happi\w*|joy\w*|sad\w*|angry|angril\w*|anger|surpris\w*|fear\w*|afraid|embarrass\w*|confus\w*|excit\w*|affection\w*|disgust\w*|calm\w*|neutral|emotion\w*)\b",
        "energy": r"\b(energetic\w*|vigorous\w*|forceful\w*|gentl\w*|soft\w*|tired|exhaust\w*|exertion|relax\w*|intense\w*|powerful\w*|delicate\w*)\b",
        "scale": r"\b(small\w*|large\w*|big|wide\w*|broad\w*|narrow\w*|tiny|subtle\w*|amplitude|compact\w*|exaggerat\w*)\b",
        "tempo": r"\b(slow\w*|fast\w*|quick\w*|rapid\w*|brisk\w*|rush\w*|gradual\w*|hurri\w*|unhurried\w*|steady|pace|tempo|speed)\b",
    }
    emotion = context.get("emotion")
    emotions = {"joy", "sadness", "anger", "surprise", "fear", "embarrassment",
                "confusion", "excitement", "affection", "disgust"}
    result = []
    used = set()
    for index, (text, frames) in enumerate(segments):
        hints, fields = [], []
        if (index == 0 and isinstance(emotion, str) and emotion in emotions
                and reliable("emotion") and reliable("intensity")
                and number(context.get("emotion_intensity"))
                and context["emotion_intensity"] >= 0.15
                and not re.search(patterns["emotion"], text, re.I)):
            # Jev's emotion describes the start, not a later dramatic change.
            intensity = context["emotion_intensity"]
            strength = "subtle" if intensity < 0.4 else "moderate" if intensity < 0.7 else "strong"
            hints.append("initial " + strength + " " + emotion)
            fields.extend(["emotion", "emotion_intensity"])
        energy = context.get("movement_energy")
        if reliable("energy") and number(energy) and not re.search(patterns["energy"], text, re.I):
            if energy < 0.3:
                hints.append("low exertion")
                fields.append("movement_energy")
            elif energy > 0.7:
                hints.append("energetic execution")
                fields.append("movement_energy")
        scale = context.get("movement_scale")
        if (isinstance(scale, str) and scale in {"small", "large"} and reliable("scale")
                and not re.search(patterns["scale"], text, re.I)):
            hints.append("compact movement" if scale == "small" else "broad movement")
            fields.append("movement_scale")
        tempo = context.get("tempo")
        if (isinstance(tempo, str) and tempo in {"slow", "fast"} and reliable("tempo")
                and not re.search(patterns["tempo"], text, re.I)):
            hints.append("unhurried tempo" if tempo == "slow" else "brisk tempo")
            fields.append("tempo")
        if hints:
            text = text.rstrip() + " Acting quality: " + ", ".join(hints) + "."
            info["segmentsApplied"] += 1
            used.update(fields)
        result.append((text, frames))
    info["fields"] = sorted(used)
    info["bodyApplied"] = bool(used)
    return result, info
