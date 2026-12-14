"""Keep ARDY's explicitly placed LLM2Vec encoder on its chosen device.

The Linux installer uses pip install -e. Patch only the known source in
that checkout, including when an existing Docker volume is reused.
"""
import hashlib
import os
from pathlib import Path
import sys
import tempfile

# nv-tlabs/ardy 693f74d13b3d04a0a22ce127ee79c929dd89756b
ORIGINAL = "e3f78a9e931b2b4fea29b625b9570d1c45f71941c4104706b46ba0edc5b63436"
PATCHED = "909bb0f1a3b937f8ff838dd306235e391ad60d6e6c33bb1d00a976816466a2ed"


def apply(root):
    path = Path(root) / "ardy/ardy/model/llm2vec/llm2vec.py"
    raw = path.read_bytes()
    source = raw.replace(b"\r\n", b"\n")
    digest = hashlib.sha256(source).hexdigest()
    if digest == PATCHED:
        return
    if digest != ORIGINAL:
        raise ValueError(f"Unexpected LLM2Vec source: {path}. Check the ARDY revision and local edits.")
    updated = source.replace(
        b"        if device is None:\n",
        b"        # text-to-vrma: respect explicit placement even on multi-GPU hosts.\n"
        b"        explicit_device = device is not None\n"
        b"        if not explicit_device:\n", 1,
    ).replace(
        b"if torch.cuda.device_count() <= 1:",
        b"if explicit_device or torch.cuda.device_count() <= 1:", 1,
    )
    if hashlib.sha256(updated).hexdigest() != PATCHED:
        raise ValueError("Unexpected LLM2Vec patch result")
    if b"\r\n" in raw:
        updated = updated.replace(b"\n", b"\r\n")
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        replacement = Path(tmp) / path.name
        replacement.write_bytes(updated)
        replacement.chmod(path.stat().st_mode & 0o777)
        os.replace(replacement, path)
    print("ARDY: patched LLM2Vec to honor explicit device placement", flush=True)


if __name__ == "__main__":
    try:
        apply(sys.argv[1])
    except (OSError, ValueError) as exc:
        sys.exit(f"ARDY device patch failed: {exc}")
