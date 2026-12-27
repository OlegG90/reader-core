"""FB2 fixtures resembling real books.

Outputs (in the folder given, or fixtures/): big-text.fb2 (nested sections, ~1 MB of prose),
big-images.fb2 (prose plus multi-MB base64 binaries, the ~3 MB single-file case).
"""
import base64
import os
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

FB2_HEAD = """<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>prose</genre>
<author><first-name>Perf</first-name><last-name>Probe</last-name></author>
<book-title>{title}</book-title><lang>en</lang>
</title-info></description>
"""


def text_book(parts, chapters, paras):
    sections = []
    for p in range(1, parts + 1):
        inner = []
        for c in range(1, chapters + 1):
            body = "\n".join(f"<p>{escape(PARA)} #{p}.{c}.{i}</p>" for i in range(paras))
            inner.append(f"<section><title><p>Chapter {p}.{c}</p></title>\n{body}</section>")
        sections.append(f"<section><title><p>Part {p}</p></title>\n" + "\n".join(inner) + "</section>")
    return FB2_HEAD.format(title="Big Text") + "<body>\n" + "\n".join(sections) + "\n</body>\n</FictionBook>\n"


def image_book(paras, images):
    body = "\n".join(f"<p>{escape(PARA)} #{i}</p>" for i in range(paras))
    imgs = "\n".join(
        f'<p><image l:href="#pic{i}.jpg"/></p>' for i in range(images)
    )
    binaries = "\n".join(
        f'<binary id="pic{i}.jpg" content-type="image/jpeg">{base64.b64encode(os.urandom(900_000)).decode()}</binary>'
        for i in range(images)
    )
    return (
        FB2_HEAD.format(title="Big Images")
        + f"<body><section><title><p>Pictures</p></title>\n{body}\n{imgs}</section></body>\n"
        + binaries + "\n</FictionBook>\n"
    )


t = text_book(8, 12, 40)
(OUT / "big-text.fb2").write_text(t, encoding="utf-8")
i = image_book(60, 2)
(OUT / "big-images.fb2").write_text(i, encoding="utf-8")
for f in ("big-text.fb2", "big-images.fb2"):
    print(f, (OUT / f).stat().st_size // 1024, "KiB")
