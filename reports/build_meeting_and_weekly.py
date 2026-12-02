from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

NAVY = colors.HexColor("#0F3D5E")
TEAL = colors.HexColor("#1A6B7A")
GOLD = colors.HexColor("#C4A35A")
ROW = colors.HexColor("#F4F7F8")
LINE = colors.HexColor("#D5DEE3")
TEXT = colors.HexColor("#24343C")
MUTED = colors.HexColor("#5B6B73")
GREEN = colors.HexColor("#1F7A4D")
PAGE_W, PAGE_H = A4

MEETING = r"c:\Users\zeroo\Desktop\ISHYIGA\reports\ISHYIGA_WhatsApp_AI_One_Page_Meeting_Brief_27Oct_2026.pdf"
WEEKLY = r"c:\Users\zeroo\Desktop\ISHYIGA\reports\ISHYIGA_Weekly_Status_21-27_Oct_2026.pdf"
DESK_MEETING = r"c:\Users\zeroo\Desktop\ISHYIGA_WhatsApp_AI_One_Page_Meeting_Brief_27Oct_2026.pdf"
DESK_WEEKLY = r"c:\Users\zeroo\Desktop\ISHYIGA_Weekly_Status_21-27_Oct_2026.pdf"


def banner(title_right):
    def draw(canvas, doc):
        canvas.saveState()
        canvas.setFillColor(NAVY)
        canvas.rect(0, PAGE_H - 14 * mm, PAGE_W, 14 * mm, fill=1, stroke=0)
        canvas.setFillColor(GOLD)
        canvas.rect(0, PAGE_H - 15 * mm, PAGE_W, 1.1 * mm, fill=1, stroke=0)
        canvas.setFillColor(colors.white)
        canvas.setFont("Times-Bold", 8.5)
        canvas.drawString(14 * mm, PAGE_H - 9 * mm, "ISHYIGA SOFTWARE")
        canvas.setFont("Times-Roman", 8)
        canvas.drawRightString(PAGE_W - 14 * mm, PAGE_H - 9 * mm, title_right)
        canvas.setFillColor(NAVY)
        canvas.rect(0, 0, PAGE_W, 9 * mm, fill=1, stroke=0)
        canvas.setFillColor(GOLD)
        canvas.rect(0, 9 * mm, PAGE_W, 1 * mm, fill=1, stroke=0)
        canvas.setFillColor(colors.white)
        canvas.setFont("Times-Roman", 7.5)
        canvas.drawString(14 * mm, 3.5 * mm, "Confidential — internal use")
        canvas.drawRightString(PAGE_W - 14 * mm, 3.5 * mm, "27 October 2026")
        canvas.restoreState()

    return draw


def S():
    b = getSampleStyleSheet()
    return {
        "title": ParagraphStyle(
            "t", parent=b["Title"], fontName="Times-Bold", fontSize=14,
            leading=17, textColor=NAVY, alignment=TA_CENTER, spaceAfter=2,
        ),
        "sub": ParagraphStyle(
            "s", parent=b["Normal"], fontName="Times-Italic", fontSize=9.5,
            leading=12, textColor=TEAL, alignment=TA_CENTER, spaceAfter=6,
        ),
        "h": ParagraphStyle(
            "h", parent=b["Heading2"], fontName="Times-Bold", fontSize=10,
            leading=13, textColor=NAVY, spaceBefore=5, spaceAfter=3,
        ),
        "body": ParagraphStyle(
            "b", parent=b["Normal"], fontName="Times-Roman", fontSize=8.7,
            leading=11.4, textColor=TEXT, alignment=TA_JUSTIFY, spaceAfter=4,
        ),
        "cell": ParagraphStyle(
            "c", parent=b["Normal"], fontName="Times-Roman", fontSize=7.6,
            leading=10, textColor=TEXT,
        ),
        "th": ParagraphStyle(
            "th", parent=b["Normal"], fontName="Times-Bold", fontSize=7.6,
            leading=10, textColor=colors.white,
        ),
        "note": ParagraphStyle(
            "n", parent=b["Normal"], fontName="Times-Italic", fontSize=8,
            leading=10.5, textColor=MUTED, spaceBefore=3,
        ),
    }


def tbl(headers, rows, widths):
    s = S()
    data = [[Paragraph(h, s["th"]) for h in headers]]
    data += [[Paragraph(c, s["cell"]) for c in r] for r in rows]
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), NAVY),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [ROW, colors.white]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3.2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.2),
        ("GRID", (0, 0), (-1, -1), 0.25, LINE),
        ("BOX", (0, 0), (-1, -1), 0.7, NAVY),
    ]))
    return t


def kpi(items, usable):
    s = S()
    cells = []
    for label, value in items:
        cells.append(Paragraph(
            f"<b>{value}</b><br/><font color='#5B6B73'>{label}</font>",
            ParagraphStyle("k", parent=s["cell"], alignment=TA_CENTER, fontSize=8, leading=11),
        ))
    t = Table([cells], colWidths=[usable / len(items)] * len(items))
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), ROW),
        ("BOX", (0, 0), (-1, -1), 0.7, NAVY),
        ("INNERGRID", (0, 0), (-1, -1), 0.25, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    return t


def write_meeting():
    s = S()
    usable = PAGE_W - 28 * mm
    story = [
        Paragraph("Meeting brief — one page", s["title"]),
        Paragraph("WhatsApp AI Assistant  ·  25 September to 27 October 2026", s["sub"]),
        Paragraph(
            "Ask of this meeting: note that the Ishyiga WhatsApp support line is live, branded, "
            "and answering from official company material only. Agree the next content step — "
            "loading the remaining official how-to videos — without allowing guessed answers.",
            s["body"],
        ),
        kpi(
            [
                ("Live line", "Yes"),
                ("Display name", "Ishyiga Software"),
                ("Profile photo", "Cube logo"),
                ("Knowledge", "Guides + 2 video batches"),
            ],
            usable,
        ),
        Paragraph("Tasks done", s["h"]),
        tbl(
            ["Focus", "What was completed"],
            [
                ["Client experience", "Chats stay open. Known clients are greeted by company name. If one number matches several companies, the client chooses."],
                ["Trustworthy answers", "Replies come from official guides, approved how-to videos, and account records. No invented prices, menus, or steps."],
                ["Team control", "Knowledge Studio is back so staff can submit and approve teaching material before it is used."],
                ["Go-live and brand", "The service is in production. The cube is the default photo. The public name is Ishyiga Software."],
            ],
            [38 * mm, usable - 38 * mm],
        ),
        Paragraph("Deliverables", s["h"]),
        tbl(
            ["What we can show", "Status"],
            [
                ["Live WhatsApp number +250 798 687 932 — clients need not save the contact", "Ready"],
                ["Official guide pack plus Manchester, Umusada, and first how-to video batches", "Ready"],
                ["Staff Knowledge Studio and contribution review", "Ready"],
                ["Remaining Ishyiga Software channel how-to videos", "Not yet loaded"],
            ],
            [usable - 28 * mm, 28 * mm],
        ),
        Paragraph("Challenges and decisions", s["h"]),
        tbl(
            ["Issue", "Decision / next step"],
            [
                ["Meta will not approve an all-caps name (ISHYIGA SOFTWARE).", "Keep Ishyiga Software. Logo is already live."],
                ["Guessed answers would damage trust.", "If a step is not in the guides or videos, the assistant must say so."],
                ["Most channel how-to videos are still outstanding.", "Load the rest in batches. Do not invent missing steps."],
                ["Some videos are ads, news, or too unclear to use.", "Skip them. Use only clear software how-tos."],
            ],
            [usable * 0.46, usable * 0.54],
        ),
        Paragraph(
            "Suggested close: confirm the live line is accepted, keep the current name and logo, "
            "and approve the remaining how-to video batches as the next piece of work.",
            s["note"],
        ),
    ]
    doc = SimpleDocTemplate(
        MEETING, pagesize=A4, leftMargin=14 * mm, rightMargin=14 * mm,
        topMargin=20 * mm, bottomMargin=13 * mm,
        title="Ishyiga WhatsApp AI — one-page meeting brief",
        author="Ishyiga Software",
    )
    doc.build(story, onFirstPage=banner("Meeting brief  |  one page"), onLaterPages=banner("Meeting brief  |  one page"))


def write_weekly():
    s = S()
    usable = PAGE_W - 28 * mm
    story = [
        Paragraph("Weekly status note  ·  No. 1", s["title"]),
        Paragraph("Week of 21–27 October 2026  ·  WhatsApp AI Assistant", s["sub"]),
        Paragraph(
            "This is the first weekly note. Each week will cover what moved, what the business "
            "can use, and what is blocking or still open. This week closed the go-live and branding work.",
            s["body"],
        ),
        Paragraph("This week — tasks done", s["h"]),
        tbl(
            ["Task", "Result for the business"],
            [
                ["Publish the assistant to the live service", "The WhatsApp line is running and healthy."],
                ["Add Manchester, Umusada, and the first official how-to video batches", "Those topics now follow Ishyiga’s own recorded steps."],
                ["Set the default WhatsApp photo to the cube logo", "Clients see Ishyiga branding without saving the number."],
                ["Confirm the public display name", "Live name is Ishyiga Software (Meta does not allow all caps)."],
                ["Confirm production after the last publish request", "Live service matches the latest approved work. No extra code was waiting."],
            ],
            [usable * 0.42, usable * 0.58],
        ),
        Paragraph("Deliverables this week", s["h"]),
        tbl(
            ["Deliverable", "Owner view", "Status"],
            [
                ["Live WhatsApp support line", "Clients can write in now", "Done"],
                ["Branded contact (logo + name)", "Visible on the number", "Done"],
                ["How-to batches 1 and 2", "In the live assistant", "Done"],
                ["Full remaining how-to catalogue", "Still to load", "Open"],
                ["Period progress report (25 Sep–27 Oct)", "PDF issued 27 Oct", "Done"],
                ["One-page meeting brief", "PDF issued 27 Oct", "Done"],
            ],
            [usable * 0.40, usable * 0.38, usable * 0.22],
        ),
        Paragraph("Challenges this week", s["h"]),
        tbl(
            ["Challenge", "Impact", "Action"],
            [
                ["All-caps company name rejected by Meta", "Exact requested wording cannot appear on WhatsApp", "Use Ishyiga Software; do not re-submit all caps"],
                ["Browser could not pick the logo file during setup", "Delayed the photo change in the Meta screen", "Photo was applied another way and is now live"],
                ["Large remaining set of channel how-to videos", "Some product questions still lack a matching video", "Next week’s main content job"],
            ],
            [usable * 0.34, usable * 0.33, usable * 0.33],
        ),
        Paragraph("Next week — proposed focus", s["h"]),
        tbl(
            ["Priority", "Work", "Why it matters"],
            [
                ["1", "Continue official how-to videos from the Ishyiga Software channel (how-to only; skip ads, news, entertainment)", "Wider, still trustworthy coverage"],
                ["2", "Keep the no-guessing rule", "Protects the Ishyiga name in front of clients"],
                ["3", "Issue Weekly status note No. 2 (week of 28 Oct–3 Nov)", "Steady management visibility"],
            ],
            [18 * mm, usable - 52 * mm, 34 * mm],
        ),
        Paragraph(
            "Cadence: one note each week, same three headings (tasks done, deliverables, challenges). "
            "Next note due: Monday 3 November 2026, covering 28 October–3 November.",
            s["note"],
        ),
    ]
    doc = SimpleDocTemplate(
        WEEKLY, pagesize=A4, leftMargin=14 * mm, rightMargin=14 * mm,
        topMargin=20 * mm, bottomMargin=13 * mm,
        title="Ishyiga Weekly Status Note No. 1 — 21–27 October 2026",
        author="Ishyiga Software",
    )
    doc.build(
        story,
        onFirstPage=banner("Weekly status  |  No. 1"),
        onLaterPages=banner("Weekly status  |  No. 1"),
    )


if __name__ == "__main__":
    import shutil
    write_meeting()
    write_weekly()
    shutil.copyfile(MEETING, DESK_MEETING)
    shutil.copyfile(WEEKLY, DESK_WEEKLY)
    print(MEETING)
    print(WEEKLY)
