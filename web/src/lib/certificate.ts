import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { Database } from "@/lib/database.types";

export type CertificateData = Database["public"]["Functions"]["my_certificate"]["Returns"][number];

const ink = rgb(0.086, 0.075, 0.059);
const muted = rgb(0.365, 0.357, 0.333);
const forest = rgb(0.137, 0.333, 0.227);
const amber = rgb(0.961, 0.722, 0.361);
const cream = rgb(1, 0.973, 0.925);

const longDate = new Intl.DateTimeFormat("en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "long", year: "numeric" });

// The built-in PDF fonts only hold Western European letters. Accents the font lacks are dropped to
// the plain letter; anything else it cannot draw is left out instead of failing the download.
function printable(font: PDFFont, text: string) {
  const can = (s: string) => {
    try {
      font.encodeText(s);
      return true;
    } catch {
      return false;
    }
  };
  return [...text.replace(/\s+/g, " ")]
    .map((ch) => (can(ch) ? ch : [...ch.normalize("NFD")].filter(can).join("")))
    .join("")
    .replace(/ +/g, " ")
    .trim();
}

// One landscape A4 page.
export async function certificatePdf(c: CertificateData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Certificate of Participation ${c.certificate_no}`);
  pdf.setAuthor("FCSIT Event Hub");
  const [serif, serifBold, sans, sansBold] = await Promise.all(
    [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.Helvetica, StandardFonts.HelveticaBold].map((f) => pdf.embedFont(f)),
  );
  const page = pdf.addPage([841.89, 595.28]);
  const { width, height } = page.getSize();

  page.drawRectangle({ x: 0, y: 0, width, height, color: cream });
  page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: forest, borderWidth: 3 });
  page.drawRectangle({ x: 32, y: 32, width: width - 64, height: height - 64, borderColor: amber, borderWidth: 1.5 });

  // Draws centred text, wrapping onto up to two lines and shrinking until it fits. Returns the next y.
  const centred = (raw: string, y: number, size: number, font: PDFFont, color = ink, maxLines = 1) => {
    const max = width - 160;
    const text = printable(font, raw);
    let lines = [text];
    for (; size > 9; size -= 1) {
      lines = [""];
      for (const word of text.split(" ")) {
        const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= max || !lines[lines.length - 1]) lines[lines.length - 1] = next;
        else lines.push(word);
      }
      if (lines.length <= maxLines && lines.every((l) => font.widthOfTextAtSize(l, size) <= max)) break;
    }
    for (let line of lines.slice(0, maxLines)) {
      // Still too long at the smallest size (for example one huge word): cut it instead of running off the page.
      if (font.widthOfTextAtSize(line, size) > max) {
        while (font.widthOfTextAtSize(`${line}...`, size) > max) line = line.slice(0, -1);
        line += "...";
      }
      page.drawText(line, { x: (width - font.widthOfTextAtSize(line, size)) / 2, y, size, font, color });
      y -= size * 1.2;
    }
    return y;
  };

  centred("FCSIT EVENT HUB", height - 88, 13, sansBold, forest);
  centred("Faculty of Computer Science and Information Technology, Universiti Malaya", height - 106, 10.5, sans, muted);
  centred("Certificate of Participation", height - 172, 40, serifBold, forest);
  centred("This certifies that", height - 218, 14, serif, muted);

  const name = printable(serifBold, c.full_name) || "Participant";
  centred(name, height - 262, 32, serifBold);
  page.drawLine({ start: { x: width / 2 - 170, y: height - 274 }, end: { x: width / 2 + 170, y: height - 274 }, thickness: 1.5, color: amber });
  if (c.matric_no) centred(`Matric number ${c.matric_no}`, height - 294, 12, sans, muted);

  centred("attended", height - 324, 14, serif, muted);
  const y = centred(c.event_title, height - 354, 23, serifBold, ink, 2);
  centred(`${longDate.format(new Date(c.start_at))}${c.venue ? `, ${c.venue}` : ""}`, y - 2, 13, serif);

  page.drawText("Organised by", { x: 76, y: 92, size: 9.5, font: sans, color: muted });
  page.drawText(printable(sansBold, c.organiser_name).slice(0, 50) || "FCSIT", { x: 76, y: 75, size: 12, font: sansBold, color: ink });
  const right = (text: string, ty: number, size: number, font: PDFFont, color = ink) =>
    page.drawText(text, { x: width - 76 - font.widthOfTextAtSize(text, size), y: ty, size, font, color });
  right(`Issued ${longDate.format(new Date(c.issued_at))}`, 92, 9.5, sans, muted);
  right(c.certificate_no, 75, 12, sansBold);

  return pdf.save();
}
