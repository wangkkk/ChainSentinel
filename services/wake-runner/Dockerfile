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
RUN for version in 0.4.26 0.5.17 0.6.12 0.7.6 0.8.0 0.8.17 0.8.20 0.8.24 0.8.26 0.8.28 0.8.29 0.8.30; do wake svm use "$version"; done \
    && wake svm use 0.8.30

COPY --chown=wake:wake app ./app
WORKDIR /app
EXPOSE 8011
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8011"]
