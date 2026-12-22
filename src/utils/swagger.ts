import swaggerJSDoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';
import { Application } from 'express';
import dotenv from 'dotenv';

// Charger les variables d'environnement
dotenv.config();

// Options de configuration Swagger
const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Marché 241 API',
      version: process.env.APP_VERSION || '1.0.0',
      description: 'API pour la plateforme de commerce électronique Marché 241',
      contact: {
        name: 'Eben Ezer MOMBO',
        email: 'contact@marche241.com'
      },
      license: {
        name: 'ISC',
        url: 'https://opensource.org/licenses/ISC'
      }
    },
    servers: [
      {
        url: process.env.API_URL || 'http://localhost:3000',
        description: 'Serveur de développement'
      }
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT'
        },
        serviceKey: {
          type: 'apiKey',
          in: 'header',
          name: 'x-service-key',
          description: 'Clé de service du back-office Marché 241 (ADMIN_SERVICE_KEY)'
        }
      }
    },
    security: [
      {
        bearerAuth: []
      }
    ]
  },
  apis: [
    './src/routes/*.ts',
    './src/utils/swagger-schemas.validation.ts',
    './src/utils/swagger-schemas.ts',
    './src/utils/swagger-schemas.auth.ts',
    './src/utils/swagger-schemas.commune.ts',
    './src/utils/swagger-schemas.transaction.ts',
    './src/utils/swagger-schemas.paiement.ts',
    './src/utils/swagger-schemas.commande.ts'
  ] // Chemins vers les fichiers avec les annotations JSDoc
};

// Générer la spécification Swagger
const swaggerSpec = swaggerJSDoc(swaggerOptions);

/**
 * Fonction pour configurer Swagger dans l'application Express
 * @param app Application Express
 */
export const setupSwagger = (app: Application): void => {
  // La documentation décrit toute la surface de l'API : hors développement, activation explicite seulement.
  if (process.env.NODE_ENV !== 'development' && process.env.SWAGGER_ENABLED !== 'true') return;

  // Route pour la documentation Swagger
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  
  // Route pour obtenir la spécification Swagger au format JSON
  app.get('/api/docs.json', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerSpec);
  });
  
  console.log('📚 Documentation Swagger disponible à l\'adresse: /api/docs');
};

export default setupSwagger;
