"""Text from an uploaded resume or job description: PDF, Word (.docx) or plain text. Parsed locally."""

from __future__ import annotations

import io
import re

MAX_BYTES = 10 * 1024 * 1024
MAX_CHARS = 40_000


class DocumentError(ValueError):
    pass


def extract_text(filename: str, data: bytes) -> str:
    if len(data) > MAX_BYTES:
        raise DocumentError("That file is larger than 10 MB.")
    name = filename.lower()
    if name.endswith(".pdf") or data[:5] == b"%PDF-":
        text = _pdf(data)
    elif name.endswith(".docx") or data[:2] == b"PK":
        text = _docx(data)
    elif name.endswith(".doc"):
        raise DocumentError("Old .doc files are not supported. Save it as .docx or PDF, or paste the text.")
    else:
        text = _plain(data)
    text = re.sub(r"[ \t]+\n", "\n", text.replace("\r\n", "\n").replace("\x00", ""))
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if len(text) < 20:
        raise DocumentError("No text could be read from that file. If it is a scanned image, paste the text instead.")
    return text[:MAX_CHARS]


def _pdf(data: bytes) -> str:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted and not reader.decrypt(""):
            raise DocumentError("That PDF is password-protected.")
        return "\n\n".join((page.extract_text() or "") for page in reader.pages)
    except PdfReadError as e:
        raise DocumentError(f"That PDF could not be read ({e}).") from e


def _docx(data: bytes) -> str:
    import docx
    from docx.opc.exceptions import PackageNotFoundError

    try:
        document = docx.Document(io.BytesIO(data))
    except (PackageNotFoundError, KeyError, ValueError) as e:
        raise DocumentError("That Word file could not be read. Save it as .docx or PDF.") from e
    parts = [p.text for p in document.paragraphs]
    for table in document.tables:               # resumes are often laid out in tables
        for row in table.rows:
            cells = []
            for cell in row.cells:
                if cell.text and cell.text not in cells:
                    cells.append(cell.text)
            parts.append(" | ".join(cells))
    return "\n".join(parts)


def _plain(data: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise DocumentError("That file is not text, PDF or Word.")
