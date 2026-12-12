# Text-to-VRMA — Pose-conditioned fork

[日本語](README.md) | [Upstream documentation](docs/upstream/INDEX.md)

This repository is a fork of [Text-to-VRMA by Kirakun0328](https://github.com/Kirakun0328/text-to-vrma), based on version 1.1.10.

We sincerely thank Kirakun0328 for developing and open-sourcing the original project, the NVIDIA ARDY team, and the developers of the related technologies that make this work possible.

This fork extends [NVIDIA ARDY](https://github.com/nv-tlabs/ardy) motion generation with initial and target pose conditioning for applications such as [FusionVRM](https://github.com/takago/FusionVRM). It can also be used independently through its HTTP API.

## 1. Quick setup as a service (recommended)

For Linux (e.g. Mint or Ubuntu) with a working NVIDIA driver (`nvidia-smi`) and Git. Run as a regular user. Model downloads require network access and substantial disk space.

### 1-1. Install

```bash
cd ~
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
bash install.sh
```

For clients on another computer, replace the last line with `bash install.sh --host 0.0.0.0`.

The installer prepares dependencies, downloads models, creates API settings and enables and starts the systemd user service. No separate service installation is required.

### 1-2. Test

After model loading completes:

```bash
bash check.sh
bash check.sh --generate
```

The second command generates a VRMA using an English prompt and writes `test.vrma` without overwriting an existing file.

### 1-3. Generate VRMA with curl

Replace `YOUR_API_TOKEN` with `TEXT_TO_MOTION_API_TOKEN` from `.env`. Adjust the URL for a remote host or custom port. Never share the actual token.

```bash
curl --fail-with-body \
    http://127.0.0.1:8787/v1/motions \
    -H "Authorization: Bearer YOUR_API_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{
        "prompt": "笑いながら胸の前で腕を組む．",
        "engine": "ardy",
        "planner": "none",
        "format": "vrma",
        "duration": 3,
        "use_jev": false
    }' \
    -o test.vrma
```

This writes a three-second motion to `test.vrma` (overwriting it). Play it in FusionVRM or another VRMA player. Japanese input requires the translator. Do not use the output as VRMA if curl reports an HTTP error.

### 1-4. Connect your client

| Setting | Value |
|---|---|
| API base URL | `http://127.0.0.1:8787/v1` |
| API token | `TEXT_TO_MOTION_API_TOKEN` in `.env` |

For remote clients, replace `127.0.0.1` with the server address. Restrict access and use TLS on untrusted networks. Never expose the internal ARDY port or publish credentials.

### 1-5. Start before login (optional)

```bash
sudo loginctl enable-linger "$USER"
```

This also keeps the user service running after logout.

## 2. Manage the service

| Action | Command |
|---|---|
| Status | `systemctl --user status text-to-vrma` |
| Logs | `journalctl --user -u text-to-vrma -f` |
| Stop | `systemctl --user stop text-to-vrma` |
| Start | `systemctl --user start text-to-vrma` |
| Restart | `systemctl --user restart text-to-vrma` |
| Remove service | `bash uninstall-service.sh` |

Removing the service retains source files, models, `.env`, systemd overrides and lingering settings.

## 3. Customize host and ports

```bash
bash install.sh --host 0.0.0.0 --port 8787 --ardy_port 2337
```

Defaults: API host `127.0.0.1`, API port `8787`, internal ARDY port `2337`. ARDY binds to loopback. Existing `.env` settings are retained except explicitly supplied network options. Stop any existing service first.

## 4. Run manually without a service

```bash
bash install.sh --no-service
bash start.sh
```

Stop with Ctrl+C. To register a service later, stop manual servers and run `bash install-service.sh`. Stop an existing service before manual operation.

## 5. Update

```bash
cd ~/text-to-vrma
systemctl --user stop text-to-vrma
git pull --ff-only
bash install.sh
```

Stop manually launched servers before updating too. Existing settings and model caches are retained. See [detailed setup](docs/fork-setup.md) for advanced configuration, standard encoder setup and pip troubleshooting (`--clean-pip`). The end-to-end installer and systemd startup have not yet been tested on GPU hardware.

## 6. Fork additions and API

- Optional `initialPose` and `targetPose` constraints.
- ARDY full-body conditioning and endpoint correction.
- Linux launcher for the ARDY and Text-to-VRMA API servers.
- Selectable NF4 text encoder for NVIDIA CUDA.
- Pose-conditioning and get-up motion test scripts.

The web UI, LLM keyframe generation, ordinary ARDY generation and VRMA export originate from upstream. See the original project for those features; not all upstream functionality has been retested in this fork.

### Pose conditioning API

`POST /v1/motions` accepts optional `initialPose` and `targetPose` with `engine: ardy`. Each pose contains `rotations` (20 local unit quaternions `[x,y,z,w]`, relative to the VRMA T-pose) and `hipsOffset` (a translation in meters relative to the 0.9 m reference hip height). Coordinates are Y-up, +Z forward and +X left.

Use `format: vrma` for binary VRMA output or `format: json` for JSON. Use `planner: none` to avoid external LLM planning. See the [Japanese README example](README.md) and [API details](docs/pose-conditioned-motion.md) for the bone list, conversion and constraints.

## 7. Tests and limitations

### 7-1. Generate pose-conditioned motions with curl

The [examples/](examples/) directory contains JSON requests matching the test scripts' poses, prompts and durations. Run from the repository root.

| JSON | Motion | Duration |
|---|---|---|
| `basic.request.json` | Cross arms | 3 s |
| `arm-transition.request.json` | Lower raised right arm (both endpoints) | 4 s |
| `A.request.json` | Supine get-up (no target) | 6 s |
| `B.request.json` | Supine to standing | 6 s |
| `C.request.json` | Prone to standing | 6 s |

Generate the arm transition and then A/B/C. Enter the API token without echoing it.

```bash
read -rsp 'API token: ' TOKEN; echo
mkdir -p getup-tests
for name in arm-transition A B C; do
    curl --fail-with-body \
        http://127.0.0.1:8787/v1/motions \
        -H "Authorization: Bearer $TOKEN" \
        -H "Content-Type: application/json" \
        --data-binary "@examples/$name.request.json" \
        -o "getup-tests/$name.vrma" || break
done
unset TOKEN
```

Outputs are saved in `getup-tests/` (existing names are overwritten). The JSON requests use `format: vrma` to return binary VRMA directly. Generation is stochastic; identical constraints do not guarantee identical motion.

### 7-2. Check endpoint errors with Python

```bash
read -rsp 'API token: ' TEXT_TO_MOTION_API_TOKEN; echo
export TEXT_TO_MOTION_API_TOKEN
python3 tools/pose-conditioned-smoke.py
python3 tools/pose-getup-test.py
unset TEXT_TO_MOTION_API_TOKEN
```

If authentication is enabled, set the `TEXT_TO_MOTION_API_TOKEN` environment variable. The get-up test creates A (supine, no target), B (supine to standing), and C (prone to standing) VRMA files under `getup-tests/`.

All three motions and automatic recovery in FusionVRM v0.22.6, including recovery from a bridge pose, were tested on the original modified runtime. The repackaged public configuration has not yet been retested on hardware. Exact endpoints do not guarantee natural intermediate motion or foot contact.

Pose conditioning is for non-streaming ARDY generation; streaming and simultaneous waypoint conditioning are unsupported. Looping is disabled for conditioned generation. Finger, toe, physics-bone and world-coordinate matching is not guaranteed.

## 8. Credits and licenses

Thanks to Kirakun0328 (Kiratchi), the NVIDIA ARDY developers, and the developers of the libraries and models used by this project. The upstream copyright notice and [MIT license](LICENSE) are preserved. Model weights and sample avatars are governed by separate terms; see [third-party notices](THIRD_PARTY_NOTICES.md). ARDY and text encoder weights are not bundled.

Original README files are preserved in the [upstream documentation archive](docs/upstream/INDEX.md).
