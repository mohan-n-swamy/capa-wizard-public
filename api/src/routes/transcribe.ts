import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB max
});

router.post(
  '/transcribe',
  requireAuth,
  upload.single('audio'),
  async (req, res) => {
    if (!req.file) {
      return res
        .status(400)
        .json({ error: 'missing_audio', detail: 'No audio file provided' });
    }

    const blob = new Blob([new Uint8Array(req.file.buffer)], { type: req.file.mimetype });
    const form = new FormData();
    form.append('file', blob, 'audio.webm');
    form.append('lang', (req.body.lang as string) || 'en');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const sttRes = await fetch('http://stt:8200/transcribe', {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });

      clearTimeout(timeout);

      if (!sttRes.ok) {
        return res.status(sttRes.status).json(await sttRes.json());
      }

      res.json(await sttRes.json());
    } catch (err) {
      clearTimeout(timeout);
      if (err instanceof Error && err.name === 'AbortError') {
        return res.status(504).json({
          error: 'stt_timeout',
          detail: 'STT service did not respond within 30s',
        });
      }
      return res.status(502).json({
        error: 'stt_unavailable',
        detail: 'Could not reach STT service',
      });
    }
  }
);

export default router;
