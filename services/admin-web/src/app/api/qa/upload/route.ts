import { NextRequest, NextResponse } from 'next/server';

const BOT_CORE = process.env.BOT_CORE_INTERNAL_URL ?? 'http://bot-core:8000';
const TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? 'change-me-strong-random-token-32chars';

export async function GET() {
  const res = await fetch(`${BOT_CORE}/kb/qa/template-excel`, {
    headers: { 'X-Service-Token': TOKEN },
    cache: 'no-store',
  });
  if (!res.ok) {
    return NextResponse.json({ error: 'Không tạo được file mẫu' }, { status: res.status });
  }
  const buf = await res.arrayBuffer();
  return new NextResponse(buf, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="Mau_Import_QA_APA.xlsx"',
    },
  });
}

export async function POST(req: NextRequest) {
  const formData = await req.formData();
  const res = await fetch(`${BOT_CORE}/kb/qa/upload-excel`, {
    method: 'POST',
    headers: { 'X-Service-Token': TOKEN },
    body: formData,
  });
  const data = await res.json();
  return NextResponse.json(data, { status: res.status });
}
