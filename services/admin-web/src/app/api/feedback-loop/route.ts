import { NextRequest, NextResponse } from 'next/server';

const BOT_CORE = process.env.BOT_CORE_INTERNAL_URL ?? 'http://bot-core:8000';
const TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? 'change-me-strong-random-token-32chars';

const headers = {
  'Content-Type': 'application/json',
  'X-Service-Token': TOKEN,
};

export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get('template') === 'excel') {
    const res = await fetch(`${BOT_CORE}/feedback-loop/template-excel`, {
      headers: { 'X-Service-Token': TOKEN },
      cache: 'no-store',
    });
    const buf = await res.arrayBuffer();
    return new NextResponse(buf, {
      status: res.status,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Mau_Form_Feedback_Hoc_Vien.xlsx"',
      },
    });
  }

  if (req.nextUrl.searchParams.get('export') === 'excel') {
    const res = await fetch(`${BOT_CORE}/feedback-loop/export-excel`, {
      headers: { 'X-Service-Token': TOKEN },
      cache: 'no-store',
    });
    const buf = await res.arrayBuffer();
    return new NextResponse(buf, {
      status: res.status,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Bao_Cao_Tong_Hop_Feedback_APA.xlsx"',
      },
    });
  }

  const data = await fetch(`${BOT_CORE}/feedback-loop`, { headers, cache: 'no-store' })
    .then((r) => r.json())
    .catch(() => ({
      stats: {
        total: 0,
        from_form: 0,
        from_chat: 0,
        rated_count: 0,
        avg_rating: null,
        positive: 0,
        neutral: 0,
        negative: 0,
        pending_teacher: 0,
        teacher_fixed_qa: 0,
        escalated_to_ai: 0,
        by_category: [],
        by_class: [],
      },
      items: [],
    }));
  return NextResponse.json(data);
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const action = String(body.action ?? 'create');

  if (action === 'teacher_review' && body.feedback_id) {
    const res = await fetch(
      `${BOT_CORE}/feedback-loop/${encodeURIComponent(String(body.feedback_id))}/teacher-review`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          outcome: body.outcome,
          teacher_name: body.teacher_name || 'Giảng viên',
          teacher_note: body.teacher_note || '',
          updated_question: body.updated_question || null,
          updated_answer: body.updated_answer || null,
        }),
      }
    );
    return NextResponse.json(await res.json(), { status: res.status });
  }

  if (action === 'delete' && body.feedback_id) {
    const res = await fetch(
      `${BOT_CORE}/feedback-loop/${encodeURIComponent(String(body.feedback_id))}`,
      { method: 'DELETE', headers }
    );
    return NextResponse.json(await res.json(), { status: res.status });
  }

  const res = await fetch(`${BOT_CORE}/feedback-loop`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      source: 'manual',
      platform: body.platform || 'zalo',
      group_name: body.group_name || '',
      student_id: body.student_id || '',
      student_name: body.student_name || '',
      student_question: body.student_question || '',
      bot_answer: body.bot_answer || '',
      matched_qa_id: body.matched_qa_id || null,
      student_feedback: body.student_feedback || '',
      rating: body.rating ? Number(body.rating) : null,
    }),
  });
  return NextResponse.json(await res.json(), { status: res.status });
}
