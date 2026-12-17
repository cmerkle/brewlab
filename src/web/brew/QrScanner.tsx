// Scan a QR code with the camera (live), or read one from a photo. The text goes back to the caller; nothing is fetched.
// Decoding is jsQR (pure JS, so it works the same on every browser, iOS Safari included), loaded only when a scanner opens.
import { useEffect, useRef, useState } from "react";
import { FullScreen } from "../ui";

type Decode = (data: Uint8ClampedArray, width: number, height: number, opts?: { inversionAttempts?: string }) => { data: string } | null;
let decoder: Promise<Decode> | null = null;
const loadDecoder = () => (decoder ??= import("jsqr").then((m) => m.default as unknown as Decode).catch((err) => {
  decoder = null;
  throw err;
}));

/** The code in an image, drawn onto `canvas` with its longer side at most `max` pixels; null when there's none. */
function decodeImage(src: CanvasImageSource, w: number, h: number, decode: Decode, canvas: HTMLCanvasElement, max: number): string | null {
  const k = Math.min(1, max / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(src, 0, 0, cw, ch);
  // Printed codes can be light on dark too.
  return decode(ctx.getImageData(0, 0, cw, ch).data, cw, ch, { inversionAttempts: "attemptBoth" })?.data ?? null;
}

type Status = "starting" | "live" | "denied" | "nocamera" | "insecure" | "error" | "decoder-error";
const MESSAGES: Record<Status, string> = {
  starting: "Starting the camera…",
  live: "Point the camera at the code. It reads as soon as the code is in view.",
  denied: "Brewlab isn't allowed to use the camera. Allow it in your browser's settings for this site, or choose a photo of the code.",
  nocamera: "No camera was found. Choose a photo of the code instead.",
  insecure: "The camera only works when Brewlab is opened over https. Choose a photo of the code instead.",
  error: "The camera couldn't start. Choose a photo of the code instead.",
  "decoder-error": "Brewlab couldn't load the QR reader. Reload Brewlab to scan again, or open a CoffeeJSON link or file.",
};

/** A full-screen scanner: the camera live (back camera on phones), with a photo as the way in when there's no camera. */
export function QrScanner({ title = "Scan a QR code", hint, onCode, onClose }: { title?: string; hint?: string; onCode: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const got = useRef(onCode);
  got.current = onCode;
  const canUseCamera = typeof navigator.mediaDevices?.getUserMedia === "function";
  const [status, setStatus] = useState<Status>(!window.isSecureContext ? "insecure" : canUseCamera ? "starting" : "nocamera");
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (status !== "starting") return;
    let stream: MediaStream | null = null, stopped = false, timer = 0;
    const stop = () => { stopped = true; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
    const canvas = document.createElement("canvas");
    (async () => {
      try {
        const decode = await loadDecoder().catch(() => null);
        if (stopped) return;
        if (!decode) { setStatus("decoder-error"); return; }
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
        stream = s;
        if (stopped || !video.current) { stop(); return; }
        const v = video.current;
        v.srcObject = s;
        await v.play().catch(() => { /* autoplay with muted + playsInline; a refusal still shows frames once allowed */ });
        if (stopped) return;
        setStatus("live");
        const tick = () => {
          if (stopped) return;
          if (v.readyState >= 2 && v.videoWidth) {
            const text = decodeImage(v, v.videoWidth, v.videoHeight, decode, canvas, 720);
            if (text) { stop(); navigator.vibrate?.(30); got.current(text); return; }
          }
          timer = window.setTimeout(tick, 120);
        };
        tick();
      } catch (e: any) {
        if (stopped) return;
        stop();
        const name = e?.name ?? "";
        setStatus(name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "nocamera" : "error");
      }
    })();
    return stop; // closing the scanner turns the camera off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fromPhoto = async (f: File | undefined) => {
    if (!f) return;
    setNote(null);
    const decode = await loadDecoder().catch(() => null);
    if (!decode) { setStatus("decoder-error"); return; }
    try {
      const bmp = await createImageBitmap(f);
      const text = decodeImage(bmp, bmp.width, bmp.height, decode, document.createElement("canvas"), 1600);
      bmp.close();
      if (text) got.current(text);
      else setNote("No QR code was found in that photo. Try one taken closer, straight on and in focus.");
    } catch {
      setNote("Brewlab couldn't read that photo.");
    }
    if (photo.current) photo.current.value = "";
  };

  const showVideo = status === "starting" || status === "live";
  return (
    <FullScreen title={title} onClose={onClose}>
      <div className="stack" data-testid="qr-scanner">
        {showVideo && (
          <div className="qr-view">
            <video ref={video} playsInline muted autoPlay aria-label="Camera view" />
            <div className="qr-frame" aria-hidden="true" />
          </div>
        )}
        <p className="muted small" role="status" data-testid="qr-status">{MESSAGES[status]}{hint && status === "live" ? ` ${hint}` : ""}</p>
        {status !== "decoder-error" && <div className="row">
          <button type="button" className={showVideo ? "" : "primary"} onClick={() => photo.current?.click()}>Choose a photo of the code…</button>
        </div>}
        <input ref={photo} type="file" accept="image/*" hidden onChange={(e) => fromPhoto(e.target.files?.[0])} data-testid="qr-photo" aria-label="Photo of a QR code" />
        {note && <p className="note" role="alert">{note}</p>}
      </div>
    </FullScreen>
  );
}
