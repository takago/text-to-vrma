# Text-to-VRMA — Pose-conditioned fork

[日本語](README.md) | [Upstream documentation](docs/upstream/INDEX.md)

This is a fork of [Text-to-VRMA by Kirakun0328](https://github.com/Kirakun0328/text-to-vrma), based on v1.1.10. Many thanks to the original author, the NVIDIA ARDY team, and the developers of the related technologies.

This fork extends the original project with the following features:

- Motion generation conditioned on initial (`initialPose`) and target (`targetPose`) poses
- Reduced VRAM usage through an NF4-quantized text encoder
- Automated Linux server installation and systemd service setup
- Docker Compose deployment

External applications such as [FusionVRM](https://github.com/takago/FusionVRM) can use the HTTP API.

## 1. Install with Docker Compose (recommended)

Requires Linux, Git, NVIDIA drivers, NVIDIA Container Toolkit and Docker Compose 2.30 or newer.

```bash
cd ~
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
```

Create `.env` with a strong token of your choice:

```ini
HOST=0.0.0.0
PORT=8787
TEXT_TO_MOTION_API_TOKEN=YOUR_API_TOKEN
```

```bash
chmod 600 .env
docker compose up -d --build
docker compose logs -f
```

**Text-to-VRMA and ARDY start automatically in one container.** Dependencies and models are downloaded on first launch. The Python environment and model cache persist in a named volume. ARDY stays internal at 127.0.0.1:2337.

Remote clients use the host's IP address. Manage authentication, access restrictions and TLS yourself; set `HOST=127.0.0.1` for local-only access. Stop any existing systemd deployment first. The Docker image targets the ARDY HTTP API and does not include the GUI or Codex CLI.

## 2. Test

```bash
docker compose ps
```

Once the container is healthy, replace `YOUR_API_TOKEN` with `TEXT_TO_MOTION_API_TOKEN` from `.env`. Never publish your actual token.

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

`initialPose` and `targetPose` optionally specify the starting and ending poses. [Sample JSON requests](examples/) are included. Generation uses native ARDY conditioning and postprocessing without custom endpoint correction; exact endpoint matches are not guaranteed.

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
3. Report endpoint errors in bone rotations and hips position against the requested poses (diagnostic only; nonzero errors do not fail the test).
4. Send the motion data to `/v1/vrma` to convert it to VRMA.
5. Save the request JSON, motion JSON, and VRMA in `getup-tests/`.

Python defines the poses, calls the API, and verifies the results; ARDY generates the motion itself. The bundled JSON requests also allow generation using curl alone.

## 4. Service management

```bash
docker compose ps
docker compose logs -f
docker compose stop
docker compose up -d
```

Update with `git pull --ff-only` followed by `docker compose up -d --build`. Use `docker compose down` to remove the container while retaining the cache; `down -v` also deletes the models and Python environment.

## 5. Native Linux installation

The existing systemd user service remains available. Do not run both deployments on the same port.

```bash
bash install.sh --host 0.0.0.0 --port 8787 --key YOUR_API_TOKEN
```

See [native setup](docs/fork-setup.md).

## 6. License and notes

The upstream [MIT license](LICENSE) is retained. See [third-party notices](THIRD_PARTY_NOTICES.md) for separate model and other terms. Model weights are not bundled. See [upstream documentation](docs/upstream/INDEX.md) for original features.

NF4 and A/B/C get-up motions were tested on the original modified runtime. The automated public installer has not yet been tested on a fresh GPU environment.

GPU execution of the Docker deployment has not yet been tested.
