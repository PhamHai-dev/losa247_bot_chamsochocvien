from celery import Celery
from app.config import get_settings

settings = get_settings()

celery_app = Celery(
    "apa_bot_core",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
    include=["app.worker.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="Asia/Ho_Chi_Minh",
    enable_utc=True,
    task_acks_late=True,
    beat_schedule={
        "scan-due-care-schedules-every-5m": {
            "task": "app.worker.tasks.dispatch_due_care_campaigns",
            "schedule": 300.0,
        }
    },
)
