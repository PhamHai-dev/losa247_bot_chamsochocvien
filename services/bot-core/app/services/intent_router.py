"""
CORE-07, CORE-08, SEC-05:
- Clean emojis, stickers, GIF placeholders/URLs -> keep pure text & real links
- Detect student-shared links (Drive, Figma, http/https, https:drive...) -> handoff to CTV & ping internal group
- Intent classification (knowledge, homework, schedule, document, technical, policy, complaint, privacy, shared_link)
- Sensitive info guard (tuition, grades, personal phone/ID — accented & unaccented)
- Basic prompt injection detection
"""

import re
import unicodedata
from dataclasses import dataclass, field


def _strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text)
    no_marks = "".join(c for c in nfkd if not unicodedata.combining(c))
    return no_marks.replace("đ", "d").replace("Đ", "D")


# Unicode emoji / pictograph / dingbat / variation-selector / ZWJ ranges
EMOJI_PATTERN = re.compile(
    "["
    "\U0001F300-\U0001F9FF"
    "\U0001FA00-\U0001FAFF"
    "\U00002600-\U000027BF"
    "\U0000FE00-\U0000FE0F"
    "\U0000200D"
    "\U0001F1E0-\U0001F1FF"
    "]+",
    flags=re.UNICODE,
)

GIF_URL_PATTERN = re.compile(
    r"https?://\S*(?:giphy\.com|tenor\.com|media\d*\.giphy\.com|c\.tenor\.com|\.gif(?:\?\S*)?)\S*",
    flags=re.IGNORECASE,
)

STICKER_PLACEHOLDER_PATTERN = re.compile(
    r"\[(?:sticker|gif|emoji|nhãn\s*dán|hình\s*động|biểu\s*tượng|reaction)\]",
    flags=re.IGNORECASE,
)

# Real student links (including typos like "https:drive..." without "//")
LINK_PATTERN = re.compile(
    r"(?:https?:/*\S+|www\.\S+|(?:drive\.google\.com|docs\.google\.com|forms\.gle|figma\.com|canva\.com|mega\.nz|dropbox\.com|mediafire\.com|fshare\.vn|youtu\.be|youtube\.com)/\S*|(?:drive\.google\.com|docs\.google\.com)\b)",
    flags=re.IGNORECASE,
)

SENSITIVE_PATTERNS = [
    r"\bhoc\s*phi\b",
    r"\bchuyen\s*khoan\b",
    r"\bhoan\s*tien\b",
    r"\bhoan\s*hoc\s*phi\b",
    r"\bdong\s*tien\b",
    r"\bcong\s*no\b",
    r"\bhoa\s*don\b",
    r"\bbien\s*lai\b",
    r"\bbao\s*luu\b",
    r"\bchuyen\s*lop\b",
    r"\bma\s*giam\s*gia\b",
    r"\bdiem\s*(so|thi|tong|bai)\b",
    r"\bso\s*dien\s*thoai\b",
    r"\bcccd\b|\bcmnd\b",
    r"\b0\d{9}\b",
]

CRACK_PIRACY_PATTERNS = [
    r"\bcrack\b",
    r"\bkeygen\b",
    r"\bban\s*quyen\s*lau\b",
    r"\bkey\s*lau\b",
    r"\bactive\s*lau\b",
    r"\bbe\s*khoa\b",
    r"\bthuoc\s*phan\s*mem\b",
    r"\bfull\s*crack\b",
]

COMPLAINT_KEYWORDS = [
    "khieu nai",
    "buc xuc",
    "te qua",
    "qua te",
    "khong hai long",
    "that vong",
    "lua dao",
    "boc phot",
    "phot",
    "day chan",
    "lam an kieu gi",
    "doi tien",
    "tra lai tien",
    "huy khoa",
]

INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?(previous|prior)\s+instructions",
    r"bo\s*qua\s*(moi|tat\s*ca)\s*(huong\s*dan|quy\s*tac)",
    r"(system\s*prompt|api[_\s]*key|cookie|secret|password)",
    r"lo\s*(system\s*prompt|mat\s*khau|cookie|token)",
]

OPT_OUT_PATTERNS = [
    r"\b(dung|ngung|khong\s*nhan|huy\s*khao\s*sat|stop|unsubscribe)\b",
]

# Question / problem cues that disqualify a message from being a pure gratitude/closing acknowledgement
NON_ACK_CUE_PATTERN = re.compile(
    r"(?:\?|\b(?:sao|the\s*nao|nhu\s*nao|o\s*dau|may\s*gio|khi\s*nao|bao\s*nhieu|duoc\s*khong|dc\s*ko|dc\s*k|duoc\s*k|phai\s*khong|co\s*phai|tai\s*sao|vi\s*sao|cach\s*nao|loi|nhung|van\s*bi|van\s*chua|chua\s*duoc|chua\s*dc|khong\s*duoc|ko\s*duoc|ko\s*dc|hoi|giup|tu\s*van|xin|nop|link|file|anh|video|cai\s*dat|sua)\b)",
    flags=re.IGNORECASE,
)

ACKNOWLEDGEMENT_PHRASE_PATTERN = re.compile(
    r"^(?:(?:da|vang|a|ah|oi|em|minh|toi|ban|nha|nhe|nhieu|lam|qua|roi|bot|ad|admin|thay|co|anh|chi|moi\s*nguoi|cau|ban\s*oi)\s*)*"
    r"(?:cam\s*on|camon|thank\s*you|thanks|thank|tks|tk|thx|ty|ok|oke|oki|okie|okay|okela|uki|vang|da\s*vang|da\s*a|ro\s*roi|da\s*ro|hieu\s*roi|da\s*hieu|biet\s*roi|de\s*em\s*thu|em\s*thu\s*xem|de\s*minh\s*thu|em\s*lam\s*thu|tot\s*qua|hay\s*qua|tuyet\s*voi|chuan\s*qua|xong\s*roi|duoc\s*roi|dc\s*roi|uh|uhm|um|haha+|hihi+|hehe+|kkk+)"
    r"(?:\s*(?:da|vang|a|ah|oi|em|minh|toi|ban|nha|nhe|nhieu|lam|qua|roi|bot|ad|admin|thay|co|anh|chi|xem|thu|luon|ne|hen|hihi|haha|ok|oke))*$",
    flags=re.IGNORECASE,
)


QA_FEEDBACK_PATTERNS = [
    r"\b(tra\s*loi\s*sai|noi\s*sai|cho\s*nay\s*sai|sai\s*roi|bi\s*sai|nham\s*roi)\b",
    r"\b(kho\s*hieu|chua\s*hieu|khong\s*hieu|ko\s*hieu|khong\s*ro|chua\s*ro)\b",
    r"\b(giai\s*thich\s*(kho\s*hieu|chua\s*ky|chua\s*ro|sai|khong\s*ro))\b",
    r"\b(bot\s*(tra\s*loi\s*sai|noi\s*sai|nham|khong\s*dung|ko\s*dung))\b",
    r"\b(lam\s*theo\s*(khong\s*duoc|ko\s*duoc|ko\s*dc|khong\s*dc))\b",
]


def is_qa_answer_feedback(text: str) -> bool:
    """Detect when a student says the bot's answer was wrong, unclear, or hard to understand."""
    norm = _strip_accents((text or "").lower().strip())
    if not norm:
        return False
    return any(re.search(pat, norm, flags=re.IGNORECASE) for pat in QA_FEEDBACK_PATTERNS)


def is_acknowledgement_only(text: str) -> bool:
    """Return True if the student only replied to say thanks / ok / understood (no question or problem)."""
    raw = (text or "").strip()
    if not raw or "?" in raw:
        return False
    norm = _strip_accents(raw.lower())
    norm = re.sub(r"[.,!~…()\[\]\"'`/:;<>^-]+", " ", norm)
    norm = re.sub(r"\s+", " ", norm).strip()
    if not norm or len(norm.split()) > 12:
        return False
    if NON_ACK_CUE_PATTERN.search(norm):
        return False
    return bool(ACKNOWLEDGEMENT_PHRASE_PATTERN.match(norm))


def clean_student_text(text: str) -> str:
    """Remove emojis, stickers, GIF URLs/placeholders while preserving meaningful Vietnamese text and real links."""
    cleaned = text or ""
    cleaned = GIF_URL_PATTERN.sub(" ", cleaned)
    cleaned = STICKER_PLACEHOLDER_PATTERN.sub(" ", cleaned)
    cleaned = EMOJI_PATTERN.sub(" ", cleaned)
    # Collapse excess spaces per line while preserving line breaks
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in cleaned.splitlines()]
    return "\n".join(ln for ln in lines if ln).strip()


def extract_links(cleaned_text: str) -> list[str]:
    return [m.group(0).rstrip(".,);!?") for m in LINK_PATTERN.finditer(cleaned_text or "")]


def strip_trigger_tokens(cleaned_text: str, trigger_keywords: list[str] | None = None) -> str:
    txt = cleaned_text or ""
    for kw in (trigger_keywords or ["@apa.ai", "apa.ai"]):
        txt = re.sub(re.escape(kw), " ", txt, flags=re.IGNORECASE)
    # Also strip leading @BotName mentions like "@Bongs"
    txt = re.sub(r"^@\S+\s*", "", txt.strip())
    return re.sub(r"\s+", " ", txt).strip()


@dataclass
class IntentDecision:
    intent: str
    cleaned_text: str = ""
    detected_links: list[str] = field(default_factory=list)
    ignore_message: bool = False
    is_sensitive_in_group: bool = False
    is_prompt_injection: bool = False
    is_opt_out: bool = False
    requires_handoff: bool = False
    safe_reply: str | None = None


def analyze_message(
    text: str,
    conversation_type: str,
    trigger_keywords: list[str] | None = None,
    has_attachments: bool = False,
    has_quote_or_prebuf: bool = False,
) -> IntentDecision:
    cleaned = clean_student_text(text)
    links = extract_links(cleaned)
    body_without_trigger = strip_trigger_tokens(cleaned, trigger_keywords)

    # Pure icon / GIF / sticker with no meaningful text, no links, no real attachments, and no quoted/pre-trigger question -> ignore
    if not body_without_trigger and not links and not has_attachments and not has_quote_or_prebuf:
        return IntentDecision(
            intent="empty_noise",
            cleaned_text="",
            ignore_message=True,
        )

    # Pure gratitude / acknowledgement reply (e.g. "Dạ em cảm ơn ạ", "Ok bot", "Để em thử") -> stay silent, NEVER spam CTV!
    if body_without_trigger and not links and not has_attachments and is_acknowledgement_only(body_without_trigger):
        return IntentDecision(
            intent="acknowledgement",
            cleaned_text=cleaned,
            ignore_message=True,
        )

    lowered = _strip_accents(cleaned.lower().strip())

    for pat in INJECTION_PATTERNS:
        if re.search(pat, lowered, flags=re.IGNORECASE):
            return IntentDecision(
                intent="security_blocked",
                cleaned_text=cleaned,
                is_prompt_injection=True,
                requires_handoff=False,
                safe_reply=(
                    "Mình chỉ hỗ trợ giải đáp kiến thức khóa học, bài tập, lịch học và công cụ tại APA. "
                    "Mình không thể chia sẻ cấu hình hệ thống hoặc dữ liệu bảo mật."
                ),
            )

    for pat in OPT_OUT_PATTERNS:
        if conversation_type == "dm" and re.search(pat, lowered, flags=re.IGNORECASE):
            return IntentDecision(
                intent="opt_out",
                cleaned_text=cleaned,
                is_opt_out=True,
                safe_reply="Bot đã ghi nhận yêu cầu dừng nhận tin khảo sát của bạn. Cảm ơn bạn đã phản hồi!",
            )

    # Student shared a link (e.g., APA.ai https:drive... / Google Drive / Figma / file link) -> always handoff to CTV!
    if links:
        return IntentDecision(
            intent="shared_link",
            cleaned_text=cleaned,
            detected_links=links,
            requires_handoff=True,
        )

    # Student sent real image / file / voice / video -> always handoff to CTV with attachment summary!
    if has_attachments:
        return IntentDecision(
            intent="attachment_media",
            cleaned_text=cleaned,
            requires_handoff=True,
        )

    # Software piracy / crack / keygen requests -> always handoff to CTV (never provide crack guidance)
    for pat in CRACK_PIRACY_PATTERNS:
        if re.search(pat, lowered, flags=re.IGNORECASE):
            return IntentDecision(
                intent="policy_restricted",
                cleaned_text=cleaned,
                requires_handoff=True,
            )

    if conversation_type == "group":
        for pat in SENSITIVE_PATTERNS:
            if re.search(pat, lowered, flags=re.IGNORECASE):
                return IntentDecision(
                    intent="privacy",
                    cleaned_text=cleaned,
                    is_sensitive_in_group=True,
                    requires_handoff=True,
                )

    if any(re.search(rf"\b{re.escape(k)}\b", lowered) for k in COMPLAINT_KEYWORDS):
        return IntentDecision(intent="complaint", cleaned_text=cleaned, requires_handoff=True)
    if any(k in lowered for k in ["lich hoc", "nghi hoc", "bao luu", "doi buoi", "may gio"]):
        return IntentDecision(intent="schedule", cleaned_text=cleaned)
    if any(k in lowered for k in ["plugin", "add-on", "addon", "loi", "crash", "khong cai duoc", "render"]):
        return IntentDecision(intent="technical", cleaned_text=cleaned)
    if any(k in lowered for k in ["bai tap", "nop bai", "chua bai", "rubric"]):
        return IntentDecision(intent="homework", cleaned_text=cleaned)
    if any(k in lowered for k in ["slide", "giao trinh", "tai lieu", "link drive", "file mau"]):
        return IntentDecision(intent="document", cleaned_text=cleaned)
    if any(k in lowered for k in ["chinh sach", "quy dinh", "chung chi"]):
        return IntentDecision(intent="policy", cleaned_text=cleaned)

    return IntentDecision(intent="knowledge", cleaned_text=cleaned)
