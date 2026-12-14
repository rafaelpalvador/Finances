import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Image as ImageIcon, QrCode, RefreshCw, X } from 'lucide-react';
import { decodeQrFromImageDataUrl } from '../services/qrFiscalParser';
import { isAndroidApp, pickImageFromNativeGallery } from '../services/shareBridge';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (rawQrText: string) => void;
}

export function QrScannerModal({ open, onClose, onDetected }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const handledRef = useRef(false);

  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'error'>('starting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [decodingImage, setDecodingImage] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  function stopCamera() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    handledRef.current = false;
    let cancelled = false;

    async function startScanner() {
      setCameraState('starting');
      setErrorMsg(null);

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState('error');
        setErrorMsg(
          'Câmera ao vivo indisponível neste navegador. Use "Ler QR de uma Foto" abaixo ou cole o texto do QR.',
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();
        if (cancelled) return;
        setCameraState('active');

        const BarcodeDetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats?: string[] }) => {
              detect: (source: CanvasImageSource) => Promise<{ rawValue?: string }[]>;
            };
          }
        ).BarcodeDetector;
        const nativeDetector = BarcodeDetectorCtor
          ? new BarcodeDetectorCtor({ formats: ['qr_code'] })
          : null;

        let lastScanTs = 0;

        const scanFrame = async (ts: number) => {
          if (cancelled || handledRef.current) return;
          if (ts - lastScanTs >= 140 && video.readyState >= video.HAVE_CURRENT_DATA) {
            lastScanTs = ts;
            let detectedText: string | null = null;

            if (nativeDetector) {
              try {
                const hits = await nativeDetector.detect(video);
                detectedText = hits.find((h) => h.rawValue?.trim())?.rawValue?.trim() ?? null;
              } catch {
                // Fallback to jsQR below
              }
            }

            if (!detectedText) {
              const canvas = canvasRef.current;
              const vw = video.videoWidth;
              const vh = video.videoHeight;
              if (canvas && vw > 0 && vh > 0) {
                const scale = Math.min(1, 720 / Math.max(vw, vh));
                const w = Math.max(1, Math.round(vw * scale));
                const h = Math.max(1, Math.round(vh * scale));
                if (canvas.width !== w) canvas.width = w;
                if (canvas.height !== h) canvas.height = h;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(video, 0, 0, w, h);
                  const imgData = ctx.getImageData(0, 0, w, h);
                  const res = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
                  if (res?.data?.trim()) {
                    detectedText = res.data.trim();
                  }
                }
              }
            }

            if (detectedText && !handledRef.current) {
              handledRef.current = true;
              stopCamera();
              onDetected(detectedText);
              return;
            }
          }

          if (!cancelled && !handledRef.current) {
            rafRef.current = requestAnimationFrame((nextTs) => {
              void scanFrame(nextTs);
            });
          }
        };

        rafRef.current = requestAnimationFrame((ts) => {
          void scanFrame(ts);
        });
      } catch (err) {
        if (cancelled) return;
        setCameraState('error');
        const msg = err instanceof Error ? err.message : '';
        if (/permission|denied|notallowed/i.test(msg)) {
          setErrorMsg(
            'Permissão de câmera negada. Libere a câmera nas configurações do Android ou toque em "Ler QR de uma Foto" abaixo.',
          );
        } else {
          setErrorMsg(
            'Não foi possível iniciar a câmera neste aparelho. Use "Ler QR de uma Foto" abaixo para ler um QR da Galeria.',
          );
        }
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, retryTick, onDetected]);

  async function handleDecodeDataUrl(dataUrl: string) {
    setDecodingImage(true);
    setErrorMsg(null);
    try {
      const text = await decodeQrFromImageDataUrl(dataUrl);
      if (text) {
        handledRef.current = true;
        stopCamera();
        onDetected(text);
      } else {
        setErrorMsg(
          'Nenhum QR Code nítido encontrado nesta foto. Aproxime mais do QR Code ou use a opção "Enviar Foto" com Google Gemini.',
        );
      }
    } catch {
      setErrorMsg('Erro ao processar a foto. Tente outra imagem mais nítida do QR Code.');
    } finally {
      setDecodingImage(false);
    }
  }

  async function handlePickPhotoForQr() {
    if (isAndroidApp()) {
      const res = await pickImageFromNativeGallery();
      if (res.cancelled) return;
      if (res.image?.dataUrl) {
        await handleDecodeDataUrl(res.image.dataUrl);
        return;
      }
    }
    fileInputRef.current?.click();
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl) void handleDecodeDataUrl(dataUrl);
    };
    reader.readAsDataURL(file);
  }

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Leitor de QR Code Fiscal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 120,
        background: 'rgba(0, 0, 0, 0.72)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="surface stack-md"
        style={{
          width: '100%',
          maxWidth: 460,
          maxHeight: '92vh',
          overflowY: 'auto',
          position: 'relative',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <QrCode size={18} color="var(--brand)" />
            <h2 className="surface-title">Escanear QR Code Fiscal</h2>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Fechar scanner"
          >
            <X size={17} />
          </button>
        </div>

        <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: -8 }}>
          Aponte a câmera para o QR Code da fatura (Portugal AT / e-Fatura, Brasil NFC-e / SAT /
          PIX ou Europa SEPA). Leitura 100% offline.
        </p>

        <div
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: '4 / 3',
            borderRadius: 16,
            overflow: 'hidden',
            background: '#0a0a0c',
            display: 'grid',
            placeItems: 'center',
          }}
        >
          <video
            ref={videoRef}
            muted
            playsInline
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: cameraState === 'active' ? 'block' : 'none',
            }}
          />
          <canvas ref={canvasRef} style={{ display: 'none' }} />

          {cameraState === 'active' && (
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                width: '62%',
                aspectRatio: '1 / 1',
                maxWidth: 220,
                border: '2.5px solid var(--brand)',
                borderRadius: 18,
                boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.36)',
                pointerEvents: 'none',
              }}
            />
          )}

          {cameraState === 'starting' && (
            <div style={{ textAlign: 'center', color: '#e5e5ea', padding: 18 }}>
              <Camera size={28} style={{ marginBottom: 8, opacity: 0.85 }} />
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>Iniciando câmera traseira...</div>
              <div style={{ fontSize: 12, opacity: 0.72, marginTop: 4 }}>
                Aceite a permissão de câmera se o Android solicitar.
              </div>
            </div>
          )}

          {cameraState === 'error' && (
            <div style={{ textAlign: 'center', color: '#e5e5ea', padding: 18 }}>
              <QrCode size={28} style={{ marginBottom: 8, opacity: 0.85 }} />
              <div style={{ fontSize: 13, lineHeight: 1.45, opacity: 0.9 }}>
                {errorMsg || 'Câmera indisponível neste momento.'}
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 12 }}
                onClick={() => setRetryTick((n) => n + 1)}
              >
                <RefreshCw size={13} />
                Tentar câmera novamente
              </button>
            </div>
          )}
        </div>

        {errorMsg && cameraState !== 'error' && (
          <div
            className="surface-tight"
            style={{
              background: 'var(--expense-soft)',
              color: 'var(--expense)',
              fontSize: 12.5,
            }}
          >
            {errorMsg}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleFileInput}
        />

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: '1 1 180px' }}
            disabled={decodingImage}
            onClick={() => void handlePickPhotoForQr()}
          >
            <ImageIcon size={15} />
            {decodingImage ? 'Lendo QR da foto...' : 'Ler QR de uma Foto'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
