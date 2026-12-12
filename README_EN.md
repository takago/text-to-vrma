# Text-to-VRMA — Pose-conditioned fork

[日本語](README.md) | [Upstream documentation](docs/upstream/INDEX.md)

This repository is a fork of [Text-to-VRMA by Kirakun0328](https://github.com/Kirakun0328/text-to-vrma), based on version 1.1.10.

We sincerely thank Kirakun0328 for developing and open-sourcing the original project, the NVIDIA ARDY team, and the developers of the related technologies that make this work possible.

This fork extends [NVIDIA ARDY](https://github.com/nv-tlabs/ardy) motion generation with initial and target pose conditioning for applications such as [FusionVRM](https://github.com/takago/FusionVRM). It can also be used independently through its HTTP API.

## Fork additions

- Optional `initialPose` and `targetPose` constraints.
- ARDY full-body conditioning and endpoint correction.
- Linux launcher for the ARDY and Text-to-VRMA API servers.
- Selectable NF4 text encoder for NVIDIA CUDA.
- Pose-conditioning and get-up motion test scripts.

The web UI, LLM keyframe generation, ordinary ARDY generation and VRMA export originate from upstream. See the original project for those features; not all upstream functionality has been retested in this fork.

## Linux setup

Prepare Node.js 22, npm and a Python environment. NF4 requires NVIDIA CUDA. An existing ARDY environment can be reused; fresh setup requires large model downloads.

```bash
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
npm ci
bash tools/ardy-engine/install_linux.sh
ARDY_ROOT="${ARDY_ROOT:-${XDG_DATA_HOME:-$HOME/.local/share}/text-to-vrma/ardy-engine}"
"$ARDY_ROOT/venv/bin/python" -m pip install bitsandbytes
cp -n .env.example .env
chmod 600 .env
bash start.sh
```

The launcher defaults to NF4. Use `ARDY_TEXT_ENCODER=standard bash start.sh` for the standard encoder. Fresh installation and the standard encoder route have not been tested on hardware during public-source preparation.

The API defaults to `http://127.0.0.1:8787/v1`. For remote access, configure `HOST` and `TEXT_TO_MOTION_API_TOKEN` in `.env`, restrict access and use TLS. Never publish `.env` or real tokens. Do not expose ARDY's internal port 2337.

```bash
curl http://127.0.0.1:2337/health
```

Check `status: ok` and `poseConstraintsSupported: true`. See [setup details](docs/fork-setup.md).

## Pose conditioning API

`POST /v1/motions` accepts optional `initialPose` and `targetPose` with `engine: ardy`. Each pose contains `rotations` (20 local unit quaternions `[x,y,z,w]`, relative to the VRMA T-pose) and `hipsOffset` (a translation in meters relative to the 0.9 m reference hip height). Coordinates are Y-up, +Z forward and +X left.

Use `format: vrma` for binary VRMA output or `format: json` for JSON. Use `planner: none` to avoid external LLM planning. See the [Japanese README example](README.md#姿勢制約api) and [API details](docs/pose-conditioned-motion.md) for the bone list, conversion and constraints.

## Tests and limitations

```bash
python3 tools/pose-conditioned-smoke.py
python3 tools/pose-getup-test.py
```

If authentication is enabled, set the `TEXT_TO_MOTION_API_TOKEN` environment variable. The get-up test creates A (supine, no target), B (supine to standing), and C (prone to standing) VRMA files under `getup-tests/`.

All three motions and automatic recovery in FusionVRM v0.22.6, including recovery from a bridge pose, were tested on the original modified runtime. The repackaged public configuration has not yet been retested on hardware. Exact endpoints do not guarantee natural intermediate motion or foot contact.

Pose conditioning is for non-streaming ARDY generation; streaming and simultaneous waypoint conditioning are unsupported. Looping is disabled for conditioned generation. Finger, toe, physics-bone and world-coordinate matching is not guaranteed.

## Credits and licenses

Thanks to Kirakun0328 (Kiratchi), the NVIDIA ARDY developers, and the developers of the libraries and models used by this project. The upstream copyright notice and [MIT license](LICENSE) are preserved. Model weights and sample avatars are governed by separate terms; see [third-party notices](THIRD_PARTY_NOTICES.md). ARDY and text encoder weights are not bundled.

Original README files are preserved in the [upstream documentation archive](docs/upstream/INDEX.md).
