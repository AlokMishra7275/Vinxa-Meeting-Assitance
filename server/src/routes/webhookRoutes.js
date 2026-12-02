import mongoose from 'mongoose';
import { Router } from 'express';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';
import { encryptSecret } from '../utils/cryptoSecrets.js';
import { testWebhookConnection, validateWebhookUrl } from '../services/webhookService.js';

const router = Router();
router.use(requireAuth);

export function serializeWebhookConfig(webhook) {
  return {
    id: String(webhook._id),
    name: webhook.name,
    type: webhook.type,
    url: webhook.url,
    authScheme: webhook.authScheme || 'none',
    authHeaderName: webhook.authHeaderName || 'Authorization',
    emailOrUser: webhook.emailOrUser || '',
    projectKey: webhook.projectKey || '',
    organization: webhook.organization || '',
    issueType: webhook.issueType || 'Task',
    workItemType: webhook.workItemType || 'Task',
    enabled: webhook.enabled !== false,
    hasSecret: Boolean(webhook.encryptedSecret),
    lastTestedAt: webhook.lastTestedAt || null,
    lastTestOk: typeof webhook.lastTestOk === 'boolean' ? webhook.lastTestOk : null,
    lastTestMessage: webhook.lastTestMessage || '',
  };
}

router.get('/', async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('+integrations.webhooks.encryptedSecret').lean();
    const list = (user?.integrations?.webhooks || []).map(serializeWebhookConfig);
    return res.json({ webhooks: list });
  } catch (err) {
    console.error('[Webhooks] List error:', err);
    return res.status(500).json({ error: 'Failed to load webhook integrations.' });
  }
});

router.post('/', async (req, res) => {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    if (!name) {
      return res.status(400).json({ error: 'Integration name is required.' });
    }
    const cleanUrl = validateWebhookUrl(body.url);
    const type = ['generic', 'jira', 'azure_devops'].includes(body.type) ? body.type : 'generic';
    const authScheme = ['none', 'bearer', 'basic', 'api_key'].includes(body.authScheme)
      ? body.authScheme
      : 'none';

    const webhookDoc = {
      name: name.slice(0, 80),
      type,
      url: cleanUrl,
      authScheme,
      authHeaderName: String(body.authHeaderName || 'Authorization').trim().slice(0, 80) || 'Authorization',
      encryptedSecret: body.secret ? encryptSecret(String(body.secret)) : '',
      emailOrUser: String(body.emailOrUser || '').trim().slice(0, 160),
      projectKey: String(body.projectKey || '').trim().slice(0, 80),
      organization: String(body.organization || '').trim().slice(0, 120),
      issueType: String(body.issueType || 'Task').trim().slice(0, 60) || 'Task',
      workItemType: String(body.workItemType || 'Task').trim().slice(0, 60) || 'Task',
      enabled: body.enabled !== false,
    };

    const user = await User.findById(req.user.id).select('+integrations.webhooks.encryptedSecret');
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (!user.integrations) user.integrations = { webhooks: [] };
    user.integrations.webhooks.push(webhookDoc);
    await user.save();

    const created = user.integrations.webhooks[user.integrations.webhooks.length - 1];
    return res.status(201).json({ webhook: serializeWebhookConfig(created) });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Invalid webhook configuration.' });
  }
});

router.patch('/:webhookId', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.webhookId)) {
    return res.status(400).json({ error: 'Invalid integration ID.' });
  }
  try {
    const user = await User.findById(req.user.id).select('+integrations.webhooks.encryptedSecret');
    const hook = user?.integrations?.webhooks?.id(req.params.webhookId);
    if (!hook) return res.status(404).json({ error: 'Integration not found.' });

    const body = req.body || {};
    if (typeof body.name === 'string' && body.name.trim()) hook.name = body.name.trim().slice(0, 80);
    if (['generic', 'jira', 'azure_devops'].includes(body.type)) hook.type = body.type;
    if (typeof body.url === 'string' && body.url.trim()) hook.url = validateWebhookUrl(body.url);
    if (['none', 'bearer', 'basic', 'api_key'].includes(body.authScheme)) hook.authScheme = body.authScheme;
    if (typeof body.authHeaderName === 'string') {
      hook.authHeaderName = body.authHeaderName.trim().slice(0, 80) || 'Authorization';
    }
    if (typeof body.secret === 'string' && body.secret.trim()) {
      hook.encryptedSecret = encryptSecret(body.secret.trim());
    }
    if (typeof body.emailOrUser === 'string') hook.emailOrUser = body.emailOrUser.trim().slice(0, 160);
    if (typeof body.projectKey === 'string') hook.projectKey = body.projectKey.trim().slice(0, 80);
    if (typeof body.organization === 'string') hook.organization = body.organization.trim().slice(0, 120);
    if (typeof body.issueType === 'string' && body.issueType.trim()) hook.issueType = body.issueType.trim().slice(0, 60);
    if (typeof body.workItemType === 'string' && body.workItemType.trim()) {
      hook.workItemType = body.workItemType.trim().slice(0, 60);
    }
    if (typeof body.enabled === 'boolean') hook.enabled = body.enabled;

    await user.save();
    return res.json({ webhook: serializeWebhookConfig(hook) });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to update webhook.' });
  }
});

router.delete('/:webhookId', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.webhookId)) {
    return res.status(400).json({ error: 'Invalid integration ID.' });
  }
  try {
    const user = await User.findById(req.user.id);
    const hook = user?.integrations?.webhooks?.id(req.params.webhookId);
    if (!hook) return res.status(404).json({ error: 'Integration not found.' });
    hook.deleteOne();
    await user.save();
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete integration.' });
  }
});

router.post('/:webhookId/test', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.webhookId)) {
    return res.status(400).json({ error: 'Invalid integration ID.' });
  }
  try {
    const user = await User.findById(req.user.id).select('+integrations.webhooks.encryptedSecret');
    const hook = user?.integrations?.webhooks?.id(req.params.webhookId);
    if (!hook) return res.status(404).json({ error: 'Integration not found.' });

    const result = await testWebhookConnection(hook);
    hook.lastTestedAt = new Date();
    hook.lastTestOk = result.ok;
    hook.lastTestMessage = result.message;
    await user.save();

    return res.json({
      result,
      webhook: serializeWebhookConfig(hook),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Webhook test failed.' });
  }
});

export default router;
