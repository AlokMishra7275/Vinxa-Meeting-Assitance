import { useEffect, useRef } from 'react';

export function WaveformVisualizer({ audioEngine, isRecording, isPaused }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    const bins = new Uint8Array(64);
    let rafId = null;

    const draw = () => {
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      let hasSignal = false;
      if (isRecording && !isPaused && audioEngine) {
        hasSignal = audioEngine.getWaveformData(bins);
      }

      const barCount = 44;
      const gap = 4;
      const barWidth = (width - gap * (barCount - 1)) / barCount;
      const centerY = height / 2;

      for (let i = 0; i < barCount; i += 1) {
        const rawVal = hasSignal ? bins[Math.min(i, bins.length - 1)] / 255 : 0;
        const barHeight = Math.max(4, rawVal * (height - 12));
        const x = i * (barWidth + gap);
        const y = centerY - barHeight / 2;

        const gradient = ctx.createLinearGradient(0, y, 0, y + barHeight);
        if (isRecording && !isPaused) {
          gradient.addColorStop(0, '#818cf8');
          gradient.addColorStop(1, '#38bdf8');
        } else if (isPaused) {
          gradient.addColorStop(0, '#f59e0b');
          gradient.addColorStop(1, '#d97706');
        } else {
          gradient.addColorStop(0, 'rgba(148,163,184,0.28)');
          gradient.addColorStop(1, 'rgba(148,163,184,0.16)');
        }

        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 3);
        ctx.fill();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [audioEngine, isRecording, isPaused]);

  return (
    <div className="w-full h-20 rounded-xl bg-[#0b101b] border border-white/[0.06] px-4 flex items-center justify-center overflow-hidden">
      <canvas ref={canvasRef} width={720} height={72} className="w-full h-16" />
    </div>
  );
}
