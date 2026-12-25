import { NextRequest, NextResponse } from 'next/server';

const BOT_CORE = process.env.BOT_CORE_INTERNAL_URL ?? 'http://bot-core:8000';
const TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? 'change-me-strong-random-token-32chars';

const headers = {
  'Content-Type': 'application/json',
  'X-Service-Token': TOKEN,
};

export async function GET() {
  const [qaRes, thRes] = await Promise.all([
    fetch(`${BOT_CORE}/kb/qa`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => []),
    fetch(`${BOT_CORE}/config/threshold`, { headers, cache: 'no-store' }).then((r) => r.json()).catch(() => ({ threshold: 80 })),
  ]);
  return NextResponse.json({ items: qaRes, threshold: thRes.threshold ?? 80 });
}

export async function POST(req: NextRequest) {
  const body = await req.json();

  if (body.action === 'set_threshold') {
    const res = await fetch(`${BOT_CORE}/config/threshold`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ threshold: Number(body.threshold) }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }

  if (body.action === 'bulk') {
    const res = await fetch(`${BOT_CORE}/kb/qa/bulk`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        course_id: body.course_id || 'course-general',
        items: body.items || [],
        raw_text: body.raw_text || null,
      }),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  }

  const res = await fetch(`${BOT_CORE}/kb/qa`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      course_id: body.course_id || 'course-general',
      topic: body.topic || 'Chung',
      question: body.question,
      answer: body.answer,
      image_urls: Array.isArray(body.image_urls) ? body.image_urls : [],
    }),
  });
  return NextResponse.json(await res.json(), { status: res.status });
}

export async function PUT(req: NextRequest) {
  const body = await req.json();
  const docId = String(body.document_id ?? '');
  if (!docId) {
    return NextResponse.json({ error: 'Missing document_id' }, { status: 400 });
  }
  const res = await fetch(`${BOT_CORE}/kb/qa/${encodeURIComponent(docId)}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      course_id: body.course_id,
      topic: body.topic,
      question: body.question,
      answer: body.answer,
    }),
  });
  return NextResponse.json(await res.json(), { status: res.status });
}

export async function DELETE(req: NextRequest) {
  const docId = req.nextUrl.searchParams.get('id');
  if (!docId) {
    return NextResponse.json({ error: 'Missing id' }, { status: 400 });
  }
  const res = await fetch(`${BOT_CORE}/kb/qa/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
    headers,
  });
  return NextResponse.json(await res.json(), { status: res.status });
}
