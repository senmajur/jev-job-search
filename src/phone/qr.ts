/** The pairing code as a picture to scan, drawn on this machine: the code is never sent anywhere to be drawn. */
import qrcode from "qrcode-generator";

export function qrSvg(text: string): string {
  const qr = qrcode(0, "L");
  qr.addData(text, "Byte");
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
}
