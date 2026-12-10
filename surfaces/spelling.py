"""
Spelling for the writing page: whether a word is spelled right, and what it
might have meant — Hunspell's, through the library the system already has.

The engine underlines the words itself (the profile's spell checking, with
`dictionaries/`); its own menu, which would offer the suggestions, is never
shown (views.py), so the drawer's menu asks here instead.
"""

from __future__ import annotations

import ctypes
import ctypes.util
import os

#: Where the system keeps Hunspell's dictionaries, in the order looked through.
DIRS = ("/usr/share/hunspell", "/usr/share/myspell", "/usr/share/myspell/dicts")
LANG = "en_US"

_lib = None
_handle = None
_tried = False


def _open():
    """The library and a checker for `LANG`, once; None where either is missing."""
    global _lib, _handle, _tried
    if _tried:
        return _handle
    _tried = True
    name = ctypes.util.find_library("hunspell-1.7") or ctypes.util.find_library("hunspell")
    for cand in ([name] if name else []) + ["libhunspell-1.7.so.0", "libhunspell.so"]:
        try:
            _lib = ctypes.CDLL(cand)
            break
        except OSError:
            continue
    if _lib is None:
        return None
    for d in DIRS:
        aff, dic = os.path.join(d, LANG + ".aff"), os.path.join(d, LANG + ".dic")
        if os.path.exists(aff) and os.path.exists(dic):
            _lib.Hunspell_create.restype = ctypes.c_void_p
            _lib.Hunspell_create.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
            _lib.Hunspell_spell.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
            _lib.Hunspell_suggest.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.POINTER(ctypes.c_char_p)), ctypes.c_char_p]
            _lib.Hunspell_free_list.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.POINTER(ctypes.c_char_p)), ctypes.c_int]
            _handle = _lib.Hunspell_create(aff.encode(), dic.encode())
            break
    return _handle


def available() -> bool:
    return _open() is not None


def suggest(word: str, most: int = 6) -> dict:
    """`{known, suggestions}` for one word; known (nothing to offer) where there is no dictionary."""
    h = _open()
    word = (word or "").strip()
    if h is None or not word or len(word) > 64:
        return {"known": True, "suggestions": []}
    raw = word.encode("utf-8")
    if _lib.Hunspell_spell(h, raw):
        return {"known": True, "suggestions": []}
    out = ctypes.POINTER(ctypes.c_char_p)()
    n = _lib.Hunspell_suggest(h, ctypes.byref(out), raw)
    found = [out[i].decode("utf-8", "replace") for i in range(n)]
    if n:
        _lib.Hunspell_free_list(h, ctypes.byref(out), n)
    return {"known": False, "suggestions": found[:most]}
