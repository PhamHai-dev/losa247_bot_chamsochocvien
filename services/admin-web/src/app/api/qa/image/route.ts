import { NextRequest, NextResponse } from 'next/server';

const BOT_CORE = process.env.BOT_CORE_INTERNAL_URL ?? 'http://bot-core:8000';
const TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? 'change-me-strong-random-token-32chars';

export async function POST(req: NextRequest) {
  const incoming = await req.formData();
  const docId = String(incoming.get('document_id') ?? '');
  if (!docId) {
    return NextResponse.json({ detail: 'Thiếu document_id' }, { status: 400 });
  }
  const out = new FormData();
  const file = incoming.get('file');
  const imageUrl = incoming.get('image_url');
  if (file) out.append('file', file);
  if (imageUrl) out.append('image_url', String(imageUrl));

  const res = await fetch(`${BOT_CORE}/kb/qa/${encodeURIComponent(docId)}/image`, {
    method: 'POST',
    headers: { 'X-Service-Token': TOKEN },
    body: out,
  });
  return NextResponse.json(await res.json(), { status: res.status });
}

export async function DELETE(req: NextRequest) {
  const docId = req.nextUrl.searchParams.get('id');
  const filename = req.nextUrl.searchParams.get('filename');
  if (!docId || !filename) {
    return NextResponse.json({ detail: 'Thiếu id hoặc filename' }, { status: 400 });
  }
  const res = await fetch(
    `${BOT_CORE}/kb/qa/${encodeURIComponent(docId)}/image/${encodeURIComponent(filename)}`,
    { method: 'DELETE', headers: { 'X-Service-Token': TOKEN } }
  );
  return NextResponse.json(await res.json(), { status: res.status });
}
