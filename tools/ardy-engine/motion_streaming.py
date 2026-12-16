"""Native autoregressive chunk generation with explicit runtime dependencies."""
from motion_planning import _resolve_history_frames


def generate_motion_streaming(
    segments: list, steps: int, observed=None, mask=None, on_chunk=None, cfg=2.0,
    progress_base=0.0, progress_span=1.0,
    low_latency=False, cancelled=None, history_frames=None, initial_only=False,
    *, model, torch, device, patch, history, max_window, progress,
):
    """デモと同じチャンク逐次生成。セグメントごとにプロンプトを切り替える。

    バッチAPI (model.__call__) は各チャンクで残り全フレームを処理するため
    長尺で二次関数的に遅くなる。autoregressive_step で「履歴+1ホライズン」だけを
    処理すればコストは長さに比例し、チャンクごとに本当の進捗も取れる。
    プロンプトはチャンク開始フレームが属するセグメントのものを使う (ARDYの
    ストリーミングテキスト条件付けと同じ仕組み)。

    Args:
        segments: [(english_text, num_frames), ...]
    """
    history_frames = _resolve_history_frames(history_frames, patch, history)
    horizon = model.gen_horizon_len
    # Encode only the active segment. Later descriptions must not delay the
    # first playable chunk, and each segment still uses the same full encoder.
    feats = {}
    bounds = []  # セグメント開始フレーム
    acc = 0
    for _, nf in segments:
        bounds.append(acc)
        acc += nf
    num_frames = acc
    motion = None  # 正規化済みハイブリッドモーション [1, T, F]
    while motion is None or motion.shape[1] < num_frames:
        if cancelled and cancelled():
            raise ConnectionAbortedError("generation stream disconnected")
        pos = 0 if motion is None else motion.shape[1]
        seg_idx = max(i for i, b in enumerate(bounds) if b <= pos)
        if seg_idx not in feats:
            feats[seg_idx] = model._encode_text([segments[seg_idx][0]])
        if cancelled and cancelled():
            raise ConnectionAbortedError("generation stream disconnected")
        text_feat, text_pad_mask = feats[seg_idx]
        progress["text"] = segments[seg_idx][0]
        if motion is None:
            hist, hist_len = None, 0
            init_transl = torch.zeros(1, model.motion_rep.nfeats_dict["root_pos"], device=device)
            init_heading = torch.zeros(1, device=device)
        else:
            # セグメント切替直後は履歴を短くして新プロンプトへ素早く遷移させる
            # (長い履歴は直前の動きの慣性が勝ち、テキスト切替が効かない)。
            # 単一セグメントでは従来通り history まで履歴を使う
            frames_since_seg = pos - bounds[seg_idx]
            max_hist = min(history_frames, frames_since_seg + patch * 2)
            hist_len = min(motion.shape[1], max_hist) // patch * patch
            hist_len = max(hist_len, patch)
            hist = motion[:, -hist_len:]
            init_transl, init_heading = None, None
        # 未来領域: 制約 (ウェイポイント等) を先読みさせるための空きトークン。
        # 訓練10秒窓に収める
        remaining = max(0, num_frames - (pos + horizon))
        future_len = min(remaining, max_window - hist_len - horizon)
        future_len = max(0, future_len // patch * patch)
        # Only frame zero is constrained in initial-only mode. Keep its
        # mask, but there are no future constraints to anticipate.
        if low_latency and (mask is None or initial_only):
            future_len = 0
        window_frames = hist_len + horizon + future_len
        # ウェイポイント制約: 窓に対応する区間を切り出し、履歴部分は無効化
        # (デモ GenerationMixin._generate_step と同じ扱い)
        win_mask = win_observed = None
        if mask is not None:
            start = pos - hist_len
            win_mask = mask[:, start:start + window_frames].clone()
            win_observed = observed[:, start:start + window_frames].clone()
            if win_mask.shape[1] < window_frames:  # 終端で足りない分はゼロ埋め
                pad = window_frames - win_mask.shape[1]
                win_mask = torch.nn.functional.pad(win_mask, (0, 0, 0, pad))
                win_observed = torch.nn.functional.pad(win_observed, (0, 0, 0, pad))
            win_mask[:, :hist_len] = 0.0
            win_observed[:, :hist_len] = 0.0
        samples = model.autoregressive_step(
            num_frames=window_frames,
            num_denoising_steps=steps,
            motion_mask=win_mask,
            observed_motion=win_observed,
            cfg_weight=(cfg, 2.0),
            text_feat=text_feat,
            text_pad_mask=text_pad_mask,
            init_history_sequence=hist,
            init_global_translation=init_transl,
            init_first_heading_angle=init_heading,
        )
        new = samples[:, hist_len:]
        # チャンクをセグメント境界に整列: 境界を越えた分は捨てて、
        # 次のチャンクが新セグメントのプロンプトで境界ちょうどから始まるようにする
        next_bound = min((b for b in bounds if b > pos), default=num_frames)
        keep = max(patch, (next_bound - pos) // patch * patch) if next_bound - pos < new.shape[1] else new.shape[1]
        new = new[:, :keep]
        motion = new if motion is None else torch.cat([motion, new], dim=1)
        progress["fraction"] = min(0.99, progress_base + progress_span * motion.shape[1] / num_frames)
        if on_chunk is not None:
            end = min(motion.shape[1], num_frames)
            if end > pos:
                # Invert with the full prefix so root integration keeps its origin.
                on_chunk(motion[:, :end], pos, num_frames)
    return motion[:, :num_frames]
