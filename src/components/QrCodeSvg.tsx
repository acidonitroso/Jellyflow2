import { memo, useMemo } from 'react';
import QRCode from 'qrcode';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
}

export const QrCodeSvg = memo(function QrCodeSvg({
  value,
  size = 188,
  label = 'Codice QR per accesso rapido',
}: QrCodeSvgProps) {
  const matrix = useMemo(() => {
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const cells: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < count; y++) {
        for (let x = 0; x < count; x++) {
          if (qr.modules.get(x, y)) {
            cells.push({ x, y });
          }
        }
      }
      return { count, cells };
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-xl bg-white p-3 text-center text-xs text-zinc-700"
      >
        QR non disponibile
      </div>
    );
  }

  const quietZone = 3;
  const viewSize = matrix.count + quietZone * 2;

  return (
    <div className="inline-flex rounded-xl bg-white p-2.5 shadow-lg ring-1 ring-white/15">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${viewSize} ${viewSize}`}
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
        className="block"
      >
        <rect width={viewSize} height={viewSize} fill="#FFFFFF" />
        {matrix.cells.map((cell) => (
          <rect
            key={`${cell.x}-${cell.y}`}
            x={cell.x + quietZone}
            y={cell.y + quietZone}
            width={1}
            height={1}
            fill="#09090B"
          />
        ))}
      </svg>
    </div>
  );
});
