import { NextRequest, NextResponse } from 'next/server';

const BOT_CORE = process.env.BOT_CORE_INTERNAL_URL ?? 'http://bot-core:8000';
const TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? 'change-me-strong-random-token-32chars';

export async function POST(req: NextRequest) {
  const incoming = await req.formData();
  const file = incoming.get('file');
  if (!file) {
    return NextResponse.json({ detail: 'Chưa chọn file Form (.xlsx / .csv)' }, { status: 400 });
  }
  const out = new FormData();
  out.append('file', file);

  const res = await fetch(`${BOT_CORE}/feedback-loop/upload-form`, {
    method: 'POST',
    headers: { 'X-Service-Token': TOKEN },
    body: out,
  });
  return NextResponse.json(await res.json(), { status: res.status });
}
