import { Router, Request, Response, NextFunction } from 'express';
import { ToolService, defaultToolService } from '../../core/tool-service.js';
import { authenticateRequest } from '../../security/identity.js';
import { openApiSpec, openApiYaml } from './spec.js';

function parseCourseIds(raw: unknown): number[] | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const items = Array.isArray(raw) ? raw : String(raw).split(',');
  return items
    .map((s) => String(s).trim())
    .filter(Boolean)
    .map((s) => Number(s));
}

export function createOpenApiRouter(toolService: ToolService = defaultToolService): Router {
  const router = Router();

  // Hosted OpenAPI Schema Documents
  router.get('/openapi.json', (_req: Request, res: Response) => {
    res.contentType('application/json').json(openApiSpec);
  });

  router.get('/openapi.yaml', (_req: Request, res: Response) => {
    res.contentType('text/yaml').send(openApiYaml);
  });

  // Public (unauthenticated) Moodle config lookup by allowlisted uni ID
  router.get('/v1/public-config', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params: Record<string, unknown> = {};
      if (req.query.uni !== undefined) params.uni = req.query.uni;
      res.json(await toolService.getPublicConfig(params));
    } catch (err) {
      next(err);
    }
  });

  router.get('/v1/site-info', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      const params: Record<string, unknown> = {};
      if (req.query.include_functions !== undefined) {
        params.include_functions = req.query.include_functions === 'true';
      }
      res.json(await toolService.getSiteInfo(session, params));
    } catch (err) {
      next(err);
    }
  });

  router.get('/v1/courses', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      const params: Record<string, unknown> = {};
      if (req.query.userid !== undefined) params.userid = req.query.userid;
      res.json(await toolService.getCourses(session, params));
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/v1/courses/:courseid/contents',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const session = await authenticateRequest(req);
        res.json(await toolService.getCourseContents(session, { courseid: req.params.courseid }));
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/v1/assignments', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      const courseids = parseCourseIds(req.query.courseids);
      res.json(await toolService.getAssignments(session, courseids ? { courseids } : {}));
    } catch (err) {
      next(err);
    }
  });

  router.get('/v1/upcoming-events', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      const params: Record<string, unknown> = {};
      if (req.query.courseid !== undefined) params.courseid = req.query.courseid;
      res.json(await toolService.getUpcomingEvents(session, params));
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/v1/courses/:courseid/grades',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const session = await authenticateRequest(req);
        const params: Record<string, unknown> = { courseid: req.params.courseid };
        if (req.query.userid !== undefined) params.userid = req.query.userid;
        res.json(await toolService.getGrades(session, params));
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/v1/notifications', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      const params: Record<string, unknown> = {};
      if (req.query.limit !== undefined) params.limit = req.query.limit;
      if (req.query.offset !== undefined) params.offset = req.query.offset;
      res.json(await toolService.getNotifications(session, params));
    } catch (err) {
      next(err);
    }
  });

  router.post('/v1/files/read', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      res.json(await toolService.readFile(session, req.body));
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/v1/assignments/:assignid/status',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const session = await authenticateRequest(req);
        const params: Record<string, unknown> = { assignid: req.params.assignid };
        if (req.query.userid !== undefined) params.userid = req.query.userid;
        res.json(await toolService.getSubmissionStatus(session, params));
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/v1/forums/posts', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      const params: Record<string, unknown> = {};
      if (req.query.courseid !== undefined) params.courseid = req.query.courseid;
      if (req.query.forumid !== undefined) params.forumid = req.query.forumid;
      if (req.query.limit !== undefined) params.limit = req.query.limit;
      res.json(await toolService.getForumPosts(session, params));
    } catch (err) {
      next(err);
    }
  });

  router.get('/v1/quizzes', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      const courseids = parseCourseIds(req.query.courseids);
      const params: Record<string, unknown> = {
        ...(courseids ? { courseids } : {}),
        ...(req.query.include_attempts !== undefined
          ? { include_attempts: req.query.include_attempts === 'true' }
          : {}),
      };
      res.json(await toolService.getQuizzes(session, params));
    } catch (err) {
      next(err);
    }
  });

  router.get('/v1/study-briefing', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      const params: Record<string, unknown> = {};
      if (req.query.days_ahead !== undefined) params.days_ahead = req.query.days_ahead;
      res.json(await toolService.getStudyBriefing(session, params));
    } catch (err) {
      next(err);
    }
  });

  router.post('/v1/call', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      res.json(await toolService.callFunction(session, req.body));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
