import { useEffect, useRef } from 'react';
import type { MediaItem } from '../types/media';

interface DemoCinemaPlayerProps {
  item: MediaItem;
  isPlaying: boolean;
  muted: boolean;
  playbackRate: number;
  initialTime?: number;
  seekRequest: { itemId: string; time: number; seq: number } | null;
  onTimeUpdate: (currentTime: number, duration: number) => void;
  onEnded: () => void;
  onTogglePlay: () => void;
  expanded?: boolean;
  immersive?: boolean;
  hideCursor?: boolean;
  restartSeq?: number;
}

/**
 * High-FPS interactive HTML5 Canvas cinema renderer for built-in Demo Video items.
 * Provides authentic 60fps camera motion, atmospheric lighting, seeking, playback speed,
 * and automatic onEnded advancement without relying on fragile external video hosts.
 */
export function DemoCinemaPlayer({
  item,
  isPlaying,
  muted,
  playbackRate,
  initialTime = 0,
  seekRequest,
  onTimeUpdate,
  onEnded,
  onTogglePlay,
  expanded = false,
  immersive = false,
  hideCursor = false,
  restartSeq = 0,
}: DemoCinemaPlayerProps) {
  const duration = item.durationSec || 12;
  const clampedInitialTime = Math.max(0, Math.min(duration, initialTime));

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const timeRef = useRef(clampedInitialTime);
  const endedRef = useRef(false);
  const lastFrameRef = useRef<number | null>(null);
  const lastAppliedSeekSeqRef = useRef<number>(-1);

  const initialTimeRef = useRef(clampedInitialTime);
  const isPlayingRef = useRef(isPlaying);
  const rateRef = useRef(playbackRate);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onEndedRef = useRef(onEnded);

  initialTimeRef.current = clampedInitialTime;
  isPlayingRef.current = isPlaying;
  rateRef.current = playbackRate;
  onTimeUpdateRef.current = onTimeUpdate;
  onEndedRef.current = onEnded;

  // Initialize timeline when item changes or when an explicit restart/visit occurs
  useEffect(() => {
    const startSec = Math.max(0, Math.min(duration, initialTimeRef.current));
    timeRef.current = startSec;
    endedRef.current = false;
    lastFrameRef.current = null;
    onTimeUpdateRef.current(startSec, duration);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = item.fullUrl;
    img.onload = () => {
      imgRef.current = img;
    };
    return () => {
      imgRef.current = null;
    };
  }, [item.id, item.fullUrl, duration, restartSeq]);

  // Apply external seek requests from the timeline scrubber (once per seq and strictly for matching item)
  useEffect(() => {
    if (!seekRequest || seekRequest.itemId !== item.id) return;
    if (seekRequest.seq === lastAppliedSeekSeqRef.current) return;
    lastAppliedSeekSeqRef.current = seekRequest.seq;
    timeRef.current = Math.max(0, Math.min(duration, seekRequest.time));
    endedRef.current = false;
    onTimeUpdateRef.current(timeRef.current, duration);
  }, [seekRequest, item.id, duration]);

  // Optional gentle ambient audio texture via Web Audio API when unmuted
  useEffect(() => {
    if (muted || !isPlaying) return;
    let audioCtx: AudioContext | null = null;
    let gainNode: GainNode | null = null;
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioContextCtor) return;
      audioCtx = new AudioContextCtor();
      const bufferSize = audioCtx.sampleRate * 2;
      const noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        output[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = output[i];
        output[i] *= 0.8;
      }
      const source = audioCtx.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value =
        item.demoMotion === 'night-glide' ? 520 : item.demoMotion === 'drone-orbit' ? 360 : 280;

      gainNode = audioCtx.createGain();
      gainNode.gain.value = 0.045;

      source.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      source.start();
    } catch {
      // Ignore if browser blocks audio before interaction
    }
    return () => {
      try {
        if (gainNode) gainNode.disconnect();
        if (audioCtx) void audioCtx.close();
      } catch {
        // ignore cleanup error
      }
    };
  }, [muted, isPlaying, item.demoMotion]);

  // Main 60fps canvas animation loop
  useEffect(() => {
    let rafId = 0;
    let lastEmit = 0;

    const renderFrame = (now: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      }
      const dt = Math.min(0.1, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;

      if (isPlayingRef.current && !endedRef.current) {
        timeRef.current += dt * rateRef.current;
        if (timeRef.current >= duration) {
          timeRef.current = duration;
          endedRef.current = true;
          onTimeUpdateRef.current(duration, duration);
          onEndedRef.current();
        } else if (now - lastEmit > 60) {
          lastEmit = now;
          onTimeUpdateRef.current(timeRef.current, duration);
        }
      }

      const canvas = canvasRef.current;
      const img = imgRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.fillStyle = '#09090B';
          ctx.fillRect(0, 0, w, h);

          if (img && img.naturalWidth > 0) {
            const p = Math.min(1, timeRef.current / Math.max(0.001, duration));
            const motion = item.demoMotion || 'alpine-pan';

            let scale = 1.06 + p * 0.12;
            let offsetX = (0.5 - p) * w * 0.06;
            let offsetY = Math.sin(p * Math.PI) * h * 0.015;

            if (motion === 'drone-orbit') {
              scale = 1.15 - p * 0.09;
              offsetX = (p - 0.5) * w * 0.08;
              offsetY = (0.5 - p) * h * 0.04;
            } else if (motion === 'night-glide') {
              scale = 1.05 + p * 0.14;
              offsetX = (p - 0.5) * w * 0.05;
              offsetY = Math.sin(p * Math.PI * 2) * h * 0.008;
            }

            const drawW = w * scale;
            const drawH = h * scale;
            const dx = (w - drawW) / 2 + offsetX;
            const dy = (h - drawH) / 2 + offsetY;

            ctx.save();
            ctx.drawImage(img, dx, dy, drawW, drawH);

            // Subtle atmospheric cinema overlays matched to scene
            if (motion === 'night-glide') {
              // Gentle diagonal rain streaks & warm bokeh shimmer
              ctx.strokeStyle = 'rgba(255, 224, 178, 0.12)';
              ctx.lineWidth = 1.2;
              for (let i = 0; i < 42; i++) {
                const rx = ((i * 97 + timeRef.current * 140) % (w + 120)) - 60;
                const ry = ((i * 53 + timeRef.current * 460) % (h + 120)) - 60;
                ctx.beginPath();
                ctx.moveTo(rx, ry);
                ctx.lineTo(rx - 8, ry + 26);
                ctx.stroke();
              }
            } else {
              // Warm golden atmospheric drift light
              const grad = ctx.createRadialGradient(
                w * (0.25 + p * 0.5),
                h * 0.25,
                20,
                w * (0.25 + p * 0.5),
                h * 0.25,
                w * 0.65
              );
              grad.addColorStop(0, 'rgba(255, 232, 195, 0.10)');
              grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
              ctx.fillStyle = grad;
              ctx.fillRect(0, 0, w, h);
            }
            ctx.restore();
          }
        }
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [duration, item.demoMotion]);

  return (
    <div
      onClick={onTogglePlay}
      className={`relative flex items-center justify-center overflow-hidden bg-black ${
        immersive
          ? 'h-[100dvh] w-full max-h-[100dvh] max-w-full rounded-none'
          : 'max-h-full max-w-full rounded-lg shadow-2xl'
      } ${hideCursor ? 'cursor-none' : 'cursor-pointer'}`}
    >
      <canvas
        ref={canvasRef}
        width={1280}
        height={720}
        className={`${
          immersive
            ? 'h-[100dvh] w-full max-h-[100dvh] max-w-full'
            : expanded
            ? 'max-h-full max-w-full sm:max-h-[calc(100vh-104px)] sm:max-w-[94vw]'
            : 'max-h-[76dvh] max-w-full sm:max-h-[76vh] sm:max-w-[92vw]'
        } object-contain`}
        aria-label={`Riproduzione video: ${item.title}`}
      />
    </div>
  );
}
