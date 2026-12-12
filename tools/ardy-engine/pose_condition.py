"""VRMA-space poses -> native ARDY Core27 keyframe conditions.

Only the 20 body channels exported by retarget.py are supported. Root offset
uses the same canonical VRMA skeleton as spec_from_arrays (not avatar world xyz).
"""
import math
import numpy as np
from scipy.spatial.transform import Rotation
from retarget import (VRM_MAP, CORE_JOINTS, CORE_IDX, LEG_SCALE,
                      APP_HIPS_HEIGHT, APP_FOOT_HEIGHT, CORE_REST_FOOT_HEIGHT)


class PoseError(ValueError):
    pass


def _vector(value, size, label):
    if (not isinstance(value, list) or len(value) != size or
            any(type(x) not in (int, float) or not math.isfinite(x) for x in value)):
        raise PoseError(f'{label} must contain {size} finite numbers')
    return np.asarray(value, dtype=np.float64)


def decode_pose(pose):
    if not isinstance(pose, dict) or set(pose) != {'rotations', 'hipsOffset'}:
        raise PoseError('pose requires rotations and hipsOffset')
    rotations = pose['rotations']
    if not isinstance(rotations, dict) or set(rotations) != set(VRM_MAP):
        raise PoseError('rotations must contain all 20 VRMA body bones (identity for absent optional bones)')
    local = np.broadcast_to(np.eye(3), (len(CORE_JOINTS), 3, 3)).copy()
    for bone, (core, _) in VRM_MAP.items():
        q = _vector(rotations[bone], 4, bone)
        if not 0.99 <= np.linalg.norm(q) <= 1.01:
            raise PoseError(f'{bone} quaternion must be normalized (xyzw)')
        local[CORE_IDX[core]] = Rotation.from_quat(q).as_matrix()
    # Unexported Spine2, toes, fingers remain identity. Spine3 local rotation
    # therefore exactly reverses the Spine1 -> Spine3 composite in VRM_MAP.
    p = _vector(pose['hipsOffset'], 3, 'hipsOffset')
    if np.any(np.abs(p) > 10) or not -APP_HIPS_HEIGHT <= p[1] <= 2:
        raise PoseError('hipsOffset outside supported canonical range')
    root = p / LEG_SCALE
    root[1] = (p[1] + APP_HIPS_HEIGHT - APP_FOOT_HEIGHT) / LEG_SCALE + CORE_REST_FOOT_HEIGHT
    return local, root


def pose_keyframes(initial, target, count):
    keys = {}
    if initial is not None:
        keys[0] = decode_pose(initial)
    if target is not None:
        if count < 2:
            raise PoseError('target requires at least two frames')
        keys[count - 1] = decode_pose(target)
    return keys


def build_conditions(model, keys, count, device):
    import torch
    from ardy.constraints import FullBodyConstraintSet
    if list(model.skeleton.bone_order_names) != CORE_JOINTS:
        raise PoseError('pose conditioning requires ARDY Core27 skeleton')
    frames = list(keys)
    local = torch.as_tensor(np.stack([keys[i][0] for i in frames]), dtype=torch.float32, device=device)
    root = torch.as_tensor(np.stack([keys[i][1] for i in frames]), dtype=torch.float32, device=device)
    glob, positions, _ = model.skeleton.fk(local, root)
    constraint = FullBodyConstraintSet(model.skeleton, frame_indices=torch.tensor(frames),
                                       global_joints_positions=positions, global_joints_rots=glob)
    return model.motion_rep.create_conditions_from_constraints_batched(
        [constraint], torch.tensor([count], device=device), to_normalize=True, device=device)


def correct_endpoints(local, root, keys, fps):
    """Apply a tapered residual, not a replacement animation. Native fullbody
    pins constrain joint positions, not every rotation. Make endpoints exact
    after postprocess, preserving the generated motion outside the short fade.
    Inputs are [T,J,3,3], [T,3]."""
    local, root = np.array(local, copy=True), np.array(root, copy=True)
    count = len(root)
    # Disjoint fades even for short clips with both endpoints pinned.
    n = min(max(1, round(fps * .35)), max(1, count // 2))
    for index, (desired, pos) in keys.items():
        correction = (Rotation.from_matrix(desired) * Rotation.from_matrix(local[index]).inv()).as_rotvec()
        delta = pos - root[index]
        direction = 1 if index == 0 else -1
        for step in range(n):
            i = index + direction * step
            u = step / n
            w = 1 - u*u*(3-2*u)
            local[i] = (Rotation.from_rotvec(correction*w) * Rotation.from_matrix(local[i])).as_matrix()
            root[i] += delta*w
        local[index], root[index] = desired, pos
    return local, root
