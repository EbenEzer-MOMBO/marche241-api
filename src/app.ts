import './instrument';
import * as Sentry from '@sentry/node';
import express, { Application } from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';
import routes from './routes';
import { errorHandler, notFound } from './middlewares/error.middleware';
import { requestLogger, errorLogger } from './middlewares/logger.middleware';
import { setupSwagger } from './utils/swagger';
import { masquerDetailsErreurs } from './middlewares/erreurs-masquees.middleware';
import { EmailService } from './services/email.service';
import { MonitorService } from './services/monitor.service';

// Charger les variables d'environnement
dotenv.config();

// Initialiser les services
EmailService.initialize();

const app: Application = express();
const port = parseInt(process.env.PORT || '3000', 10);

// Derrière le proxy de l'hébergeur, req.ip doit être l'IP du client (X-Forwarded-For) et non celle du proxy :
// sinon tous les visiteurs partagent le même quota des limiteurs (express-rate-limit) et Turnstile reçoit
// l'IP du proxy. TRUST_PROXY_HOPS = nombre de proxys de confiance (1 sur Render, 0 en local sans proxy).
app.set('trust proxy', Number.parseInt(process.env.TRUST_PROXY_HOPS ?? '1', 10) || false);

// Middlewares
// En-têtes de sécurité (et retrait de X-Powered-By). Les images servies par l'API sont affichées par le front,
// sur une autre origine : la politique CORP par défaut (same-origin) les bloquerait.
app.disable('x-powered-by');
// Referrer-Policy : le `no-referrer` par défaut priverait les annonceurs de l'origine des clics (redirection 302).
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use(masquerDetailsErreurs);

app.use(cors({
  origin: [
    // CORS_ORIGIN : une ou plusieurs origines séparées par des virgules (front, scanner scan.marche241.ga…)
    ...(process.env.CORS_ORIGIN || '*').split(',').map((o) => o.trim()).filter(Boolean),
    // Scanner PWA en développement seulement
    ...(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:3002']),
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://192.168.1.7:3000',
    'http://192.168.1.6:3000',
    'http://192.168.1.2:3000',
    'http://192.168.1.138:3000',
    'https://marche241-production.up.railway.app',
    'https://marche241-backend-production.up.railway.app',
    'https://marche241.netlify.app',
    'https://marche241-api.onrender.com',
    'https://marche241.ga'
  ],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-cf-token', 'x-boutique-preview', 'x-skip-view-tracking'],
  credentials: true,
  optionsSuccessStatus: 200
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Logger middleware
app.use(requestLogger);

// Middleware pour désactiver le cache pour les routes API
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
  }
  next();
});

// Déterminer le chemin des fichiers statiques
const publicPath = process.env.NODE_ENV === 'production'
  ? path.join(__dirname, 'public')
  : path.join(__dirname, '..', 'src', 'public');

// Servir les fichiers statiques s'ils existent
if (fs.existsSync(publicPath)) {
  app.use(express.static(publicPath));
}

const imagesCandidates = [
  path.join(__dirname, 'public', 'images'),
  path.join(__dirname, '..', 'public', 'images'),
  path.join(__dirname, '..', 'src', 'public', 'images'),
];
for (const imagesPath of imagesCandidates) {
  if (fs.existsSync(imagesPath)) {
    app.use('/images', express.static(imagesPath));
  }
}

// Configurer Swagger
setupSwagger(app);

// Rate limiter global pour l'API
import { standardLimiter } from './middlewares/rate-limit.middleware';
app.use('/api/', standardLimiter);

// Routes API
app.use(routes);

// Route racine
app.get('/', (req, res) => {
  const indexPath = path.join(publicPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.json({
      message: 'Bienvenue sur l\'API Marché 241',
      version: process.env.APP_VERSION || '1.0.0',
      documentation: '/api-docs',
      status: 'online',
      timestamp: new Date().toISOString()
    });
  }
});

// Route pour vérifier que l'API fonctionne
app.get('/api/status', (req, res) => {
  res.json({
    message: 'Bienvenue sur l\'API Marché 241',
    version: process.env.APP_VERSION || '1.0.0',
    status: 'online',
    timestamp: new Date().toISOString()
  });
});

// Route de health check pour le monitoring
app.get('/health', (req, res) => {
  const status = MonitorService.getStatus();
  res.status(200).json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    monitor: {
      lastPing: status.lastPingTime,
      isActive: status.isActive
    }
  });
});

// Route de test pour vérifier l'intégration Sentry (erreur volontaire)
// Désactivée en production pour éviter qu'elle soit déclenchée publiquement
// sans authentification et ne pollue le projet Sentry.
if (process.env.NODE_ENV !== 'production') {
  app.get('/debug-sentry', (req, res) => {
    Sentry.logger.info('User triggered test error', {
      action: 'test_error_endpoint',
    });
    throw new Error('My first Sentry error!');
  });
}

// Middleware pour les routes non trouvées
app.use(notFound);

// Middleware de journalisation des erreurs
app.use(errorLogger);

// Le handler d'erreurs Sentry doit être enregistré après les contrôleurs
// et avant tout autre middleware de gestion d'erreurs
Sentry.setupExpressErrorHandler(app);

// Middleware de gestion des erreurs
app.use(errorHandler);

export default app;