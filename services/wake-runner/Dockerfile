FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOME=/home/wake

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates gcc g++ libffi-dev \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10002 wake

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

USER wake
RUN wake svm use 0.8.30

COPY --chown=wake:wake app ./app
WORKDIR /app
EXPOSE 8011
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8011"]
