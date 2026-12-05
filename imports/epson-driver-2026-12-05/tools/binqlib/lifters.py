"""One lifter per processor."""
from functools import lru_cache


@lru_cache(None)
def lifter(arch):
    if arch == 'arm64':
        from .lift_arm64 import Lifter
    else:
        from .lift_x86 import Lifter
    return Lifter()
