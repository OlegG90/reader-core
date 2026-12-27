"""FB2 fixtures with many nodes: 3 MB of prose, 5000 sections, one section of 60000 paragraphs."""
import sys
from pathlib import Path
from xml.sax.saxutils import escape

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)

PARA = (
    "The harbour bell counted the hours for anyone who cared to listen, and the gulls "
    "counted nothing at all, wheeling over the masts in scripts no logbook ever kept. "
    "Below them the water wrote and rewrote the same grey sentence against the stone."
)
HEAD = """<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><book-title>{t}</book-title><lang>en</lang></title-info></description>
{body}
</FictionBook>
"""


def text_3mb():
    secs = []
    n = 0
    while True:
        inner = []
        for c in range(12):
            ps = "\n".join(f"<p>{escape(PARA)} #{n}.{i}</p>" for i in range(40))
            inner.append(f"<section><title><p>Ch {n}.{c}</p></title>\n{ps}</section>")
        secs.append("<section><title><p>Part %d</p></title>\n%s</section>" % (n, "\n".join(inner)))
        n += 1
        s = HEAD.format(t="T3", body="<body>\n" + "\n".join(secs) + "\n</body>")
        if len(s.encode()) >= 3_000_000:
            return s


def many_sections():
    secs = "\n".join(
        f'<section><title><p>S{i}</p></title><p>{escape(PARA)} {i}</p></section>'
        for i in range(5000)
    )
    return HEAD.format(t="Many", body="<body>\n" + secs + "\n</body>")


def one_giant():
    ps = "\n".join(f"<p>{escape(PARA)} {i}</p>" for i in range(60000))
    return HEAD.format(t="Giant", body=f"<body><section><title><p>G</p></title>\n{ps}</section></body>")


for name, make in (("huge-text.fb2", text_3mb), ("many-sections.fb2", many_sections), ("one-giant.fb2", one_giant)):
    (OUT / name).write_text(make(), encoding="utf-8")
    print(name, (OUT / name).stat().st_size // 1024, "KiB")
