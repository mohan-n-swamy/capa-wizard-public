import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import authRoutes from './routes/auth';
import { requireAuth } from './middleware/auth';
import capaRoutes from './routes/capas';
import chatRoutes from './routes/chat';
import timelineRoutes from './routes/timeline';
import incidentQuestionRoutes from './routes/incident-questions';
import fiveWhyRoutes from './routes/five-whys';
import fishboneRoutes from './routes/fishbone';
import actionRoutes from './routes/actions';
import reviewRoutes from './routes/review';
import impactRoutes from './routes/impact-analysis';
import collaboratorRoutes from './routes/collaborators';
import embeddingRoutes from './routes/embeddings';
import evaluateRoutes from './routes/evaluate';
import dashboardRoutes from './routes/dashboard';
import searchRoutes from './routes/search';
import trackingRoutes from './routes/tracking';
import reviewQueueRoutes from './routes/review-queue';
import transcribeRoutes from './routes/transcribe';
import usersRoutes from './routes/users';
import { resolveCapaId } from './middleware/resolve-capa-id';
import { startQueueProcessor } from './services/embedding-service';

dotenv.config();

const app = express();
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173', credentials: true }));
app.use(cookieParser());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'capa-wizard-api', timestamp: new Date().toISOString() });
});

// Auth routes
app.use('/api/auth', authRoutes);

// Resolve capa_number → UUID for all CAPA sub-routes
app.use('/api/capas/:id', resolveCapaId);

// All CAPA routes require authentication
app.use('/api/capas', requireAuth, capaRoutes);
app.use('/api/capas', requireAuth, chatRoutes);
app.use('/api/capas', requireAuth, timelineRoutes);
app.use('/api/capas', requireAuth, incidentQuestionRoutes);
app.use('/api/capas', requireAuth, fishboneRoutes);
app.use('/api/capas', requireAuth, fiveWhyRoutes);
app.use('/api/capas', requireAuth, actionRoutes);
app.use('/api/capas', requireAuth, reviewRoutes);
app.use('/api/capas', requireAuth, impactRoutes);
app.use('/api/capas', requireAuth, collaboratorRoutes);
app.use('/api/capas', requireAuth, embeddingRoutes);
app.use('/api/capas', requireAuth, evaluateRoutes);

// Dashboard & Search — separate base paths (not under /api/capas)
app.use('/api/users', requireAuth, usersRoutes);
app.use('/api/dashboard', requireAuth, dashboardRoutes);
app.use('/api/search', requireAuth, searchRoutes);
app.use('/api/tracking', requireAuth, trackingRoutes);
app.use('/api/review-queue', requireAuth, reviewQueueRoutes);

// Transcribe — auth handled per-route inside transcribe.ts
app.use('/api', transcribeRoutes);

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`CAPA Wizard API running on port ${PORT}`);
  startQueueProcessor().catch(err =>
    console.error('Failed to start embedding queue processor:', err)
  );
});
