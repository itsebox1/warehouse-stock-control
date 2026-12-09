"""Render the WSC missing-shipping-details PDF from unverified report rows.

Usage: python missing_shipping_details.py INPUT.json OUTPUT.pdf
INPUT has asOf (ISO UTC refresh time) and rows with the WSC Exceptions API fields.
"""

import json
import sys
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas

LABELS = {
    "Shipping date and tracking number": "Ship date and tracking number",
    "Shipping date": "Ship date only",
    "Tracking number": "Tracking number only",
}
WIDTH, HEIGHT = A4
LEFT = 28
RIGHT = WIDTH - LEFT
COLUMNS = (LEFT + 5, LEFT + 197, LEFT + 236, LEFT + 287, LEFT + 355)
FONT = "Helvetica"
BOLD = "Helvetica-Bold"


def invoice_key(row):
    number = str(row["invoiceNumber"])
    return (date.fromisoformat(row["date"]), not number.isdigit(),
            int(number) if number.isdigit() else number.casefold(), str(row["id"]))


def prepare(data):
    stamp = datetime.fromisoformat(data["asOf"].replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        raise ValueError("Refresh timestamp must include a time zone")
    local = stamp.astimezone(ZoneInfo("Europe/London"))
    groups, ids = {}, set()
    for row in data["rows"]:
        ident, customer = row["id"], row["customerId"]
        if not str(ident).isdigit() or ident in ids or not customer or not row["customer"].strip():
            raise ValueError("Missing customer or duplicate/invalid invoice ID")
        ids.add(ident)
        LABELS[row["missing"]]
        groups.setdefault(customer, []).append(row)
    ordered = sorted(groups.values(), key=lambda g: (-len(g), g[0]["customer"].casefold(), str(g[0]["customerId"])))
    pages, page, used = [], [], 0
    for group in ordered:
        for i, row in enumerate(sorted(group, key=invoice_key)):
            first = i == 0 or not page
            lines = simpleSplit(row["customer"], FONT, 9.5, 181)
            numbers = simpleSplit(str(row["invoiceNumber"]), FONT, 9.5, 48)
            height = 8 + 11.5 * max(len(numbers), len(lines) if first else 1)
            if page and used + height > HEIGHT - 127 - 20 - 51:
                pages.append(page)
                page, used, first = [], 0, True
                height = 8 + 11.5 * max(len(lines), len(numbers))
            page.append((row, numbers, lines if first else [], len(group) if first else None, height))
            used += height
    if page or not pages:
        pages.append(page)
    return local, len(ids), len(groups), pages


def render(data, output):
    local, invoices, customers, pages = prepare(data)
    c = Canvas(str(output), pagesize=A4)
    c.setTitle("WSC | Missing shipping details | " + local.strftime("%d %B %Y"))
    c.setAuthor("ITS Europe")

    def label(x, y, text, font=FONT, size=9.5, colour="#193444"):
        c.setFillColor(HexColor(colour))
        c.setFont(font, size)
        c.drawString(x, y, str(text))

    for index, page in enumerate(pages, start=1):
        label(LEFT, HEIGHT - 34, "ITS EUROPE / WAREHOUSE STOCK CONTROL", BOLD, 9, "#105F64")
        label(LEFT, HEIGHT - 69, "Missing shipping details", BOLD, 26)
        label(LEFT, HEIGHT - 92, f"{invoices} invoice{'s' if invoices != 1 else ''} across "
              f"{customers} customer{'s' if customers != 1 else ''}", BOLD, 12)
        label(LEFT, HEIGHT - 111, f"WSC report refreshed {local.day} {local:%B %Y at %H:%M} UK time",
              size=10, colour="#536A76")
        y = HEIGHT - 147
        c.setFillColor(HexColor("#105F64"))
        c.rect(LEFT, y, RIGHT - LEFT, 20, fill=1, stroke=0)
        for x, title in zip(COLUMNS, ("Customer", "Count", "Invoice", "Invoice date", "Missing details")):
            label(x, y + 6, title, BOLD, 9, "#FFFFFF")
        for j, (row, numbers, lines, count, height) in enumerate(page):
            top = y
            y -= height
            if j % 2:
                c.setFillColor(HexColor("#F1F6F6"))
                c.rect(LEFT, y, RIGHT - LEFT, height, fill=1, stroke=0)
            c.setStrokeColor(HexColor("#D5E0E2"))
            c.setLineWidth(.32)
            c.line(LEFT, y, RIGHT, y)
            for k, line in enumerate(lines):
                label(COLUMNS[0], top - 13 - 11.5*k, line)
            baseline = y + height/2 - 3
            if count is not None:
                label(COLUMNS[1], baseline, count)
            for k, number in enumerate(numbers):
                label(COLUMNS[2], baseline + 11.5 * ((len(numbers)-1)/2-k), number)
            label(COLUMNS[3], baseline, date.fromisoformat(row["date"]).strftime("%d/%m/%Y"))
            label(COLUMNS[4], baseline, LABELS[row["missing"]])
        if not invoices:
            label(LEFT + 5, y - 19, "No invoices require review.")
        label(LEFT, 26, "Verified invoices excluded", size=8, colour="#536A76")
        c.drawRightString(RIGHT, 26, f"{index} of {len(pages)}")
        c.showPage()
    c.save()


if __name__ == "__main__":
    render(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")), Path(sys.argv[2]))
