import { NextRequest, NextResponse } from 'next/server';

const BOT_CORE = process.env.BOT_CORE_INTERNAL_URL ?? 'http://bot-core:8000';
const FB_CONNECTOR = process.env.FB_CONNECTOR_INTERNAL_URL ?? 'http://fb-connector:8001';
const ZALO_CONNECTOR = process.env.ZALO_CONNECTOR_INTERNAL_URL ?? 'http://zalo-connector:8002';
const TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? 'change-me-strong-random-token-32chars';

const headers = {
  'Content-Type': 'application/json',
  'X-Service-Token': TOKEN,
};

export async function GET(req: NextRequest) {
  const platform = req.nextUrl.searchParams.get('platform') === 'facebook' ? 'facebook' : 'zalo';
  const conversationId = req.nextUrl.searchParams.get('conversation_id') ?? 'zalo-group-autocad-apa';
  const internalGroupId = platform === 'facebook' ? 'fb-group-internal-ctv' : 'zalo-group-internal-ctv';

  const [msgsRes, internalRes, aiRes] = await Promise.all([
    fetch(
      `${BOT_CORE}/chat/messages?platform=${encodeURIComponent(platform)}&conversation_id=${encodeURIComponent(conversationId)}`,
      { headers, cache: 'no-store' }
    ).then((r) => r.json()).catch(() => []),
    fetch(
      `${BOT_CORE}/chat/messages?platform=${encodeURIComponent(platform)}&conversation_id=${encodeURIComponent(internalGroupId)}`,
      { headers, cache: 'no-store' }
    ).then((r) => r.json()).catch(() => []),
    fetch(`${BOT_CORE}/ai-responses`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => []),
  ]);

  return NextResponse.json({
    messages: Array.isArray(msgsRes) ? msgsRes : [],
    internal_count: Array.isArray(internalRes) ? internalRes.length : 0,
    latest_ai: Array.isArray(aiRes) && aiRes.length > 0 ? aiRes[0] : null,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const platform = body.platform === 'facebook' ? 'facebook' : 'zalo';
  const targetUrl = platform === 'facebook' ? `${FB_CONNECTOR}/mock/inbound` : `${ZALO_CONNECTOR}/mock/inbound`;

  const res = await fetch(targetUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      conversation_id: body.conversation_id,
      conversation_type: 'group',
      sender_id: body.sender_id || 'hv-minh-anh',
      sender_name: body.sender_name || 'Minh Anh',
      message_id: `sim-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
      content: String(body.content ?? ''),
    }),
  });
  const data = await res.json().catch(() => ({}));
  return NextResponse.json(data, { status: res.status });
}

export async function DELETE(req: NextRequest) {
  const platform = req.nextUrl.searchParams.get('platform') === 'facebook' ? 'facebook' : 'zalo';
  const conversationId = req.nextUrl.searchParams.get('conversation_id') ?? 'zalo-group-autocad-apa';

  const res = await fetch(
    `${BOT_CORE}/chat/messages?platform=${encodeURIComponent(platform)}&conversation_id=${encodeURIComponent(conversationId)}`,
    { method: 'DELETE', headers }
  );
  const data = await res.json().catch(() => ({}));
  return NextResponse.json(data, { status: res.status });
}
