"""Bounded HTTP JSON body parsing independent of ARDY and model weights."""
import json


class RequestError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def read_json_object(headers, stream, limit):
    if headers.get('Transfer-Encoding'):
        raise RequestError(400, 'Transfer-Encoding is not supported')
    lengths = headers.get_all('Content-Length', [])
    if len(lengths) > 1:
        raise RequestError(400, 'Invalid Content-Length')
    length = lengths[0].strip() if lengths else '0'
    if not length.isascii() or not length.isdecimal() or len(length) > 12:
        raise RequestError(400, 'Invalid Content-Length')
    size = int(length)
    if size > limit:
        raise RequestError(413, 'request too large')
    body = stream.read(size)
    if len(body) != size:
        raise RequestError(400, 'Incomplete request body')
    try:
        result = json.loads(body or b'{}')
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise RequestError(400, 'Invalid JSON body') from exc
    if not isinstance(result, dict):
        raise RequestError(400, 'Expected JSON object')
    return result
