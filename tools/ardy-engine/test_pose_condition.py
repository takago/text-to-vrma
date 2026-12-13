import sys
import types
import unittest
from unittest.mock import patch
import numpy as np
from scipy.spatial.transform import Rotation
from retarget import CORE_JOINTS, VRM_MAP, CORE_IDX, spec_from_arrays
from pose_condition import decode_pose, pose_keyframes, build_conditions, PoseError


def pose(offset=(0, 0, 0)):
    rng = np.random.default_rng(5)
    return {'rotations': {b: Rotation.from_rotvec(rng.normal(0, .3, 3)).as_quat().tolist() for b in VRM_MAP},
            'hipsOffset': list(offset)}

# FK using hierarchy shared with exported VRMA mapping; unused Core channels
# only affect positions/rotations of unexported endpoints.
def fake_fk(local):
    out = local.copy()
    for bone, (core, parent) in VRM_MAP.items():
        if parent:
            out[CORE_IDX[core]] = out[CORE_IDX[VRM_MAP[parent][0]]] @ local[CORE_IDX[core]]
    return out


class PoseTests(unittest.TestCase):
    def test_roundtrip_retarget(self):
        p = pose((.2, -.3, -.1))
        local, root = decode_pose(p)
        spec = spec_from_arrays(fake_fk(local)[None], root[None], 20, 'test')
        np.testing.assert_allclose(spec['hips'][0]['p'], p['hipsOffset'], atol=1e-4)
        for bone, quat in p['rotations'].items():
            actual = Rotation.from_euler('XYZ', spec['tracks'][bone][0]['r'], degrees=True)
            self.assertLess((actual.inv()*Rotation.from_quat(quat)).magnitude(), .0003, bone)

    def test_invalid_input(self):
        for bad in [None, {}, {'rotations':{}, 'hipsOffset':[0,0,0]},
                    {**pose(), 'hipsOffset':[0,float('nan'),0]},
                    {**pose(), 'hipsOffset':[0,False,0]},
                    {**pose(), 'rotations':{**pose()['rotations'],'head':[0,0,0,0]}}]:
            with self.subTest(bad=bad), self.assertRaises(PoseError):
                decode_pose(bad)

    def test_keyframes_support_optional_endpoints(self):
        initial, target = pose((.1, -.3, 0)), pose((0, 0, .3))
        for a, b, expected in [(None, None, []), (initial, None, [0]),
                                (None, target, [39]), (initial, target, [0, 39])]:
            with self.subTest(expected=expected):
                keys = pose_keyframes(a, b, 40)
                self.assertEqual(list(keys), expected)
                for index, source in [(0, a), (39, b)]:
                    if source is not None:
                        for actual, wanted in zip(keys[index], decode_pose(source)):
                            np.testing.assert_allclose(actual, wanted)
        with self.assertRaises(PoseError):
            pose_keyframes(None, target, 1)

    def test_native_conditions_receive_fk_and_frame_indices(self):
        import torch
        calls = {}
        class Constraint:
            def __init__(self, skeleton, **kwargs): calls.update(kwargs)
        def fk(local, root):
            calls['local'] = local
            return local, root[:,None,:].expand(-1,27,-1), None
        def create(cs, lengths, **kw):
            calls['lengths'] = lengths.tolist()
            calls['kw'] = kw
            return 'observed','mask'
        skeleton=types.SimpleNamespace(bone_order_names=CORE_JOINTS, fk=fk)
        model=types.SimpleNamespace(skeleton=skeleton, motion_rep=types.SimpleNamespace(create_conditions_from_constraints_batched=create))
        keys=pose_keyframes(pose(),pose((0,-.2,0)),40)
        with patch.dict(sys.modules, {'ardy':types.ModuleType('ardy'), 'ardy.constraints':types.SimpleNamespace(FullBodyConstraintSet=Constraint)}):
            self.assertEqual(build_conditions(model,keys,40,'cpu'),('observed','mask'))
            self.assertEqual(calls['frame_indices'].tolist(),[0,39])
            self.assertEqual(calls['global_joints_positions'].shape,(2,27,3))
            self.assertEqual(calls['global_joints_rots'].shape,(2,27,3,3))
            self.assertEqual(calls['lengths'],[40])
            self.assertTrue(calls['kw']['to_normalize'])
            skeleton.bone_order_names=['bad']
            with self.assertRaises(PoseError): build_conditions(model,keys,40,'cpu')


    def test_generate_spec_preserves_native_postprocess(self):
        import ast, threading, time, torch
        from pathlib import Path
        tree = ast.parse(Path(__file__).with_name('server.py').read_text())
        fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'generate_spec')
        calls = []
        native_local = torch.eye(3).repeat(1, 40, 27, 1, 1)
        native_root = torch.zeros(1, 40, 3)
        native_root[0, :, 1] = .95
        # Deliberately different from the requested endpoints, including the
        # first and last frames. The native postprocessor's result must survive.
        processed_local = native_local.clone()
        processed_local[0, :, CORE_IDX['LeftLeg']] = torch.tensor(
            Rotation.from_euler('x', np.linspace(12, 32, 40)[:, None], degrees=True).as_matrix(), dtype=torch.float32)
        processed_root = native_root.clone()
        processed_root[0, :, 1] += .04

        def conditions(model, keys, count, device):
            calls.append(('native', list(keys), count))
            return 'observed', 'mask'

        def generate(segments, steps, observed, mask, *args, **kw):
            calls.append(('generate', observed, mask))
            return 'latent'

        def inverse(motion, **kw):
            return {'local_rot_mats': native_local.clone(),
                    'root_positions': native_root.clone(), 'foot_contacts': torch.zeros(1, 40, 4)}

        def fk(local, root, skeleton):
            return torch.from_numpy(np.stack([fake_fk(l.numpy()) for l in local[0]]))[None], None, None

        def postprocess(local, root, contacts, skeleton):
            calls.append(('postprocess',))
            torch.testing.assert_close(local, native_local)
            torch.testing.assert_close(root, native_root)
            return {'local_rot_mats': processed_local.clone(), 'root_positions': processed_root.clone(),
                    'global_rot_mats': fk(processed_local, processed_root, skeleton)[0]}

        ns = dict(torch=torch, np=np, time=time, PATCH=4, HISTORY=40, FPS=20, DEVICE='cpu', NUM_BASE_STEPS=8,
                  ARGS=types.SimpleNamespace(arm_spread=6), GEN_LOCK=threading.Lock(), PROGRESS={},
                  PoseError=PoseError, pose_keyframes=pose_keyframes, build_conditions=conditions,
                  post_process_motion=postprocess,
                  _resolve_history_frames=lambda *a:40, _resolve_segments=lambda *a:([('one',20),('two',20)],'test',None),
                  _apply_motion_context=lambda s,c:(s,{}), _generate_motion_streaming=generate,
                  model=types.SimpleNamespace(skeleton=None,motion_rep=types.SimpleNamespace(inverse=inverse)),
                  fk=fk,to_numpy=lambda o:{k:v.numpy() for k,v in o.items()},spec_from_arrays=spec_from_arrays)
        exec(compile(ast.Module(body=[fn],type_ignores=[]),'server.py','exec'),ns)
        def stitch(*args, **kwargs):
            calls.append(('stitch',))
            return native_local[0].numpy(), native_root[0].numpy(), np.zeros((40, 4))

        ns['_generate_stitched'] = stitch
        for mode in (True, False, None):
            calls.clear()
            result = ns['generate_spec']('test', continuous=mode, postprocess=False)
            self.assertEqual(calls[0][0], 'generate' if mode else 'stitch')
            self.assertIs(result.get('continuous'), mode)
        for initial, target, frames in [(pose((0,-.3,0)), pose(), [0,39]),
                                        (pose((0,-.3,0)), None, [0]),
                                        (None, pose(), [39])]:
            for enabled in (True, False):
                with self.subTest(frames=frames, postprocess=enabled):
                    calls.clear()
                    spec=ns['generate_spec']('test', initial_pose=initial,target_pose=target,postprocess=enabled)
                    expected_calls=[('native',frames,40),('generate','observed','mask')]
                    if enabled: expected_calls.append(('postprocess',))
                    self.assertEqual(calls,expected_calls)
                    self.assertEqual(spec['poseConstraints'], {'initial': initial is not None,
                                     'target': target is not None, 'method': 'ardy-fullbody'})
                    self.assertFalse(spec['loop'])
                    local, root = (processed_local, processed_root) if enabled else (native_local, native_root)
                    expected = spec_from_arrays(fk(local, root, None)[0].numpy(), root.numpy(), 20, 'test')
                    self.assertEqual(spec['tracks'], expected['tracks'])
                    self.assertEqual(spec['hips'], expected['hips'])
                    self.assertFalse(ns['PROGRESS']['active'])

if __name__ == '__main__': unittest.main()
