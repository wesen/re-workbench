"""Errors shown to script authors."""
import difflib


class BinqError(Exception):
    """A problem the script author can fix. `hint` says how."""

    def __init__(self, message, hint=None):
        super().__init__(message)
        self.hint = hint


def closest(word, options, count=3):
    return difflib.get_close_matches(word, list(options), n=count, cutoff=0.5)
