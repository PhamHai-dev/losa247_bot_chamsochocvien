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
  const [zaloHealth, fbHealth, zaloQr, zaloGroups, fbGroups, configured, staffData] = await Promise.all([
    fetch(`${ZALO_CONNECTOR}/health`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ status: 'unreachable' })),
    fetch(`${FB_CONNECTOR}/health`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ status: 'unreachable' })),
    fetch(`${ZALO_CONNECTOR}/auth/qr/status`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => ({ qr: { status: 'idle' } })),
    fetch(`${ZALO_CONNECTOR}/groups`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => ({ live: false, groups: [] })),
    fetch(`${FB_CONNECTOR}/groups`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => ({ live: false, groups: [] })),
    fetch(`${BOT_CORE}/channels/groups`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => ({ internal_groups: {}, dm_enabled: { zalo: true, facebook: true }, groups: [] })),
    fetch(`${BOT_CORE}/channels/staff`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => ({ staff: [], recent_senders: [] })),
  ]);

  return NextResponse.json({
    zalo: { health: zaloHealth, qr: zaloQr.qr, live_groups: zaloGroups.groups ?? [], live_groups_error: zaloGroups.error ?? null },
    facebook: { health: fbHealth, live_groups: fbGroups.groups ?? [], live_groups_error: fbGroups.error ?? null },
    configured,
    staff: staffData.staff ?? [],
    recent_senders: staffData.recent_senders ?? [],
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const action = String(body.action ?? '');

  if (action === 'zalo_qr_start') {
    const res = await fetch(`${ZALO_CONNECTOR}/auth/qr/start`, { method: 'POST', headers });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'zalo_cookie_login') {
    const res = await fetch(`${ZALO_CONNECTOR}/auth/cookie`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ cookie: body.cookie, imei: body.imei, userAgent: body.userAgent }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'zalo_logout') {
    const res = await fetch(`${ZALO_CONNECTOR}/auth/logout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ delete_session: Boolean(body.delete_session) }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'fb_cookie_login') {
    const res = await fetch(`${FB_CONNECTOR}/auth/cookies`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        cookies_json: body.cookies_json,
        proxy_url: body.proxy_url || null,
        user_agent: body.user_agent || null,
      }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'fb_logout') {
    const res = await fetch(`${FB_CONNECTOR}/auth/logout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ delete_cookies: Boolean(body.delete_cookies) }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'upsert_group') {
    const res = await fetch(`${BOT_CORE}/channels/groups/upsert`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        platform: body.platform,
        external_group_id: body.external_group_id,
        display_name: body.display_name,
        course_id: body.course_id || 'course-general',
        enabled: Boolean(body.enabled),
        approved: true,
      }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'set_internal_group') {
    const res = await fetch(`${BOT_CORE}/channels/internal-group`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        platform: body.platform,
        external_group_id: body.external_group_id,
        display_name: body.display_name || '[NỘI BỘ] Đội ngũ CTV & GV APA',
      }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'set_dm_config') {
    const res = await fetch(`${BOT_CORE}/channels/dm-config`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        platform: body.platform,
        enabled: Boolean(body.enabled),
      }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'save_staff') {
    const res = await fetch(`${BOT_CORE}/channels/staff`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        staff_id: body.staff_id || null,
        platform: body.platform,
        external_user_id: body.external_user_id,
        name: body.name,
        role: body.role || 'Giảng viên',
      }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }
  if (action === 'delete_staff') {
    const res = await fetch(`${BOT_CORE}/channels/staff/${encodeURIComponent(String(body.staff_id ?? ''))}`, {
      method: 'DELETE',
      headers,
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }

  return NextResponse.json({ detail: 'Unknown action' }, { status: 400 });
}
