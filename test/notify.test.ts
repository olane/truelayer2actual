import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isDuplicateNotification, notify } from '../src/notify.js';

describe('isDuplicateNotification', () => {
  const now = Date.parse('2026-06-15T12:00:00Z');

  it('suppresses the same reason within the 24h window', () => {
    const recent = new Date(now - 60 * 60 * 1000).toISOString();
    assert.equal(isDuplicateNotification(recent, 'consent_expiring', 'consent_expiring', now), true);
  });

  it('does not suppress a different reason inside the window', () => {
    const recent = new Date(now - 60 * 60 * 1000).toISOString();
    assert.equal(isDuplicateNotification(recent, 'consent_expiring', 'consent_expired', now), false);
  });

  it('does not suppress once the window has passed', () => {
    const old = new Date(now - 25 * 60 * 60 * 1000).toISOString();
    assert.equal(isDuplicateNotification(old, 'consent_expiring', 'consent_expiring', now), false);
  });

  it('does not suppress when there is no previous notification', () => {
    assert.equal(isDuplicateNotification(undefined, undefined, 'consent_expiring', now), false);
  });

  it('does not suppress an unparseable timestamp', () => {
    assert.equal(isDuplicateNotification('not-a-date', 'consent_expiring', 'consent_expiring', now), false);
  });
});

describe('notify', () => {
  it('reports handled when no backend is configured', async () => {
    const prevNtfy = process.env.NTFY_URL;
    const prevHa = process.env.HA_WEBHOOK_URL;
    delete process.env.NTFY_URL;
    delete process.env.HA_WEBHOOK_URL;
    try {
      assert.equal(await notify({ title: 't', message: 'm' }), true);
    } finally {
      if (prevNtfy !== undefined) process.env.NTFY_URL = prevNtfy;
      if (prevHa !== undefined) process.env.HA_WEBHOOK_URL = prevHa;
    }
  });

  it('sends ntfy metadata as headers and the message as the body', async () => {
    const captured: { headers: Record<string, string | string[] | undefined>; body: string }[] =
      [];
    const server = createServer((req, res) => {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => (body += chunk));
      req.on('end', () => {
        captured.push({ headers: req.headers, body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    const prevNtfy = process.env.NTFY_URL;
    const prevHa = process.env.HA_WEBHOOK_URL;
    delete process.env.HA_WEBHOOK_URL;
    process.env.NTFY_URL = `http://127.0.0.1:${port}/mytopic`;
    try {
      const message = 'Reconnect Nationwide within 13 days to avoid a sync outage.';
      assert.equal(
        await notify({
          title: 'TrueLayer consent expiring for Nationwide',
          message,
          priority: 'default',
          url: 'https://truelayer.example.com/',
        }),
        true
      );
      assert.equal(captured[0].body, message);
      assert.equal(captured[0].headers.title, 'TrueLayer consent expiring for Nationwide');
      assert.equal(captured[0].headers.priority, 'default');
      assert.equal(captured[0].headers.click, 'https://truelayer.example.com/');

      await notify({ title: 'TrueLayer consent expiring for Crédit Agricole', message: 'm' });
      assert.equal(
        captured[1].headers.title,
        `=?UTF-8?B?${Buffer.from('TrueLayer consent expiring for Crédit Agricole').toString('base64')}?=`
      );
    } finally {
      if (prevNtfy !== undefined) process.env.NTFY_URL = prevNtfy;
      else delete process.env.NTFY_URL;
      if (prevHa !== undefined) process.env.HA_WEBHOOK_URL = prevHa;
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
