"""Run with ARDY_ROOT pointing to an original or patched Linux installation."""
import ast
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, Mock

from pin_llm2vec import apply

REL = Path("ardy/ardy/model/llm2vec/llm2vec.py")


class PlacementTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / REL
        self.path.parent.mkdir(parents=True)

    def test_unknown_file_is_preserved(self):
        self.path.write_bytes(b"local edits")
        with self.assertRaises(ValueError):
            apply(self.root)
        self.assertEqual(self.path.read_bytes(), b"local edits")

    @unittest.skipUnless(os.environ.get("ARDY_ROOT"), "requires ARDY checkout")
    def test_multi_gpu_dispatch(self):
        self.path.write_bytes((Path(os.environ["ARDY_ROOT"]) / REL).read_bytes())
        apply(self.root)
        stamp = self.path.stat().st_mtime_ns
        apply(self.root)
        self.assertEqual(stamp, self.path.stat().st_mtime_ns)
        # Execute the installed encode method without weights or a CUDA runtime.
        tree = ast.parse(self.path.read_text())
        method = next(n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef) and n.name == "encode")
        torch, mp, np = Mock(), MagicMock(), Mock()
        torch.cat.return_value = MagicMock()
        torch.cuda.device_count.return_value = 2
        torch.cuda.is_available.return_value = True
        np.argsort.return_value = [0]
        scope = dict(torch=torch, mp=mp, np=np, trange=lambda *args, **kw: range(*args), tqdm=Mock())
        exec("from __future__ import annotations\n" + ast.unparse(method), scope)
        encoder = Mock()
        encoder._text_length.return_value = 5
        for device in ("cuda:0", "cuda:1", "cpu", None):
            with self.subTest(device=device):
                encoder.reset_mock()
                mp.reset_mock()
                scope["encode"](encoder, ["hello"], device=device, show_progress_bar=False)
                if device is None:
                    mp.get_context.assert_called_once_with("spawn")
                else:
                    mp.get_context.assert_not_called()
                    encoder.to.assert_called_once_with(device)
                    self.assertEqual(encoder._encode.call_args.kwargs["device"], device)


if __name__ == "__main__":
    unittest.main()
