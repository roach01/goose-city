#!/usr/bin/env python3
from pathlib import Path
import subprocess
from pypdf import PdfWriter
from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject

dest = Path(__file__).resolve().parents[1] / "backend/app/demo_assets"
if not (dest / "mountain.mp4").exists():
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-loop", "1", "-i", str(dest / "mountain.jpg"),
        "-f", "lavfi", "-i", "sine=frequency=180:sample_rate=44100", "-t", "12",
        "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,zoompan=z='min(zoom+0.00025,1.08)':d=1:s=1280x720:fps=24",
        "-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-af", "volume=0.04,afade=t=in:d=2,afade=t=out:st=10:d=2",
        "-movflags", "+faststart", "-y", str(dest / "mountain.mp4")], check=True)
if not (dest / "sound.mp3").exists():
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=44100",
        "-t", "24", "-af", "volume=0.07,afade=t=in:d=3,afade=t=out:st=20:d=4", "-c:a", "libmp3lame", "-y", str(dest / "sound.mp3")], check=True)
writer = PdfWriter()
for title, lines in [
    ("A place for everything worth keeping.", ["DataCenter / Archive Notes / 01", "", "SOURCE - original URL, platform, author and external identifier.",
        "ORIGINAL - immutable source material and file checksum.", "REVISION - Markdown, OCR and structured parsing results.",
        "CAPTURE - when the material was collected and received.", "", "One item can hold multiple files, captures and parsing revisions.",
        "This document is a sample fixture, not an external publication."]),
    ("From collecting to understanding.", ["DataCenter / Archive Notes / 02", "", "1. Receive original material and parsing output.",
        "2. Preserve every capture and its provenance.", "3. Organize with collections, tags and saved filters.",
        "4. Read, annotate and return to the source.", "", "Portable data: original files, UTF-8 Markdown and JSON metadata."])
]:
    page = writer.add_blank_page(width=595, height=842)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")})
    page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})})
    escape = lambda s: s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    operations = [f"0.17 0.28 0.21 rg BT /F1 24 Tf 55 735 Td ({escape(title)}) Tj ET", "0.8 0.85 0.8 RG 55 700 m 540 700 l S", "0.3 0.35 0.3 rg BT /F1 11 Tf 19 TL 55 660 Td"]
    operations += [f"({escape(line)}) Tj T*" for line in lines]
    operations += ["ET"]
    stream = DecodedStreamObject()
    stream.set_data("\n".join(operations).encode())
    page[NameObject("/Contents")] = writer._add_object(stream)
with (dest / "archive-notes.pdf").open("wb") as handle:
    writer.write(handle)
print("Demo media ready")
