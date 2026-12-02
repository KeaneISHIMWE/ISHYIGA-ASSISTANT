from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

OUT = r"c:\Users\zeroo\Desktop\ISHYIGA\reports\ISHYIGA_WhatsApp_AI_Progress_Report_25Sep_27Oct_2026.pdf"

NAVY = colors.HexColor("#0F3D5E")
TEAL = colors.HexColor("#1A6B7A")
GOLD = colors.HexColor("#C4A35A")
ROW = colors.HexColor("#F4F7F8")
LINE = colors.HexColor("#D5DEE3")
TEXT = colors.HexColor("#24343C")
MUTED = colors.HexColor("#5B6B73")

PAGE_W, PAGE_H = A4


def header_footer(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(NAVY)
    canvas.rect(0, PAGE_H - 18 * mm, PAGE_W, 18 * mm, fill=1, stroke=0)
    canvas.setFillColor(GOLD)
    canvas.rect(0, PAGE_H - 19.2 * mm, PAGE_W, 1.4 * mm, fill=1, stroke=0)
    canvas.setFillColor(colors.white)
    canvas.setFont("Times-Bold", 9)
    canvas.drawString(18 * mm, PAGE_H - 11 * mm, "ISHYIGA SOFTWARE")
    canvas.setFont("Times-Roman", 8)
    canvas.drawRightString(
        PAGE_W - 18 * mm,
        PAGE_H - 11 * mm,
        "WhatsApp AI Assistant  |  Progress Report",
    )
    canvas.setFillColor(NAVY)
    canvas.rect(0, 0, PAGE_W, 12 * mm, fill=1, stroke=0)
    canvas.setFillColor(GOLD)
    canvas.rect(0, 12 * mm, PAGE_W, 1.2 * mm, fill=1, stroke=0)
    canvas.setFillColor(colors.white)
    canvas.setFont("Times-Roman", 8)
    canvas.drawString(18 * mm, 5 * mm, "Confidential  —  Internal use")
    canvas.drawRightString(PAGE_W - 18 * mm, 5 * mm, f"Page {doc.page}")
    canvas.restoreState()


def styles():
    base = getSampleStyleSheet()
    s = {
        "title": ParagraphStyle(
            "title",
            parent=base["Title"],
            fontName="Times-Bold",
            fontSize=18,
            leading=22,
            textColor=NAVY,
            alignment=TA_CENTER,
            spaceAfter=4,
        ),
        "sub": ParagraphStyle(
            "sub",
            parent=base["Normal"],
            fontName="Times-Italic",
            fontSize=11,
            leading=14,
            textColor=TEAL,
            alignment=TA_CENTER,
            spaceAfter=10,
        ),
        "meta": ParagraphStyle(
            "meta",
            parent=base["Normal"],
            fontName="Times-Roman",
            fontSize=9.5,
            leading=13,
            textColor=MUTED,
            alignment=TA_CENTER,
            spaceAfter=12,
        ),
        "h": ParagraphStyle(
            "h",
            parent=base["Heading2"],
            fontName="Times-Bold",
            fontSize=12.5,
            leading=16,
            textColor=NAVY,
            spaceBefore=8,
            spaceAfter=6,
        ),
        "body": ParagraphStyle(
            "body",
            parent=base["Normal"],
            fontName="Times-Roman",
            fontSize=10,
            leading=14,
            textColor=TEXT,
            alignment=TA_JUSTIFY,
            spaceAfter=8,
        ),
        "cell": ParagraphStyle(
            "cell",
            parent=base["Normal"],
            fontName="Times-Roman",
            fontSize=8.5,
            leading=11.5,
            textColor=TEXT,
            alignment=TA_LEFT,
        ),
        "th": ParagraphStyle(
            "th",
            parent=base["Normal"],
            fontName="Times-Bold",
            fontSize=8.5,
            leading=11,
            textColor=colors.white,
            alignment=TA_LEFT,
        ),
        "foot": ParagraphStyle(
            "foot",
            parent=base["Normal"],
            fontName="Times-Italic",
            fontSize=9,
            leading=12,
            textColor=MUTED,
            alignment=TA_LEFT,
            spaceBefore=6,
        ),
    }
    return s


def table(headers, rows, col_widths):
    s = styles()
    data = [[Paragraph(h, s["th"]) for h in headers]]
    for row in rows:
        data.append([Paragraph(c, s["cell"]) for c in row])
    t = Table(data, colWidths=col_widths, repeatRows=1)
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Times-Bold"),
                ("BACKGROUND", (0, 1), (-1, 1), ROW),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [ROW, colors.white]),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("GRID", (0, 0), (-1, -1), 0.3, LINE),
                ("BOX", (0, 0), (-1, -1), 0.8, NAVY),
            ]
        )
    )
    return t


def build():
    s = styles()
    usable = PAGE_W - 36 * mm
    story = []

    story.append(Paragraph("Progress Report", s["title"]))
    story.append(Paragraph("Ishyiga WhatsApp AI Assistant", s["sub"]))
    story.append(
        Paragraph(
            "Reporting period: 25 September 2026 &nbsp;&ndash;&nbsp; 27 October 2026<br/>"
            "Prepared for: Ishyiga Software management<br/>"
            "Prepared on: 27 October 2026",
            s["meta"],
        )
    )

    story.append(Paragraph("1. Purpose of this report", s["h"]))
    story.append(
        Paragraph(
            "This note summarises work completed on the Ishyiga WhatsApp AI assistant over the last "
            "five weeks. The aim of the programme is simple: when a client writes to the official "
            "Ishyiga WhatsApp number, they should receive a clear, trustworthy answer based on "
            "approved company material, and they should recognise the contact as Ishyiga Software "
            "without having to save the number. The language below is written for business review, "
            "not for a technical audience.",
            s["body"],
        )
    )

    story.append(Paragraph("2. Snapshot of results", s["h"]))
    story.append(
        table(
            ["Item", "Status at 27 October 2026"],
            [
                [
                    "Live service",
                    "The assistant is live in production and is answering clients on WhatsApp.",
                ],
                [
                    "Approved knowledge in use",
                    "Official Ishyiga guides and selected how-to videos are the source of answers. The assistant is not allowed to invent prices, menus, or steps.",
                ],
                [
                    "Client recognition",
                    "Known numbers are greeted by company name. If one number belongs to more than one company, the client is asked to choose.",
                ],
                [
                    "Public identity",
                    "The WhatsApp contact shows the Ishyiga cube logo and the name “Ishyiga Software”.",
                ],
                [
                    "Staff teaching tool",
                    "Knowledge Studio is available so the team can review and teach the assistant before content goes live.",
                ],
            ],
            [48 * mm, usable - 48 * mm],
        )
    )

    story.append(Spacer(1, 8 * mm))
    story.append(Paragraph("3. Tasks done", s["h"]))
    story.append(
        Paragraph(
            "Work is grouped by business outcome rather than by week-to-week coding activity.",
            s["body"],
        )
    )
    story.append(
        table(
            ["Period", "Task", "Business outcome"],
            [
                [
                    "25–30 Sep 2026",
                    "Keep each client conversation open and pass issues to the right support people.",
                    "A client does not have to repeat their story. Tickets go to the imported support agents, not to a test number.",
                ],
                [
                    "2 Oct 2026",
                    "Restore the staff login, dashboard, and Knowledge Studio.",
                    "The team can sign in, see pending and approved contributions, and teach the assistant in a reviewed way. Contributor accounts do not see the full management dashboard.",
                ],
                [
                    "2 Oct 2026",
                    "Tighten how staff submit new knowledge.",
                    "A contribution must describe the problem being solved. Extra explanation is optional. This keeps teaching material useful and easier to approve.",
                ],
                [
                    "4–5 Oct 2026",
                    "Restore reliable WhatsApp replies after a period of silence and failed answers.",
                    "Clients again receive a real message. If the assistant cannot answer, it stays silent or sends a clear technical-issue note instead of a confusing apology.",
                ],
                [
                    "6–13 Oct 2026",
                    "Lock answers to official Ishyiga material: PDF guides, approved tutorials, account information, and the support brief.",
                    "Clients get how-to help that matches Ishyiga’s own documents and videos, not guessed instructions.",
                ],
                [
                    "15–18 Oct 2026",
                    "Look up the client from a read-only copy of account records, using the WhatsApp number they already use.",
                    "The assistant can greet “Hello, [company name]”. A new ticket is opened only when the number is not yet registered. Duplicate matches are listed so the client can choose the right company.",
                ],
                [
                    "23 Oct 2026",
                    "Add Manchester, Umusada, and the first batches of official how-to videos from the Ishyiga Software channel.",
                    "Replies on those topics follow recorded Ishyiga steps. Ads, news, and entertainment videos were left out on purpose.",
                ],
                [
                    "23–27 Oct 2026",
                    "Publish the assistant live and set the public WhatsApp identity.",
                    "The service is running for clients. The cube logo is the default profile picture. The display name is Ishyiga Software.",
                ],
            ],
            [32 * mm, 52 * mm, usable - 84 * mm],
        )
    )

    story.append(Spacer(1, 8 * mm))
    story.append(Paragraph("4. Deliverables", s["h"]))
    story.append(
        table(
            ["Deliverable", "What the business now has", "Status"],
            [
                [
                    "Live WhatsApp AI support line",
                    "Clients can write to +250 798 687 932 and receive support answers without saving the contact first.",
                    "Live",
                ],
                [
                    "Approved knowledge pack",
                    "Official guide PDFs plus selected how-to videos (including Manchester and Umusada) are in the live system. About 235 guide sections are indexed for answers.",
                    "Live — first two video batches",
                ],
                [
                    "Client greeting by company name",
                    "Recognised clients are greeted by their company name, which makes the service feel personal and professional.",
                    "Live",
                ],
                [
                    "Duplicate-number handling",
                    "If one WhatsApp number is linked to more than one company, the client is shown the matching companies and asked to choose.",
                    "Live",
                ],
                [
                    "Knowledge Studio for the team",
                    "Staff can submit, review, and approve teaching material. Pending and approved counts are visible to managers.",
                    "Live",
                ],
                [
                    "Branded WhatsApp presence",
                    "Cube logo as the default photo; display name “Ishyiga Software” (Meta does not allow all-capital names).",
                    "Live",
                ],
                [
                    "Production service check",
                    "The live service is healthy, connected to the business database, and sending WhatsApp replies.",
                    "Confirmed 27 Oct 2026",
                ],
            ],
            [42 * mm, usable - 68 * mm, 26 * mm],
        )
    )

    story.append(Spacer(1, 8 * mm))
    story.append(Paragraph("5. Challenges", s["h"]))
    story.append(
        table(
            ["Challenge", "Effect on the business", "How it was handled / what remains"],
            [
                [
                    "The assistant sometimes failed to send a usable reply.",
                    "Clients could write in and get silence or a generic “sorry” message, which looks unprofessional.",
                    "Replies were restored. If something still fails, the client now gets a short technical-issue message.",
                ],
                [
                    "Greeting behaviour was inconsistent (too quiet, then restored).",
                    "A first “hello” might not receive a welcome, which can make the line feel unused.",
                    "Greetings are handled again, and known clients are welcomed by company name.",
                ],
                [
                    "Risk of invented answers (wrong steps, prices, or menus).",
                    "Wrong advice would damage trust in Ishyiga support.",
                    "Answers are limited to official guides, approved videos, account records, and the support brief. Remaining channel videos were not rushed in.",
                ],
                [
                    "One WhatsApp number can belong to more than one company.",
                    "The wrong company could be greeted, or the wrong account could be discussed.",
                    "Matching companies are listed and the client chooses. Account data is read only; the original business records are not changed from WhatsApp.",
                ],
                [
                    "Meta does not allow an all-caps display name (“ISHYIGA SOFTWARE”).",
                    "The exact branding requested could not be used on WhatsApp.",
                    "The approved live name is “Ishyiga Software”. The cube logo was still applied as the default photo.",
                ],
                [
                    "Not every official how-to video is in the assistant yet.",
                    "Some product questions may still lack a matching video walkthrough.",
                    "Two how-to batches are live. The rest of the Ishyiga Software channel how-tos (a large remaining set) are planned for later, without inventing steps.",
                ],
                [
                    "Some source videos are not usable as guides (ads, news, or unclear picture quality).",
                    "Using them would give clients poor or promotional answers.",
                    "Those items were skipped. Only clear software how-tos were added.",
                ],
            ],
            [42 * mm, 52 * mm, usable - 94 * mm],
        )
    )

    story.append(Spacer(1, 8 * mm))
    story.append(Paragraph("6. What this means going forward", s["h"]))
    story.append(
        Paragraph(
            "The WhatsApp line is now a live Ishyiga support channel with a recognisable brand and "
            "answers drawn from company-approved material. The next business step is to finish loading "
            "the remaining official how-to videos so coverage matches the full Ishyiga Software channel, "
            "while keeping the same rule: if a step is not in the guides or videos, the assistant must "
            "say so rather than guess.",
            s["body"],
        )
    )
    story.append(
        Paragraph(
            "This report covers work from 25 September 2026 to 27 October 2026. It is intended for "
            "internal management review.",
            s["foot"],
        )
    )

    doc = SimpleDocTemplate(
        OUT,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=26 * mm,
        bottomMargin=18 * mm,
        title="Ishyiga WhatsApp AI Assistant — Progress Report",
        author="Ishyiga Software",
        subject="Progress report 25 September 2026 to 27 October 2026",
    )
    doc.build(story, onFirstPage=header_footer, onLaterPages=header_footer)
    print(OUT)


if __name__ == "__main__":
    build()
