FROM python:3.10-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOME=/home/mythril \
    SOLC_SELECT_HOME=/home/mythril/.solc-select \
    MPLCONFIGDIR=/tmp/matplotlib

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential gcc g++ libffi-dev libssl-dev ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10003 mythril

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

RUN mkdir -p /home/mythril/.solc-select /home/mythril/work \
    && chown -R mythril:mythril /home/mythril \
    && solc-select install 0.8.30 \
    && solc-select use 0.8.30 \
    && myth version

COPY --chown=mythril:mythril app ./app
COPY --chown=mythril:mythril tests ./tests
COPY --chown=mythril:mythril runner_integration_check.py ./runner_integration_check.py
USER mythril
RUN python -m pytest -q /app/tests

EXPOSE 8012
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8012"]
