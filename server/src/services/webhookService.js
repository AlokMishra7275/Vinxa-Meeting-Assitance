import crypto from 'node:crypto';
import net from 'node:net';
import { env } from '../config/env.js';
import { decryptSecret } from '../utils/cryptoSecrets.js';

const WEBHOOK_TIMEOUT_MS = 10000;

function isPrivateOrRestrictedHost(rawHostname, { allowPrivateHosts = false } = {}) {
  const host = String(rawHostname || '')
    .trim()
    .replace(/^\[|\]$/g, '')
    .toLowerCase();

  if (!host) return true;

  // Always block cloud instance metadata services in every environment
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  if (allowPrivateHosts) return false;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::'
  ) {
    return true;
  }

  const ipType = net.isIP(host);
  if (ipType === 4) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  if (ipType === 6) {
    const normalized = host.split('%')[0];
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd')
    ) {
      return true;
    }
    if (normalized.startsWith('::ffff:')) {
      return isPrivateOrRestrictedHost(normalized.slice(7), { allowPrivateHosts });
    }
  }

  return false;
}

export function maskSecretUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return String(rawUrl || '').slice(0, 80);
  }
}

export function validateWebhookUrl(rawUrl, { allowPrivateHosts = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid webhook URL format.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Webhook URL must use http or https.');
  }
  if (isPrivateOrRestrictedHost(parsed.hostname, { allowPrivateHosts })) {
    throw new Error('Webhook URL cannot target local, private, or cloud metadata addresses.');
  }
  return parsed.toString();
}

export function buildIntegrationHeaders(integration) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'Vinxa-Webhook-Dispatcher/1.0',
  };

  const secret = integration?.encryptedSecret
    ? decryptSecret(integration.encryptedSecret)
    : '';
  const scheme = integration?.authScheme || 'none';
  const headerName = String(integration?.authHeaderName || 'Authorization').trim() || 'Authorization';

  if (scheme === 'bearer' && secret) {
    headers[headerName] = `Bearer ${secret}`;
  } else if (scheme === 'api_key' && secret) {
    headers[headerName] = secret;
  } else if (scheme === 'basic' && secret) {
    const user = String(integration?.emailOrUser || '').trim();
    const encoded = Buffer.from(`${user}:${secret}`).toString('base64');
    headers[headerName] = `Basic ${encoded}`;
  }

  return headers;
}

function buildJiraPayload(integration, actionItem, meeting) {
  const projectKey = String(integration.projectKey || '').trim();
  if (!projectKey) {
    throw new Error('Jira integration requires a Project Key (e.g. ENG).');
  }
  const summary = String(actionItem.task || 'Meeting Action Item').slice(0, 250);
  const descLines = [
    actionItem.description ? actionItem.description : null,
    `Meeting: ${meeting.title || 'Untitled Meeting'}`,
    `Assignee: ${actionItem.assignee || 'Unassigned'}`,
    `Deadline: ${actionItem.deadline || 'Unspecified'}`,
    `Priority: ${actionItem.priority || 'medium'}`,
    actionItem.sourceTimestamp ? `Timestamp: ${actionItem.sourceTimestamp}` : null,
  ].filter(Boolean);

  return {
    fields: {
      project: { key: projectKey },
      summary,
      issuetype: { name: integration.issueType || 'Task' },
      description: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: descLines.join('\n') }],
          },
        ],
      },
    },
  };
}

function buildAzureDevOpsPatchPayload(actionItem, meeting) {
  const descHtml = [
    actionItem.description ? `<p>${actionItem.description}</p>` : '',
    `<p><strong>Meeting:</strong> ${meeting.title || 'Untitled Meeting'}</p>`,
    `<p><strong>Assignee:</strong> ${actionItem.assignee || 'Unassigned'}</p>`,
    `<p><strong>Deadline:</strong> ${actionItem.deadline || 'Unspecified'}</p>`,
    `<p><strong>Priority:</strong> ${actionItem.priority || 'medium'}</p>`,
    actionItem.sourceTimestamp
      ? `<p><strong>Source Timestamp:</strong> ${actionItem.sourceTimestamp}</p>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const ops = [
    { op: 'add', path: '/fields/System.Title', value: String(actionItem.task || 'Action Item').slice(0, 250) },
    { op: 'add', path: '/fields/System.Description', value: descHtml },
  ];

  const prioMap = { high: 1, medium: 2, low: 3 };
  if (prioMap[actionItem.priority]) {
    ops.push({ op: 'add', path: '/fields/Microsoft.VSTS.Common.Priority', value: prioMap[actionItem.priority] });
  }
  return ops;
}

export function buildWebhookRequest({ integration, actionItem, meeting, idempotencyKey }) {
  const url = validateWebhookUrl(integration.url, {
    allowPrivateHosts: env.nodeEnv !== 'production',
  });
  const headers = buildIntegrationHeaders(integration);
  headers['X-Vinxa-Idempotency-Key'] = idempotencyKey;

  if (integration.type === 'jira') {
    return {
      url,
      method: 'POST',
      headers,
      body: JSON.stringify(buildJiraPayload(integration, actionItem, meeting)),
    };
  }

  if (integration.type === 'azure_devops') {
    headers['Content-Type'] = 'application/json-patch+json';
    return {
      url,
      method: 'POST',
      headers,
      body: JSON.stringify(buildAzureDevOpsPatchPayload(actionItem, meeting)),
    };
  }

  // Generic webhook payload
  return {
    url,
    method: 'POST',
    headers,
    body: JSON.stringify({
      event: 'action_item.approved',
      idempotencyKey,
      source: 'vinxa',
      meeting: {
        id: String(meeting._id || ''),
        title: meeting.title || 'Untitled Meeting',
        startedAt: meeting.startedAt || null,
      },
      actionItem: {
        id: String(actionItem._id || ''),
        title: actionItem.task,
        description: actionItem.description || '',
        assignee: actionItem.assignee || 'Unassigned',
        deadline: actionItem.deadline || 'Unspecified',
        priority: actionItem.priority || 'medium',
        status: actionItem.status || 'pending',
        sourceTimestamp: actionItem.sourceTimestamp || null,
      },
    }),
  };
}

export async function dispatchActionItemWebhook({ integration, actionItem, meeting, idempotencyKey }) {
  const key =
    idempotencyKey ||
    crypto
      .createHash('sha256')
      .update(`${meeting._id}:${actionItem._id}:${integration._id}`)
      .digest('hex')
      .slice(0, 24);

  const reqSpec = buildWebhookRequest({ integration, actionItem, meeting, idempotencyKey: key });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

  try {
    const res = await fetch(reqSpec.url, {
      method: reqSpec.method,
      headers: reqSpec.headers,
      body: reqSpec.body,
      redirect: 'error',
      signal: controller.signal,
    });
    const rawText = await res.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const detail =
        parsed?.errorMessages?.join?.('; ') ||
        parsed?.message ||
        parsed?.error ||
        rawText.slice(0, 200) ||
        res.statusText;
      return {
        ok: false,
        idempotencyKey: key,
        statusCode: res.status,
        errorMessage: `HTTP ${res.status}: ${detail}`,
        externalId: null,
        externalUrl: null,
      };
    }

    const externalId = parsed?.key || parsed?.id || parsed?.externalId || null;
    const externalUrl = parsed?.self || parsed?.url || parsed?._links?.html?.href || null;

    return {
      ok: true,
      idempotencyKey: key,
      statusCode: res.status,
      externalId: externalId ? String(externalId) : null,
      externalUrl: externalUrl ? String(externalUrl) : null,
      errorMessage: '',
    };
  } catch (err) {
    return {
      ok: false,
      idempotencyKey: key,
      statusCode: 0,
      errorMessage: err?.name === 'AbortError' ? 'Webhook request timed out.' : err?.message || 'Webhook delivery failed.',
      externalId: null,
      externalUrl: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testWebhookConnection(integration) {
  const url = validateWebhookUrl(integration.url, {
    allowPrivateHosts: env.nodeEnv !== 'production',
  });
  const headers = buildIntegrationHeaders(integration);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: integration.type === 'generic' ? 'POST' : 'GET',
      headers,
      redirect: 'error',
      body:
        integration.type === 'generic'
          ? JSON.stringify({ event: 'vinxa.webhook.test', timestamp: new Date().toISOString() })
          : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text();
      return {
        ok: false,
        statusCode: res.status,
        message: `Endpoint responded with HTTP ${res.status}: ${text.slice(0, 140)}`,
      };
    }
    return { ok: true, statusCode: res.status, message: `Connection verified (HTTP ${res.status}).` };
  } catch (err) {
    return {
      ok: false,
      statusCode: 0,
      message: err?.name === 'AbortError' ? 'Connection test timed out.' : err?.message || 'Connection test failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}
