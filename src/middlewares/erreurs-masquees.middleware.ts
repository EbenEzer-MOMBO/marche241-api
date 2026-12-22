import { Request, Response, NextFunction } from 'express';

/**
 * Hors développement, retire des réponses d'erreur les détails techniques (`error`, `stack`) que de nombreux
 * contrôleurs y placent (message SQL, chemin, jeton…). Le message métier (`message`, `errors[]`, `code`) reste.
 */
export const masquerDetailsErreurs = (req: Request, res: Response, next: NextFunction) => {
  if (process.env.NODE_ENV === 'development') return next();

  const jsonOriginal = res.json.bind(res);
  res.json = (corps?: any) => {
    if (res.statusCode >= 400 && corps && typeof corps === 'object' && !Array.isArray(corps)) {
      const { error: _erreur, stack: _pile, ...reste } = corps;
      return jsonOriginal(reste);
    }
    return jsonOriginal(corps);
  };
  next();
};
