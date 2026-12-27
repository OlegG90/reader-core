"""An FB2 fixture with a single section of N paragraphs: gen-n.py <N>"""
import sys
from pathlib import Path
from xml.sax.saxutils import escape

OUT = Path(__file__).parent / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)
N = int(sys.argv[1])
PARA = "The harbour bell counted the hours for anyone who cared to listen. " * 4
ps = "\n".join(f"<p>{escape(PARA)} {i}</p>" for i in range(N))
doc = (
    '<?xml version="1.0" encoding="utf-8"?>\n'
    '<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">\n'
    '<description><title-info><book-title>N</book-title><lang>en</lang></title-info></description>\n'
    f"<body><section><title><p>G</p></title>\n{ps}</section></body>\n</FictionBook>\n"
)
(OUT / f"giant-{N}.fb2").write_text(doc, encoding="utf-8")
print(f"giant-{N}.fb2", (OUT / f"giant-{N}.fb2").stat().st_size // 1024, "KiB")
