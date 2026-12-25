import { NextRequest, NextResponse } from 'next/server';

const BOT_CORE = process.env.BOT_CORE_INTERNAL_URL ?? 'http://bot-core:8000';
const FB_CONNECTOR = process.env.FB_CONNECTOR_INTERNAL_URL ?? 'http://fb-connector:8001';
const ZALO_CONNECTOR = process.env.ZALO_CONNECTOR_INTERNAL_URL ?? 'http://zalo-connector:8002';
const TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? 'change-me-strong-random-token-32chars';

const headers = {
  'Content-Type': 'application/json',
  'X-Service-Token': TOKEN,
};

export async function GET() {
  const [health, caps, responses, tickets, feedback] = await Promise.all([
    fetch(`${BOT_CORE}/health`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ status: 'unreachable' })),
    fetch(`${BOT_CORE}/capabilities`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
    fetch(`${BOT_CORE}/ai-responses`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => []),
    fetch(`${BOT_CORE}/tickets`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => []),
    fetch(`${BOT_CORE}/feedback/stats`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
  ]);
  return NextResponse.json({ health, caps, responses, tickets, feedback });
}

export async function POST(req: NextRequest) {
  const body = await req.json();

  if (body.action === 'unlock') {
    const res = await fetch(`${BOT_CORE}/conversations/unlock`, { method: 'POST', headers });
    return NextResponse.json(await res.json(), { status: res.status });
  }

  if (body.action === 'resolve_ticket' && body.ticket_id) {
    const res = await fetch(`${BOT_CORE}/tickets/${encodeURIComponent(body.ticket_id)}/resolve`, {
      method: 'POST',
      headers,
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }

  const platform = body.platform === 'facebook' ? 'facebook' : 'zalo';
  const targetUrl = platform === 'facebook' ? `${FB_CONNECTOR}/mock/inbound` : `${ZALO_CONNECTOR}/mock/inbound`;
  const defaultGroup = platform === 'facebook' ? 'fb-group-photoshop-k125' : 'zalo-group-autocad-apa';

  const res = await fetch(targetUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      conversation_id: body.conversation_id || defaultGroup,
      conversation_type: 'group',
      sender_id: body.sender_id || 'hv-web-tester',
      sender_name: 'Hoc Vien Test Web',
      message_id: `web-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
      content: String(body.content ?? ''),
    }),
  });
  const data = await res.json();
  return NextResponse.json(data, { status: res.status });
}
