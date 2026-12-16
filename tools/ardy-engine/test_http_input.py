import io
from email.message import Message
import unittest
from http_input import RequestError, read_json_object


class InputTests(unittest.TestCase):
    def parse(self, body, lengths=None, transfer=None, limit=32):
        headers = Message()
        for length in lengths if lengths is not None else [str(len(body))]:
            headers['Content-Length'] = length
        if transfer:
            headers['Transfer-Encoding'] = transfer
        return read_json_object(headers, io.BytesIO(body), limit)

    def test_valid_objects(self):
        self.assertEqual(self.parse(b'{"text":"wave"}'), {'text': 'wave'})
        self.assertEqual(self.parse(b''), {})

    def test_rejects_invalid_requests(self):
        for body, lengths, transfer in [(b'{}', ['-1'], None), (b'{}', ['2','2'], None),
                (b'{}', ['3'], None), (b'{}', ['2'], 'chunked'), (b'[]', None, None),
                (b'null', None, None), (b'{', None, None), (b'\xff', None, None)]:
            with self.subTest(body=body, lengths=lengths, transfer=transfer):
                with self.assertRaises(RequestError) as exc:
                    self.parse(body, lengths, transfer)
                self.assertEqual(exc.exception.status, 400)

    def test_oversized_before_read(self):
        with self.assertRaises(RequestError) as exc:
            self.parse(b'', ['10000000'])
        self.assertEqual(exc.exception.status, 413)
