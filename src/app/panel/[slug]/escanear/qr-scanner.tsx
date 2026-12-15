"use client";

import { useEffect, useRef, useState } from "react";

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/**
 * Lector de QR con la cámara trasera. Usa BarcodeDetector nativo cuando existe
 * (Android/Chrome) y ZXing como respaldo (iOS Safari). Llama onResult una vez por lectura.
 */
export function QrScanner({ onResult, paused }: { onResult: (text: string) => void; paused: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const cb = useRef(onResult);
  useEffect(() => {
    cb.current = onResult;
  }, [onResult]);

  useEffect(() => {
    if (paused) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let zxingControls: { stop: () => void } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function start() {
      try {
        const video = videoRef.current;
        if (!video) return;
        const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
        if (BD) {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
          video.srcObject = stream;
          await video.play();
          const detector = new BD({ formats: ["qr_code"] });
          const tick = async () => {
            if (stopped) return;
            try {
              const codes = await detector.detect(video);
              if (codes[0]?.rawValue) {
                cb.current(codes[0].rawValue);
                return;
              }
            } catch {
              /* frame no disponible aún */
            }
            timer = setTimeout(tick, 200);
          };
          tick();
        } else {
          const { BrowserQRCodeReader } = await import("@zxing/browser");
          const reader = new BrowserQRCodeReader();
          zxingControls = await reader.decodeFromConstraints({ video: { facingMode: "environment" } }, video, (result) => {
            if (result && !stopped) {
              zxingControls?.stop();
              cb.current(result.getText());
            }
          });
        }
      } catch (e) {
        const name = (e as { name?: string }).name;
        setError(
          name === "NotAllowedError"
            ? "Permite el acceso a la cámara para escanear, o escribe el código manualmente."
            : "No se pudo abrir la cámara. Escribe el código manualmente.",
        );
      }
    }
    start();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      zxingControls?.stop();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [paused]);

  return (
    <div className="relative overflow-hidden rounded-card bg-primary">
      <video ref={videoRef} className="aspect-square w-full object-cover" muted playsInline aria-label="Vista de la cámara" />
      {/* Visor: cuatro esquinas en latón claro sobre el carbón (decorativo). */}
      <div aria-hidden className="pointer-events-none absolute inset-10">
        <span className="absolute left-0 top-0 size-10 rounded-tl-2xl border-l-[3px] border-t-[3px] border-brass-light" />
        <span className="absolute right-0 top-0 size-10 rounded-tr-2xl border-r-[3px] border-t-[3px] border-brass-light" />
        <span className="absolute bottom-0 left-0 size-10 rounded-bl-2xl border-b-[3px] border-l-[3px] border-brass-light" />
        <span className="absolute bottom-0 right-0 size-10 rounded-br-2xl border-b-[3px] border-r-[3px] border-brass-light" />
      </div>
      {error ? <p className="absolute inset-0 grid place-items-center bg-primary p-8 text-center text-base text-primary-foreground">{error}</p> : null}
    </div>
  );
}
