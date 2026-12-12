# API request examples / APIリクエスト例

These JSON files contain no credentials. See [Japanese README](../README.md) or [English README](../README_EN.md) for curl commands and Python endpoint tests.

- `basic.request.json`: Japanese prompt, 3 seconds.
- `arm-transition.request.json`: raised right arm to standing, 4 seconds.
- `A.request.json`: supine get-up, no target, 6 seconds.
- `B.request.json`: supine to standing, 6 seconds.
- `C.request.json`: prone to standing, 6 seconds.

Pose data and prompts match `tools/pose-conditioned-smoke.py` and `tools/pose-getup-test.py`; the examples request direct binary VRMA output instead of JSON for endpoint-error diagnostics. Exact endpoint matches are not guaranteed. Generation results may vary. The lying poses are synthetic approximations, not measured contact poses.
