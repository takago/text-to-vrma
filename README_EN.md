# Text-to-VRMA — Pose-conditioned fork

[日本語](README.md) | [Upstream documentation](docs/upstream/INDEX.md)

This is a fork of [Text-to-VRMA by Kirakun0328](https://github.com/Kirakun0328/text-to-vrma), based on v1.1.10. Many thanks to the original author, the NVIDIA ARDY team, and the developers of the related technologies.

This fork extends the original project with the following features:

- Motion generation conditioned on initial (`initialPose`) and target (`targetPose`) poses
- Reduced VRAM usage through an NF4-quantized text encoder
- Automated Linux server installation and systemd service setup

External applications such as [FusionVRM](https://github.com/takago/FusionVRM) can use the HTTP API.

## 1. Install as a service

For Linux (e.g. Mint or Ubuntu) with a working NVIDIA driver and Git. Run as a regular user.

```bash
cd ~
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
bash install.sh --host 0.0.0.0 --port 8787 --key YOUR_API_TOKEN
```

Replace `YOUR_API_TOKEN` with a strong token of your choice. Omit `--key` to generate a token on a fresh install or retain the existing token on updates. Command-line tokens may remain in shell history or process arguments.

The installer prepares dependencies and models and enables and starts the systemd user service. **Both Text-to-VRMA and ARDY start automatically; no separate ARDY startup is needed.** Initial model downloads require network access and sufficient disk space.

```text
Client → Text-to-VRMA API (:8787) → ARDY (127.0.0.1:2337)
```

Remote clients use the server's IP address. Users are responsible for authentication, access restrictions and TLS when exposing the service. For local-only access, use `--host 127.0.0.1`.

## 2. Test

```bash
bash check.sh
```

Replace `YOUR_API_TOKEN` with `TEXT_TO_MOTION_API_TOKEN` from `.env`. Never publish your actual token.

```bash
curl --fail-with-body \
    http://127.0.0.1:8787/v1/motions \
    -H "Authorization: Bearer YOUR_API_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{
        "prompt": "Cross the arms in front of the chest while laughing.",
        "engine": "ardy",
        "planner": "none",
        "format": "vrma",
        "duration": 3,
        "use_jev": false
    }' \
    -o test.vrma
```

On success, play `test.vrma` in FusionVRM or another VRMA player. Japanese prompts require the translator.

## 3. Generate pose-conditioned motions

`initialPose` and `targetPose` optionally specify the starting and ending poses. [Sample JSON requests](examples/) are included.

| Sample | Motion |
|---|---|
| `arm-transition` | Lower the raised right arm |
| `A` | Get up from supine (no target) |
| `B` | Supine to standing |
| `C` | Prone to standing |

Example: generate B.vrma from the repository root.

```bash
curl --fail-with-body \
    http://127.0.0.1:8787/v1/motions \
    -H "Authorization: Bearer YOUR_API_TOKEN" \
    -H "Content-Type: application/json" \
    --data-binary @examples/B.request.json \
    -o B.vrma
```

Change the filenames to generate A or C. Results may vary. See [pose conditioning API details](docs/pose-conditioned-motion.md).

### Generate and verify with Python

A/B/C originated as test cases generated using `tools/pose-getup-test.py`.

```bash
python3 tools/pose-getup-test.py --token YOUR_API_TOKEN
```

The script performs the following steps:

1. Define the initial and target poses in Python (no target for A).
2. Send the JSON request to `/v1/motions` to generate motion with ARDY.
3. Check endpoint errors in bone rotations and hips position against the requested poses.
4. Send the motion data to `/v1/vrma` to convert it to VRMA.
5. Save the request JSON, motion JSON, and VRMA in `getup-tests/`.

Python defines the poses, calls the API, and verifies the results; ARDY generates the motion itself. The bundled JSON requests also allow generation using curl alone.

## 4. Manage the service

| Action | Command |
|---|---|
| Status | `systemctl --user status text-to-vrma` |
| Logs | `journalctl --user -u text-to-vrma -f` |
| Stop | `systemctl --user stop text-to-vrma` |
| Start | `systemctl --user start text-to-vrma` |
| Restart | `systemctl --user restart text-to-vrma` |
| Remove service | `bash uninstall-service.sh` |

For startup before login, run `sudo loginctl enable-linger "$USER"`.

## 5. Other options

Run `bash install.sh --help` for all installation options.

Manual startup (stop any existing service first):

```bash
bash install.sh --no-service
bash start.sh
```

Update:

```bash
systemctl --user stop text-to-vrma
git pull --ff-only
bash install.sh
```

Existing API tokens are retained unless `--key` is specified. See [detailed setup](docs/fork-setup.md) for more options.

## 6. License and notes

The upstream [MIT license](LICENSE) is retained. See [third-party notices](THIRD_PARTY_NOTICES.md) for separate model and other terms. Model weights are not bundled. See [upstream documentation](docs/upstream/INDEX.md) for original features.

NF4 and A/B/C get-up motions were tested on the original modified runtime. The automated public installer has not yet been tested on a fresh GPU environment.
