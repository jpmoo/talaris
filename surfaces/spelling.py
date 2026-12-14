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
import locale
import os

#: Words added from the menu ("Add to dictionary"), one a line: known on this machine from then on.
WORDS = os.path.join((os.environ.get("XDG_CONFIG_HOME") or "").strip() or os.path.expanduser("~/.config"), "talaris", "dictionary.txt")
#: Where the system keeps Hunspell's dictionaries, in the order looked through.
DIRS = ("/usr/share/hunspell", "/usr/share/myspell", "/usr/share/myspell/dicts")
#: The dictionary used where the system's language has none (or says none, as C does).
FALLBACK = "en_US"


def _languages() -> list[str]:
    """The system's language as Hunspell names its dictionaries ("en_GB"), then the fallback."""
    try:
        name = (locale.getlocale()[0] or "").split("@")[0]
    except ValueError:
        name = ""
    return [name, FALLBACK] if name and name not in ("C", "POSIX", FALLBACK) else [FALLBACK]


_lib = None
_handle = None
_tried = False


def _open():
    """The library and a checker for the system's language (`_languages`), once; None where either is missing."""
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
    found = ((os.path.join(d, lang + ".aff"), os.path.join(d, lang + ".dic")) for lang in _languages() for d in DIRS)
    for aff, dic in found:
        if os.path.exists(aff) and os.path.exists(dic):
            _lib.Hunspell_create.restype = ctypes.c_void_p
            _lib.Hunspell_create.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
            _lib.Hunspell_spell.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
            _lib.Hunspell_suggest.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.POINTER(ctypes.c_char_p)), ctypes.c_char_p]
            _lib.Hunspell_free_list.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.POINTER(ctypes.c_char_p)), ctypes.c_int]
            _lib.Hunspell_add.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
            _handle = _lib.Hunspell_create(aff.encode(), dic.encode())
            for w in _own():
                _lib.Hunspell_add(_handle, w.encode("utf-8"))
            break
    return _handle


def _own() -> list[str]:
    try:
        with open(WORDS, encoding="utf-8") as f:
            return [w.strip() for w in f if w.strip()]
    except OSError:
        return []


def check(words: list[str]) -> list[str]:
    """Of these words, the misspelled ones; none where there is no dictionary."""
    h = _open()
    if h is None:
        return []
    return [w for w in words if isinstance(w, str) and 0 < len(w) <= 64 and not _lib.Hunspell_spell(h, w.encode("utf-8"))]


def add(word: str) -> bool:
    """A word known from now on: to the checker, and to `WORDS` for next time."""
    h = _open()
    word = (word or "").strip()
    if h is None or not word or len(word) > 64 or "\n" in word:
        return False
    _lib.Hunspell_add(h, word.encode("utf-8"))
    if word not in _own():
        os.makedirs(os.path.dirname(WORDS), exist_ok=True)
        with open(WORDS, "a", encoding="utf-8") as f:
            f.write(word + "\n")
    return True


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
