#!/usr/bin/env python3
"""Generate a real ARDY transition and report endpoint errors via the local API.
Python standard library only. The existing servers must already be running.
"""
import argparse
import json
import math
import os
from pathlib import Path
from urllib.request import Request, urlopen

BONES = ('hips spine chest upperChest neck head leftShoulder leftUpperArm leftLowerArm leftHand '
         'rightShoulder rightUpperArm rightLowerArm rightHand leftUpperLeg leftLowerLeg leftFoot '
         'rightUpperLeg rightLowerLeg rightFoot').split()


def z_rotation(deg):
    half = math.radians(deg)/2
    return [0, 0, math.sin(half), math.cos(half)]


def standing(right_raised=False):
    r = {b: [0,0,0,1] for b in BONES}
    r['leftUpperArm'] = z_rotation(-80)
    r['rightUpperArm'] = z_rotation(-60 if right_raised else 80)
    return {'rotations': r, 'hipsOffset':[0,0,0]}


def request(url, body, timeout, token=''):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = Request(url, data=json.dumps(body).encode(), headers=headers)
    with urlopen(req, timeout=timeout) as response:
        return response.read()


def xyz_quat(deg):
    # Intrinsic XYZ (Three.js Euler default): qx * qy * qz.
    x,y,z = [math.radians(v)/2 for v in deg]
    a,b,c = math.cos(x),math.cos(y),math.cos(z)
    d,e,f = math.sin(x),math.sin(y),math.sin(z)
    return [d*b*c+a*e*f, a*e*c-d*b*f, a*b*f+d*e*c, a*b*c-d*e*f]


def report_endpoint_error(spec, pose, index):
    errors = []
    for bone in BONES:
        q = xyz_quat(spec['tracks'][bone][index]['r'])
        dot = abs(sum(x*y for x,y in zip(q,pose['rotations'][bone])))
        errors.append(math.degrees(2*math.acos(min(1,dot))))
    root_error = math.dist(spec['hips'][index]['p'],pose['hipsOffset'])
    print(f'endpoint {index}: max angular error {max(errors):.4f} deg; hip error {root_error:.6f} m')
    return max(errors), root_error


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--url',default='http://127.0.0.1:8787/v1')
    ap.add_argument('--token', default=os.environ.get('TEXT_TO_MOTION_API_TOKEN', ''),
                    help='Bearer token (default: TEXT_TO_MOTION_API_TOKEN environment variable)')
    ap.add_argument('--output',default='pose-transition')
    ap.add_argument('--initial-pose',type=Path)
    ap.add_argument('--target-pose',type=Path)
    ap.add_argument('--prompt',default='Slowly lower the raised right arm and stand comfortably with both arms relaxed at the sides.')
    ap.add_argument('--duration',type=float,default=4)
    ap.add_argument('--timeout',type=float,default=300)
    args=ap.parse_args()
    initial=json.loads(args.initial_pose.read_text()) if args.initial_pose else standing(True)
    target=json.loads(args.target_pose.read_text()) if args.target_pose else standing()
    url=args.url.rstrip('/')
    body={'engine':'ardy','planner':'none','use_jev':False,'format':'json', 'prompt':args.prompt,
          'duration':args.duration,'initialPose':initial,'targetPose':target}
    result=json.loads(request(url+'/motions',body,args.timeout,args.token))
    spec=result['spec']
    if spec.get('poseConstraints') != {'initial': True, 'target': True, 'method': 'ardy-fullbody'}:
        raise RuntimeError('pose-conditioned engine response missing')
    report_endpoint_error(spec,initial,0);report_endpoint_error(spec,target,-1)
    print("Endpoint errors are diagnostic; native ARDY does not guarantee exact matches.")
    Path(args.output+'.json').write_text(json.dumps(spec,ensure_ascii=False,indent=2))
    data=request(url+'/vrma',spec,args.timeout,args.token)
    if data[:4] != b'glTF': raise RuntimeError('invalid VRMA')
    Path(args.output+'.vrma').write_bytes(data)
    print('Saved:',args.output+'.json',args.output+'.vrma')

if __name__=='__main__': main()
