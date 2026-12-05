import { markNotificationsReadSchema, notificationQuerySchema } from '@socialhub/shared';
import { validate } from '../../middleware/validate.js';
import * as notifications from './notifications.service.js';

/**
 * The bell. Mounted on the workspace router, so membership is already checked; every member
 * reads and marks only their own notifications.
 */
export function mountNotificationRoutes(scoped) {
  scoped.get('/notifications', validate({ query: notificationQuerySchema }), async (req, res) => {
    res.json(
      await notifications.listNotifications(
        req.workspace,
        req.membership,
        req.user,
        req.valid.query,
      ),
    );
  });

  scoped.post(
    '/notifications/read',
    validate({ body: markNotificationsReadSchema }),
    async (req, res) => {
      res.json(await notifications.markRead(req.workspace, req.user, req.valid.body));
    },
  );
}
