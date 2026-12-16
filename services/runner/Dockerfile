FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HOME=/home/runner

RUN useradd --create-home --uid 10001 runner
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY entrypoint.sh /app/entrypoint.sh
RUN chmod 755 /app/entrypoint.sh

USER runner
RUN for version in 0.4.26 0.5.17 0.6.12 0.7.6 0.8.0 0.8.17 0.8.20 0.8.24 0.8.26 0.8.28 0.8.29 0.8.30; do solc-select install "$version"; done \
    && solc-select use 0.8.30

USER root
RUN mkdir -p /opt/solc-select \
    && cp -a /home/runner/.solc-select/. /opt/solc-select/ \
    && chown -R runner:runner /opt/solc-select /app

USER runner
EXPOSE 8010
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8010"]
