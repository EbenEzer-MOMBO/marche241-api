import './instrument';
import { logger } from './utils/logger';
import * as Sentry from '@sentry/node';
import app from './app';
import dotenv from 'dotenv';
import os from 'os';
import http from 'http';
import { WebSocketService } from './services/websocket.service';
import { MonitorService } from './services/monitor.service';
import { CronService } from './services/cron.service';
import { closePool } from './config/database';
import { rafraichirLogoEmail } from './services/email-templates/layout';

// Charger les variables d'environnement
dotenv.config();

const port = parseInt(process.env.PORT || '3000', 10);

// Créer le serveur HTTP
const server = http.createServer(app);

// Initialiser le service WebSocket
WebSocketService.initialize(server);

// Démarrer le serveur sur toutes les interfaces réseau (0.0.0.0)
server.listen(port, '0.0.0.0', () => {
  console.log(`🚀 Serveur démarré sur le port ${port}`);
  console.log(`📝 Environnement: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🔗 API disponible localement à l'adresse: http://localhost:${port}${process.env.API_PREFIX || '/api/v1'}`);
  
  // Initialiser le monitoring en production
  if (process.env.NODE_ENV === 'production') {
    const appUrl = process.env.APP_URL || `http://localhost:${port}`;
    MonitorService.initialize(appUrl);
  }

  if (!process.env.IP_HASH_SALT) {
    logger.error('IP_HASH_SALT manquant : statistiques publicitaires non enregistrées et envoi d\'avis en échec');
  }

  // Initialiser les tâches cron
  CronService.init();

  // Charger le logo des emails depuis les assets de marque
  rafraichirLogoEmail();

  // Afficher l'adresse IP locale pour faciliter l'accès depuis d'autres appareils
  const nets = os.networkInterfaces();
  const results: {[key: string]: string[]} = {};

  if (nets) {
    for (const name of Object.keys(nets)) {
      const interfaces = nets[name];
      if (interfaces) {
        for (const net of interfaces) {
          // Ignorer les interfaces non IPv4 et les interfaces de bouclage interne
          if (net.family === 'IPv4' && !net.internal) {
            if (!results[name]) {
              results[name] = [];
            }
            results[name].push(net.address);
          }
        }
      }
    }
  }
  
  // Afficher les adresses IP disponibles
  console.log('\n🌐 API disponible sur le réseau aux adresses suivantes:');
  for (const [dev, addresses] of Object.entries(results)) {
    for (const addr of addresses) {
      console.log(`   http://${addr}:${port}${process.env.API_PREFIX || '/api/v1'}`);
    }
  }
});

// Gestion propre de l'arrêt du serveur
const shutdown = (signal: string): void => {
  console.log(`Signal ${signal} reçu. Arrêt propre du serveur...`);
  MonitorService.cleanup();
  WebSocketService.cleanup();
  CronService.stopAll();
  server.close(async () => {
    await closePool();
    await Sentry.flush(2000);
    console.log('Serveur arrêté avec succès');
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));