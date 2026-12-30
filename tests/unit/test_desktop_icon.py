"""The Windows executable carries the Datara mark, not PyInstaller's default.

The frozen ``datara.exe`` used to ship PyInstaller's stock icon because
``datara.spec`` never passed ``icon=`` to ``EXE(...)`` (odd/tasks/icono-datara.md,
S1). Freezing the app for Windows cannot run on this machine, so what is pinned
here are the three things that *can* be checked from the source tree and that
together make the defect impossible to reintroduce silently:

* the spec still declares an icon on the executable,
* the declared file exists relative to the spec's own directory (PyInstaller
  anchors relative ``icon=`` paths to ``SPECPATH``),
* the ``.ico`` is a valid multi-resolution icon carrying every size Windows
  picks from (taskbar, alt-tab, file explorer).

These are file-reading checks by design: running PyInstaller here would make the
suite minutes long and platform-bound for no extra guarantee.
"""

from __future__ import annotations

import re
import struct
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SPEC_PATH = REPO_ROOT / "datara.spec"

#: Every size Windows selects from depending on where it draws the icon (S3).
REQUIRED_SIZES = (16, 24, 32, 48, 64, 128, 256)

#: The only valid ICO header: reserved=0, type=1 (S5).
_ICO_HEADER = b"\x00\x00\x01\x00"

#: One ICONDIRENTRY, little-endian, per the ICO container.
_ICONDIRENTRY = struct.Struct("<BBBBHHII")

_ICON_ASSIGNMENT = re.compile(r"""icon\s*=\s*["']([^"']+)["']""")


def declared_icon_path(spec_text: str) -> str:
    """The path declared by ``icon=`` in the spec, as written."""
    match = _ICON_ASSIGNMENT.search(spec_text)
    assert match is not None, (
        "datara.spec no longer declares icon= on EXE(...); the frozen exe would "
        "fall back to PyInstaller's default icon."
    )
    return match.group(1)


def read_ico(ico_bytes: bytes) -> list[tuple[int, int, bytes]]:
    """Parse the ICO container into ``(width, height, payload)`` entries.

    Only the container is validated; the payload decoders (PNG/DIB) are left to
    Windows, which is the consumer that matters.
    """
    assert ico_bytes[:4] == _ICO_HEADER, (
        "assets/datara.ico is malformed: expected the ICO header 00 00 01 00, "
        f"got {ico_bytes[:4].hex()!r}."
    )
    _reserved, _type, count = struct.unpack("<HHH", ico_bytes[:6])
    assert count > 0, "assets/datara.ico declares zero images."

    entries: list[tuple[int, int, bytes]] = []
    for index in range(count):
        offset = 6 + index * _ICONDIRENTRY.size
        width, height, _colors, _res, _planes, _bits, size, image_offset = (
            _ICONDIRENTRY.unpack_from(ico_bytes, offset)
        )
        assert image_offset + size <= len(ico_bytes), (
            f"ICO entry {index} points past the end of the file "
            f"(offset={image_offset}, size={size}, file={len(ico_bytes)})."
        )
        assert size > 0, f"ICO entry {index} carries an empty image."
        # 0 encodes 256 in the one-byte width/height fields.
        entries.append((width or 256, height or 256, ico_bytes[image_offset:image_offset + size]))
    return entries


def test_spec_declares_an_icon():
    assert declared_icon_path(SPEC_PATH.read_text(encoding="utf-8"))


def test_declared_icon_exists_relative_to_the_spec():
    relative = declared_icon_path(SPEC_PATH.read_text(encoding="utf-8"))
    resolved = (SPEC_PATH.parent / relative).resolve()
    assert resolved.is_file(), f"declared icon does not exist: {resolved}"


def test_ico_is_wellformed():
    relative = declared_icon_path(SPEC_PATH.read_text(encoding="utf-8"))
    read_ico((SPEC_PATH.parent / relative).read_bytes())


def test_ico_carries_every_size_windows_draws():
    relative = declared_icon_path(SPEC_PATH.read_text(encoding="utf-8"))
    entries = read_ico((SPEC_PATH.parent / relative).read_bytes())
    present = {(width, height) for width, height, _payload in entries}
    missing = [size for size in REQUIRED_SIZES if (size, size) not in present]
    assert not missing, f"assets/datara.ico is missing sizes: {missing}"
