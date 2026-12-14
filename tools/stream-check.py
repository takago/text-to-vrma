#!/usr/bin/env python3
"""Time the first playable ARDY chunk and save the validated final GLB."""
import argparse
import base64
import json
import os
from pathlib import Path
import time
from urllib.request import Request, urlopen

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url', default='http://127.0.0.1:8787/v1/motions')
parser.add_argument('--steps', type=int, choices=range(1, 11), default=4)
parser.add_argument('--seed', type=int, default=42)
parser.add_argument('--poses', choices=['initial','target','both'], help='Use the arm transition example')
parser.add_argument('--low-latency', action='store_true')
parser.add_argument('--output', type=Path, required=True)
args = parser.parse_args()
headers = {'Content-Type': 'application/json', 'Accept': 'application/x-ndjson'}
token = os.environ.get('TEXT_TO_MOTION_API_TOKEN')
if token:
    headers['Authorization'] = 'Bearer ' + token
payload = dict(engine='ardy', planner='none', use_jev=False, format='vrma',
               stream=True, steps=args.steps, seed=args.seed, low_latency=args.low_latency,
               continuous=True, segments=[dict(text='Walk forward', duration=4),
                   dict(text='Stop and wave the right hand', duration=3),
                   dict(text='Bow politely', duration=3)])
if args.poses:
    sample = json.loads((Path(__file__).resolve().parents[1] / 'examples/arm-transition.request.json').read_text())
    del payload['segments']
    payload.update(prompt=sample['prompt'],duration=6)
    for key in ('initial','target'):
        if args.poses in (key,'both'):
            payload[key+'Pose'] = sample[key+'Pose']
started = time.monotonic()
frames = count = 0
total = None
with urlopen(Request(args.url, json.dumps(payload).encode(), headers), timeout=300) as r:
    if r.headers.get_content_type() != 'application/x-ndjson':
        raise SystemExit('Expected NDJSON. Check the server version.')
    for line in r:
        event = json.loads(line)
        kind = event['type']
        elapsed = time.monotonic() - started
        if kind == 'meta':
            total = event['numFrames']
            if args.poses:
                flags = event.get('poseConstraints', {})
                if any(flags.get(k) != (k+'Pose' in payload) for k in ('initial','target')):
                    raise SystemExit('Missing pose confirmation')
                print('poseConstraints',flags)
        elif kind == 'chunk' and event['index'] == count and event['startFrame'] == frames:
            frames += len(event['hips'])
            count += 1
            print(f'{elapsed:.3f}s  chunk {count}  {frames}/{total} frames', flush=True)
        elif kind == 'final' and frames and frames == total:
            data = base64.b64decode(event['vrma_base64'], validate=True)
            if data[:4] != b'glTF' or int.from_bytes(data[8:12], 'little') != len(data):
                raise SystemExit('Invalid GLB')
            args.output.write_bytes(data)
            print(f'{elapsed:.3f}s  final  {args.output}')
            break
        else:
            raise SystemExit(event.get('error', 'Invalid stream sequence'))
    else:
        raise SystemExit('Incomplete stream')
