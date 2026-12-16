FROM ghcr.io/crytic/echidna/echidna:v2.4.0

USER root
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git python3 python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/fuzz-venv \
    && /opt/fuzz-venv/bin/pip install --no-cache-dir fastapi==0.115.12 uvicorn==0.34.0 httpx==0.28.1 pytest==8.3.5 solc-select==1.2.0
RUN useradd --create-home --uid 10004 fuzz && mkdir -p /tmp/fuzz-work /app /home/fuzz/.cache /home/fuzz/.foundry && chown -R fuzz:fuzz /app /tmp/fuzz-work /home/fuzz
ENV PATH="/opt/fuzz-venv/bin:/home/fuzz/.solc-select:$PATH" HOME=/home/fuzz PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTEST_ADDOPTS="-p no:cacheprovider"
USER fuzz
RUN solc-select use 0.8.30 --always-install && solc --version
USER root
WORKDIR /app
COPY app.py /app/app.py
COPY tests /app/tests
RUN chown -R fuzz:fuzz /app
USER fuzz
EXPOSE 8013
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","8013"]
