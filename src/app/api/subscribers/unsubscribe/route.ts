import { NextResponse } from 'next/server';
import {
  getSubscribersServerAsync,
  addSubscriberServerAsync,
} from '@/lib/subscriber-service';
import { applyDynamoCredsHeader } from '@/lib/dynamodb';

export const dynamic = 'force-dynamic';

async function markUnsubscribed(emailParam: string | null) {
  if (!emailParam) return false;
  const cleanEmail = decodeURIComponent(emailParam).trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) return false;

  const subs = await getSubscribersServerAsync();
  const existing = subs.find((s) => s.email.toLowerCase() === cleanEmail);
  if (existing) {
    await addSubscriberServerAsync({
      ...existing,
      status: 'unsubscribed',
    });
  }
  return true;
}

// RFC 8058 One-Click Unsubscribe (Gmail / Yahoo / Outlook automated POST)
export async function POST(request: Request) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { searchParams } = new URL(request.url);
    const email = searchParams.get('e');
    await markUnsubscribed(email);
    return NextResponse.json({ success: true, message: 'Unsubscribed successfully' });
  } catch {
    return NextResponse.json({ success: false }, { status: 500 });
  }
}

// Human-friendly link click unsubscribe
export async function GET(request: Request) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { searchParams } = new URL(request.url);
    const email = searchParams.get('e');
    await markUnsubscribed(email);
  } catch {}

  const html = `<!DOCTYPE html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>Unsubscribed | The Mind Upgrade</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #fafaf7; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
        .card { max-width: 460px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 32px; text-align: center; box-shadow: 0 8px 24px rgba(15,23,42,0.06); }
        h1 { font-size: 20px; margin: 0 0 10px 0; color: #0f172a; }
        p { font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 20px 0; }
        a { display: inline-block; padding: 10px 20px; background: #0e1724; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; border-radius: 8px; }
      </style>
    </head>
    <body>
      <div class="card">
        <h1>You have been unsubscribed</h1>
        <p>Your email address has been removed from The Mind Upgrade newsletter notifications. You will no longer receive article emails from us.</p>
        <a href="https://themindupgrade.in">Return to The Mind Upgrade</a>
      </div>
    </body>
  </html>`;

  return new NextResponse(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
