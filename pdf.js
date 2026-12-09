const margin = 44;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function* wrap(text, fits, preserveSpaces) {
  const finish = (line) => (preserveSpaces ? line : line.trimEnd());
  for (const original of text
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .split("\n")) {
    let line = "";
    for (const token of original.match(/ +|[^ ]+/g) ?? []) {
      const spaces = token.startsWith(" ");
      if (!preserveSpaces && !line && spaces) continue;
      if (fits(line + token)) {
        line += token;
        continue;
      }

      if (line && (line.trim() || fits(token))) {
        yield finish(line);
        line = "";
      }
      if (!preserveSpaces && spaces) continue;
      if (fits(line + token)) {
        line += token;
        continue;
      }

      // Long URLs, code tokens and text without spaces still need to wrap.
      for (const { segment } of graphemes.segment(token)) {
        if (line && !fits(line + segment)) {
          yield finish(line);
          line = "";
        }
        line += segment;
      }
    }
    yield finish(line);
  }
}

export async function makeChatPdf({ title, url, messages }) {
  const { PDFDocument, PageSizes, StandardFonts, rgb } = globalThis.PDFLib;
  const pdf = await PDFDocument.create();
  pdf.setTitle(`YouTube AI Chat — ${title}`);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  const [width, height] = PageSizes.A4;
  const lineWidth = width - 2 * margin;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  function style(font, size, leading, cssFont, components) {
    return {
      font,
      size,
      leading,
      cssFont,
      color: rgb(...components),
      fill: `rgb(${components
        .map((value) => Math.round(value * 255))
        .join(", ")})`,
      supported: new Set(font.getCharacterSet()),
    };
  }
  const titleStyle = style(
    bold,
    20,
    28,
    "bold 20px system-ui",
    [0.09, 0.13, 0.2]
  );
  const metaStyle = style(normal, 10, 15, "10px system-ui", [0.3, 0.34, 0.4]);
  const labelStyle = style(
    bold,
    11,
    17,
    "bold 11px system-ui",
    [0.12, 0.28, 0.51]
  );
  const bodyStyle = style(normal, 11, 17, "11px system-ui", [0.09, 0.13, 0.2]);
  const codeStyle = style(mono, 10, 15, "10px monospace", [0.09, 0.13, 0.2]);

  let page;
  let top = 0;
  function reserve(space) {
    if (top - space < margin) {
      page = pdf.addPage(PageSizes.A4);
      top = height - margin;
    }
  }

  function supports(text, format) {
    for (const char of text) {
      if (!format.supported.has(char.codePointAt(0))) return false;
    }
    return true;
  }

  // Use browser fonts for glyphs outside the standard PDF fonts' character set.
  async function drawUnicode(line, format) {
    context.font = format.cssFont;
    const metrics = context.measureText(line);
    const imageWidth = Math.min(
      Math.floor(lineWidth),
      Math.ceil(metrics.width) + 4
    );
    const ascent = Math.max(
      format.size,
      Math.ceil(metrics.actualBoundingBoxAscent) + 1
    );
    const descent = Math.max(
      format.leading - format.size,
      Math.ceil(metrics.actualBoundingBoxDescent) + 1
    );
    const rowHeight = ascent + descent;
    reserve(rowHeight);

    const scale = 3;
    canvas.width = imageWidth * scale;
    canvas.height = rowHeight * scale;
    context.scale(scale, scale);
    context.fillStyle = "#fff";
    context.fillRect(0, 0, imageWidth, rowHeight);
    context.font = format.cssFont;
    const firstLetter = line.match(/\p{Letter}/u)?.[0] ?? "";
    context.direction = /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(
      firstLetter
    )
      ? "rtl"
      : "ltr";
    context.textAlign = "left";
    context.fillStyle = format.fill;
    context.fillText(line, 2, ascent, imageWidth - 4);
    const imageData = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.95)
    );
    if (!imageData) throw new Error("Could not render a line of the PDF.");
    const image = await pdf.embedJpg(await imageData.arrayBuffer());
    top -= rowHeight;
    page.drawImage(image, {
      x: margin - 2,
      y: top,
      width: imageWidth,
      height: rowHeight,
    });
  }

  async function drawBlock(text, format, preserveSpaces = false) {
    const fits = (line) => {
      if (supports(line, format))
        return format.font.widthOfTextAtSize(line, format.size) <= lineWidth;
      context.font = format.cssFont;
      return context.measureText(line).width + 4 <= lineWidth;
    };
    for (const line of wrap(text, fits, preserveSpaces)) {
      if (line.trim() && !supports(line, format)) {
        await drawUnicode(line, format);
        continue;
      }
      reserve(format.leading);
      if (line.trim()) {
        page.drawText(line, {
          x: margin,
          y: top - format.size,
          font: format.font,
          size: format.size,
          color: format.color,
        });
      }
      top -= format.leading;
    }
  }

  await drawBlock("YouTube AI Chat", metaStyle);
  await drawBlock(title, titleStyle);
  await drawBlock(url, metaStyle);
  top -= 16;

  for (const { role, blocks } of messages) {
    reserve(labelStyle.leading + bodyStyle.leading + 6);
    await drawBlock(role === "user" ? "You" : "YouTube AI", labelStyle);
    for (const { kind, text } of blocks) {
      await drawBlock(
        text,
        kind === "code" ? codeStyle : bodyStyle,
        kind === "code"
      );
      top -= 4;
    }
    top -= 10;
  }

  const pages = pdf.getPages();
  pages.forEach((sheet, index) => {
    sheet.drawText(`${index + 1} / ${pages.length}`, {
      x: margin,
      y: 25,
      font: metaStyle.font,
      size: metaStyle.size,
      color: metaStyle.color,
    });
  });
  return new Blob([await pdf.save()], { type: "application/pdf" });
}
