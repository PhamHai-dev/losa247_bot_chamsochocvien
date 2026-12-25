import { NextRequest, NextResponse } from 'next/server';

const BOT_CORE = process.env.BOT_CORE_INTERNAL_URL ?? 'http://bot-core:8000';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename } = await context.params;
  const res = await fetch(`${BOT_CORE}/kb/media/${encodeURIComponent(filename)}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    return new NextResponse('Not found', { status: 404 });
  }
  const buf = await res.arrayBuffer();
  const contentType = res.headers.get('content-type') || 'image/png';
  return new NextResponse(buf, {
    status: 200,
    headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=3600' },
  });
}
