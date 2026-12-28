import QRCode from "qrcode";

/**
 * Generates a crisp, quiet inline SVG QR code for the print Colophon
 * linking back to the live digital issue (`/magazine/[issue]`).
 */
export async function generateColophonQrSvg(
  url: string,
  darkColor = "#1a1815",
): Promise<string> {
  const safeUrl = url.trim();
  if (!safeUrl) {
    return "";
  }
  try {
    return await QRCode.toString(safeUrl, {
      type: "svg",
      margin: 0,
      errorCorrectionLevel: "M",
      color: {
        dark: darkColor,
        light: "#00000000",
      },
    });
  } catch {
    return "";
  }
}
