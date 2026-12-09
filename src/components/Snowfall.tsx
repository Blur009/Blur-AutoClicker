import { useEffect, useMemo, useRef, useState } from "react";
import { SnowfallCanvas, type SnowfallCanvasConfig } from "react-snowfall";

const SNOWFLAKE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <g fill="none" stroke="#5f8fb5" stroke-width="3" stroke-linecap="round">
    <path d="M12 2v20M3.34 7l17.32 10M20.66 7 3.34 17" />
    <path d="M12 5.5 9.6 3.3M12 5.5l2.4-2.2M12 18.5l-2.4 2.2M12 18.5l2.4 2.2" />
    <path d="M5.1 9.6 3 9M18.9 14.4l2.1.6M5.1 14.4l-2.1.6M18.9 9.6l2.1-.6" />
  </g>
  <g fill="none" stroke="#eaf6ff" stroke-width="1.5" stroke-linecap="round">
    <path d="M12 2v20M3.34 7l17.32 10M20.66 7 3.34 17" />
    <path d="M12 5.5 9.6 3.3M12 5.5l2.4-2.2M12 18.5l-2.4 2.2M12 18.5l2.4 2.2" />
    <path d="M5.1 9.6 3 9M18.9 14.4l2.1.6M5.1 14.4l-2.1.6M18.9 9.6l2.1-.6" />
  </g>
</svg>`;

const SNOWFLAKE_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SNOWFLAKE_SVG)}`;

function useWindowFocus(): boolean {
  const [focused, setFocused] = useState(
    () => !document.hidden && document.hasFocus(),
  );

  useEffect(() => {
    const sync = () => setFocused(!document.hidden && document.hasFocus());
    const handleBlur = () => setFocused(false);

    window.addEventListener("focus", sync);
    window.addEventListener("blur", handleBlur);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return focused;
}

interface SnowfallProps {
  amount: number;
  pauseWhenUnfocused: boolean;
}

function SnowCanvas({ amount, pauseWhenUnfocused }: SnowfallProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const snowfallRef = useRef<SnowfallCanvas | null>(null);
  const pausedRef = useRef(false);
  const focused = useWindowFocus();
  const snowflakeImages = useMemo(() => {
    const image = new Image();
    image.src = SNOWFLAKE_URL;
    return [image];
  }, []);

  const config = useMemo<Partial<SnowfallCanvasConfig>>(
    () => ({
      images: snowflakeImages,
      snowflakeCount: amount,
      radius: [5, 12],
      speed: [0.2, 0.4],
      wind: [-0.35, 0.55],
      rotationSpeed: [-0.6, 1],
      opacity: [0.45, 0.95],
      changeFrequency: 180,
    }),
    [amount, snowflakeImages],
  );
  const initialConfigRef = useRef(config);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const width = canvas.offsetWidth;
      const height = canvas.offsetHeight;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    };

    resize();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(resize)
        : undefined;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);

    const snowfall = new SnowfallCanvas(canvas, initialConfigRef.current);
    snowfallRef.current = snowfall;

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      snowfall.pause();
      snowfallRef.current = null;
    };
  }, []);

  useEffect(() => {
    snowfallRef.current?.updateConfig(config);
  }, [config]);

  useEffect(() => {
    const snowfall = snowfallRef.current;
    if (!snowfall) return;

    const shouldPause = pauseWhenUnfocused && !focused;
    if (shouldPause === pausedRef.current) return;

    if (shouldPause) {
      snowfall.pause();
    } else {
      // The engine measures time since its last frame, so reset it before resuming.
      const clock = snowfall as unknown as { lastUpdate: number };
      clock.lastUpdate = Date.now();
      snowfall.play();
    }
    pausedRef.current = shouldPause;
  }, [focused, pauseWhenUnfocused]);

  return <canvas ref={canvasRef} />;
}

export default function Snowfall(props: SnowfallProps) {
  return (
    <div className="app-snow" aria-hidden="true">
      <SnowCanvas {...props} />
    </div>
  );
}
