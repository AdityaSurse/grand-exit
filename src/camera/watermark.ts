/* Small test watermark rendered onto the processed webcam canvas in Phase 3. */

export function drawTestWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): void {
  const pad = Math.max(10, Math.round(height * 0.025));
  const boxW = Math.max(42, Math.round(height * 0.088));
  const boxH = Math.max(26, Math.round(height * 0.054));
  const fontSize = Math.max(12, Math.round(boxH * 0.56));
  const x = width - boxW - pad;
  const y = height - boxH - pad;
  const radius = Math.max(4, Math.round(boxH * 0.22));

  ctx.save();
  ctx.fillStyle = 'rgba(20, 17, 15, 0.82)';
  ctx.strokeStyle = '#ffd400';
  ctx.lineWidth = Math.max(1.5, height * 0.003);
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, radius);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffd400';
  ctx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GE', x + boxW / 2, y + boxH / 2 + 0.5);
  ctx.restore();
}
