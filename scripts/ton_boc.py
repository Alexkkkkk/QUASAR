#!/usr/bin/env python3
"""Minimal TON Bag-of-Cells reader and cell representation hash (stdlib only).

Purpose: recompute a contract's code hash from the BOC that a public endpoint
returns, so a `code_hash` recorded in `docs/gate6/signer-enforcement.json` is
checked against the live chain instead of being trusted as typed text.

Only what is needed for that job is implemented: header parsing, cell
descriptors with their inline child depths/hashes, and the representation hash
of the root cell (see "Bag of Cells" and `Cell` hashing in the TON spec).
"""

from __future__ import annotations

import hashlib
import struct

MAGIC = b"\xb5\xee\x9c\x72"


class BocError(ValueError):
    """Raised when bytes are not a Bag of Cells this reader understands."""


def _sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def parse_boc(blob: bytes) -> tuple[list[dict], int]:
    """Parse a standard BOC into raw cells and the root cell index."""
    if not isinstance(blob, (bytes, bytearray)):
        raise BocError("expected bytes")
    blob = bytes(blob)
    if len(blob) < 10 or blob[:4] != MAGIC:
        raise BocError("not a TON Bag of Cells (bad magic)")
    flags = blob[4]
    has_idx = (flags >> 7) & 1
    has_crc32c = (flags >> 6) & 1
    size = flags & 0b111
    if size == 0:
        raise BocError("illegal cell/root count width (size=0)")
    off_bytes = blob[5]
    if off_bytes == 0:
        raise BocError("illegal offset width (off_bytes=0)")

    def take(pos: int, width: int, what: str) -> tuple[int, int]:
        chunk = blob[pos : pos + width]
        if len(chunk) != width:
            raise BocError(f"truncated header while reading {what}")
        return int.from_bytes(chunk, "big"), pos + width

    pos = 6
    cells_num, pos = take(pos, size, "cells count")
    roots_num, pos = take(pos, size, "roots count")
    _absent, pos = take(pos, size, "absent count")
    tot_cells_size, pos = take(pos, off_bytes, "cells size")
    if cells_num == 0 or roots_num == 0:
        raise BocError("BOC declares no cells or no roots")
    root_index, pos = take(pos, size, "root index")
    if root_index >= cells_num:
        raise BocError("root index is out of range")
    if has_idx:
        pos += cells_num * off_bytes
    data_start = pos

    cursor = data_start
    cells: list[dict] = []
    for index in range(cells_num):
        if cursor + 2 > len(blob):
            raise BocError(f"truncated descriptor for cell {index}")
        d1 = blob[cursor]
        d2 = blob[cursor + 1]
        cursor += 2
        refs = d1 >> 1
        exotic = d1 & 1
        bits = (d2 // 2) * 8 + (d2 % 2) * 4
        data_len = (d2 + 1) // 2
        data = blob[cursor : cursor + data_len]
        if len(data) != data_len:
            raise BocError(f"truncated data for cell {index}")
        cursor += data_len
        depths: list[int] = []
        child_hashes: list[str] = []
        # In a BOC each reference is serialized as depth (2 bytes) followed by
        # hash (32 bytes); the two run interleaved per reference, not in blocks.
        for _ in range(refs):
            chunk = blob[cursor : cursor + 2]
            if len(chunk) != 2:
                raise BocError(f"truncated ref depth for cell {index}")
            depths.append(int.from_bytes(chunk, "big"))
            cursor += 2
            h = blob[cursor : cursor + 32]
            if len(h) != 32:
                raise BocError(f"truncated ref hash for cell {index}")
            child_hashes.append(h.hex())
            cursor += 32
        cells.append(
            {
                "index": index,
                "d1": d1,
                "d2": d2,
                "depth": 1 + max(depths) if depths else 0,
                "bits": bits,
                "data": data,
                "refs": refs,
                "exotic": exotic,
                "depths": depths,
                "child_hashes": child_hashes,
                "hash": cell_hash(d1, d2, data, depths, child_hashes),
            }
        )

    consumed = cursor - data_start
    if consumed != tot_cells_size:
        raise BocError(f"cells area is {consumed} bytes, header declares {tot_cells_size}")
    if has_crc32c and len(blob) < cursor + 4:
        raise BocError("BOC declares crc32c but the trailer is truncated")
    return cells, root_index


def _special_hash(d1: int, d2: int) -> str | None:
    """Representation-hash special cases from the BOC spec."""
    if d1 == 0 and d2 == 0:  # no refs, no data
        return _sha256(b"\x00")
    if d1 == 2 and d2 == 0:  # exactly one ref, no data
        return _sha256(b"\x01")
    return None


def cell_hash(d1: int, d2: int, data: bytes, depths: list[int], child_hashes: list[str]) -> str:
    """Representation hash of one cell, using its inline child metadata."""
    special = _special_hash(d1, d2)
    if special is not None:
        return special
    payload = bytearray((d1, d2))
    payload += data
    for depth in depths:
        payload += struct.pack(">H", depth)
    for child in child_hashes:
        payload += bytes.fromhex(child)
    return _sha256(bytes(payload))


def boc_root_hash(blob: bytes) -> str:
    """Representation hash of the BOC root cell, as `code_hash` is defined."""
    cells, root_index = parse_boc(blob)
    return cells[root_index]["hash"]


def boc_root_depth(blob: bytes) -> int:
    """Depth of the root cell; useful as a cheap shape sanity check."""
    cells, root_index = parse_boc(blob)
    return cells[root_index]["depth"]
