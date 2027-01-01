"""Draws the tab's icon with a count on it.

Browsers show it 16 pixels wide, where a font would blur. These digits are therefore
lines down the middle of whole pixels at that size, and stay smooth on sharper screens.
"""

MOST = 99  # above this, the icon says 99+

# Each is 5 wide and 7 high.
DIGITS = (
    "M.5 2.5a2 2 0 0 1 4 0v2a2 2 0 0 1-4 0z",
    "M.9 2.1 2.5.5v6M.7 6.5h3.6",
    "M.5 2.2C.5-.1 4.5-.1 4.5 2.2 4.5 3.7.5 4.7.5 6.5h4",
    "M.5.5h4L2.3 2.9c3 0 2.9 3.6.2 3.6-1 0-1.7-.3-2.1-1",
    "M3.5 6.5v-6L.5 4.5h4.3",
    "M4.3.5H.9L.6 3.3c1.3-.9 3.9-.6 3.9 1.3C4.5 6.9 1.5 7 .5 5.7",
    "M4 .8C2 0 .5 1.5.5 4.5a2 2 0 1 0 .1-.6",
    "M.5.5h4L2 6.5",
    "M2.5 3.5a1.5 1.5 0 1 1 .01 0a2 1.5 0 1 1-.02 0z",
    "M1 6.2C3 7 4.5 5.5 4.5 2.5a2 2 0 1 0-.1.6",
)
NARROW_NINE = "M.9 6.3C2.7 6.9 3.5 5.5 3.5 2.3a1.5 1.8 0 1 0 0 .2"
PLUS = "M.5 3.5h3M2 2v3"


def with_count(icon: str, count: int) -> str:
    """The icon, an SVG 24 units wide and high, with a count on its lower half."""
    if count > MOST:
        glyphs, step, width, padding = [NARROW_NINE, NARROW_NINE, PLUS], 5, 14, 1
    else:
        glyphs = [DIGITS[int(digit)] for digit in str(count)]
        step, width, padding = 7, 7 * len(glyphs) - 2, 2
    left = 16 - padding - width
    lines = "".join(
        f'<path transform="translate({left + i * step} 8)" d="{glyph}"/>'
        for i, glyph in enumerate(glyphs)
    )
    badge = (
        '<g transform="scale(1.5)" fill="none" stroke="#fff" stroke-width="1.4"'
        ' stroke-linecap="round" stroke-linejoin="round">'
        f'<rect x="{left - padding}" y="7" width="{width + 2 * padding}" height="9"'
        f' rx="3" fill="#2a0e07" stroke="none"/>{lines}</g>'
    )
    return icon.replace("</svg>", f"{badge}</svg>")


def icons(icon: str) -> dict[str, str]:
    """An icon for each count, by file name. The last one stands for all above it."""
    return {f"icon-{n}.svg": with_count(icon, n) for n in range(1, MOST + 2)}
