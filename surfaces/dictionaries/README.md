# Spelling dictionaries

The web engine underlines misspelled words only with a dictionary in its own
format, `.bdic`, found here (`QTWEBENGINE_DICTIONARIES_PATH`, set in
`surfaces.py`). The profile asks for `en-US`, so the file is `en-US.bdic`.

It is made once from the system's Hunspell dictionary and kept in the
repository, so every machine has it without installing anything:

```bash
sudo apt install qt6-webengine-dev-tools hunspell-en-us
/usr/lib/qt6/libexec/qwebengine_convert_dict /usr/share/hunspell/en_US.dic surfaces/dictionaries/en-US.bdic
```

The suggestions in the writing page's right-click menu are not from this
file: they come from Hunspell itself (`spelling.py`), which needs only the
system's `libhunspell` and `/usr/share/hunspell/en_US.*`.
