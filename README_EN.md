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

## Quick Linux installation (NVIDIA GPU / NF4)

On Linux (e.g. Linux Mint or Ubuntu), prepare a working NVIDIA driver (`nvidia-smi`) and Git (`sudo apt install git` on Mint/Ubuntu if needed). Run as a regular user, not root. Model downloads require network access and substantial disk space.

```bash
cd ~
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
bash install.sh
```

The installer prepares Node.js/npm (downloads official Node.js 22 into user storage only if needed), npm dependencies, ARDY, NF4 dependencies, model caches and API settings, then enables and starts a systemd user service. It reuses a working ARDY environment and existing caches. GPU drivers are not installed by this script.

For a **new installation** intended for clients on another machine, use `bash install.sh --host 0.0.0.0 --port 8787 --ardy_port 2337` instead. The installer generates a random API token in a private `.env`; only explicitly supplied network settings are changed on existing installations. The default API URL is `http://127.0.0.1:8787/v1`. Use the server's address for LAN clients and configure the token from `.env`. Restrict access, use TLS on untrusted networks, and never expose ARDY port 2337 or publish credentials.

After model loading completes:

```bash
bash check.sh
bash check.sh --generate  # English smoke test; writes test.vrma without overwriting
```

For manual operation, use `bash install.sh --no-service`, then `bash start.sh`. Stop an existing service with `systemctl --user stop text-to-vrma` before updating or reinstalling. See [setup details](docs/fork-setup.md) for manual standard-encoder setup and pip troubleshooting. The new end-to-end installer has not yet been tested on GPU hardware.

## systemd user service (Linux)

The default installer already registers the service. If you used `--no-service` or set up the server manually, stop any manually launched servers and run as your regular user (no sudo):

```bash
bash install-service.sh
```

The installer uses the actual checkout directory and the Node.js/npm paths from your current shell. It installs, enables and starts `text-to-vrma.service`; rerunning it updates the unit and restarts the service.

```bash
systemctl --user status text-to-vrma
journalctl --user -u text-to-vrma -f
systemctl --user restart text-to-vrma
systemctl --user stop text-to-vrma
systemctl --user start text-to-vrma
```

To start before login and keep running after logout, optionally enable lingering:

```bash
sudo loginctl enable-linger "$USER"
```

API credentials remain in the existing `.env` file and are not written into the unit. Shell environment variables are not automatically inherited. For ARDY startup options such as `ARDY_ROOT` or `ARDY_TEXT_ENCODER`, use `systemctl --user edit text-to-vrma`, for example:

```ini
[Service]
Environment=ARDY_TEXT_ENCODER=standard
```

Restart after editing. To remove the installed service:

```bash
bash uninstall-service.sh
```

Source files, models, `.env`, systemd overrides and lingering settings are retained. Rerun the installer after moving the checkout or changing Node.js versions. Actual systemd startup has not yet been tested on hardware.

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
